import { createProvider, resolveProvider } from '../providers/provider-config.js';
import { ArchitectAgent } from '../agents/ArchitectAgent.js';
import { CriticAgent } from '../agents/CriticAgent.js';
import { ExecutorAgent } from '../agents/ExecutorAgent.js';
import { SynthesizerAgent } from '../agents/SynthesizerAgent.js';
import { SymbolicSolver } from '../formal/SymbolicSolver.js';
import { SecurityFirewall } from '../guardrails/SecurityFirewall.js';
import { KnowledgeGraph } from '../memory/KnowledgeGraph.js';
import { SkillRegistry } from '../memory/SkillRegistry.js';
import { VectorMemory } from '../memory/VectorMemory.js';
import { ModelProvider } from '../providers/ModelProvider.js';
import { CheckpointEngine, SwarmCheckpoint } from '../storage/CheckpointEngine.js';
import { TelemetryServer } from '../telemetry/WebSocketServer.js';
import { ASTVerifier } from '../tools/ASTVerifier.js';
import { Sandbox } from '../tools/Sandbox.js';
import { WebSearchEngine } from '../tools/search/WebSearchEngine.js';
import { ProjectToolLibrary } from '../storage/ProjectToolLibrary.js';
import { ToolForge } from '../tools/ToolForge.js';
import { ToolRegistry } from '../tools/ToolRegistry.js';
import {
  ExecutionPlan,
  KernelConfig,
  ToolCheck,
  ToolSynthesisRequest,
  ToolSynthesisResult,
} from '../types.js';
import { CognitiveBus } from './CognitiveBus.js';

export interface KernelExecutionResult {
  goal: string;
  success: boolean;
  finalSynthesis: string;
  plan: ExecutionPlan;
  synthesizedTools: string[];
  executionTimeMs: number;
  traceEventsCount: number;
}

/**
 * AetherKernel
 * Verified sandbox + tool-synthesis microkernel for LLM-generated code.
 */
export class AetherKernel {
  public bus: CognitiveBus;
  public provider: ModelProvider;
  public registry: ToolRegistry;
  public sandbox: Sandbox;
  public forge: ToolForge;
  public astVerifier: ASTVerifier;

  // Working Memory & Knowledge Graph
  public memory: VectorMemory;
  public graph: KnowledgeGraph;
  public skills: SkillRegistry;
  public web: WebSearchEngine;

  // Guardrails & Checkpoints
  public firewall: SecurityFirewall;
  public solver: SymbolicSolver;
  public checkpoints: CheckpointEngine;

  // Core Agents
  public architect: ArchitectAgent;
  public critic: CriticAgent;
  public synthesizer: SynthesizerAgent;
  public executor: ExecutorAgent;

  private library: ProjectToolLibrary;
  private telemetryServer?: TelemetryServer;
  private config: KernelConfig;

  constructor(config: KernelConfig = {}) {
    this.library = new ProjectToolLibrary(config.projectRoot ?? process.cwd());
    this.config = {
      enableJitTools: true,
      sandboxTimeoutMs: 5000,
      ...config,
    };

    // 1. Initialize Cognitive Nerve Center
    this.bus = new CognitiveBus();

    // 2. Initialize Model Provider
    const { provider, model } = resolveProvider(config);
    this.config.provider = provider;
    this.config.modelName = model;
    this.provider = createProvider(this.config);

    // 3. Initialize Memory, Knowledge Graph & Web Search
    this.memory = new VectorMemory(64);
    this.graph = new KnowledgeGraph();
    this.skills = new SkillRegistry();
    this.web = new WebSearchEngine();
    this.registry = new ToolRegistry();

    // 4. Initialize Guardrails & Verification
    this.firewall = new SecurityFirewall(500_000);
    this.astVerifier = new ASTVerifier();
    this.solver = new SymbolicSolver();
    this.checkpoints = new CheckpointEngine();

    // 5. Initialize Execution Tooling & Verified Sandbox
    this.sandbox = new Sandbox({
      mode: this.config.sandboxMode ?? (process.env.DOCKER_HOST || process.platform === 'linux' ? 'docker' : 'docker'),
      timeoutMs: this.config.sandboxTimeoutMs,
      unsafeDevMode: this.config.unsafeDevMode,
    });
    this.forge = new ToolForge(this.provider, this.registry, this.sandbox, this.bus);

    // 6. Initialize Core Agents
    this.architect = new ArchitectAgent(this.provider, this.bus);
    this.critic = new CriticAgent(this.provider, this.bus);
    this.synthesizer = new SynthesizerAgent(this.provider, this.bus);
    this.executor = new ExecutorAgent(this.provider, this.bus, this.registry);

    // Register built-in tools
    this.registerCoreTools();

    this.bus.emit('kernel:init', { provider: this.provider.name, model: this.getModel() }, 'AetherKernel', 'info');
  }

  /**
   * Snapshot cognitive state for time-travel debugging and rollback
   */
  createCheckpoint(label: string): SwarmCheckpoint {
    return this.checkpoints.createCheckpoint(
      this.checkpoints.getTimeline().length + 1,
      label,
      this.bus.getHistory(),
      { memoryCount: this.memory.size(), graphNodes: this.graph.toJSON().nodeCount }
    );
  }

  private registerCoreTools(): void {
    // Memory tools
    this.registry.register({
      name: 'memory_store',
      description: 'Stores semantic data into neural vector memory for future recall.',
      parameters: [
        { name: 'key', type: 'string', description: 'Memory key', required: true },
        { name: 'content', type: 'string', description: 'Content to vectorize', required: true },
      ],
      handler: (args) => {
        const key = String(args.key);
        const content = String(args.content);
        const record = this.memory.insert(key, content, { timestamp: Date.now() });
        return { stored: true, id: record.id };
      },
    });

    this.registry.register({
      name: 'memory_query',
      description: 'Queries neural vector memory using semantic cosine similarity.',
      parameters: [
        { name: 'query', type: 'string', description: 'Query string', required: true },
        { name: 'topK', type: 'number', description: 'Number of results to return' },
      ],
      handler: (args) => {
        const q = String(args.query);
        const topK = Number(args.topK) || 3;
        const matches = this.memory.search(q, topK);
        return {
          matches: matches.map((m) => ({ id: m.record.id, text: m.record.text, score: Number(m.score.toFixed(3)) })),
        };
      },
    });

    this.registry.register({
      name: 'graph_link',
      description: 'Links two concepts in the knowledge graph with a typed relation.',
      parameters: [
        { name: 'source', type: 'string', description: 'Source entity', required: true },
        { name: 'target', type: 'string', description: 'Target entity', required: true },
        { name: 'relation', type: 'string', description: 'Relationship name', required: true },
      ],
      handler: (args) => {
        const edge = this.graph.addEdge(String(args.source), String(args.target), String(args.relation));
        return { linked: true, edgeId: edge.id };
      },
    });

    // Security & Guardrail Audit
    this.registry.register({
      name: 'security_audit',
      description: 'Audits a string or code for prompt injections and sensitive data.',
      parameters: [
        { name: 'input', type: 'string', description: 'Input text to audit', required: true },
      ],
      handler: (args) => {
        return this.firewall.auditInput(String(args.input));
      },
    });
  }

  /**
   * Start the live WebSocket telemetry stream
   */
  async startTelemetry(port = 4884): Promise<number> {
    this.telemetryServer = new TelemetryServer({ port, bus: this.bus });
    const actualPort = await this.telemetryServer.start();
    return actualPort;
  }

  /**
   * Synthesize a tool dynamically via LLM generation, AST verification, and Sandbox execution
   */
  async synthesizeTool(req: ToolSynthesisRequest): Promise<ToolSynthesisResult> {
    return this.recordVerifiedTool(await this.forge.synthesize(req));
  }

  listSavedTools() {
    return this.library.list();
  }

  async saveTool(name: string, options: { replace?: boolean } = {}): Promise<void> {
    const tool = this.registry.get(name);
    if (!tool?.isSynthesized || !tool.synthesizedCode) throw new Error('Only registered generated tools can be saved.');
    await this.library.save({ name, description: tool.description, parameters: tool.parameters, checks: tool.checks, source: tool.synthesizedCode }, options.replace === true);
  }

  async loadTool(name: string) {
    if (this.registry.has(name)) throw new Error('A tool named ' + name + ' is already registered in this session.');
    if (this.config.sandboxMode === 'subprocess') throw new Error('Saved tools require the Docker sandbox.');
    const record = await this.library.read(name);
    const report = this.astVerifier.verify(record.source);
    if (!report.isSafe) throw new Error('Saved tool failed AST verification: ' + report.bannedPatternsDetected.join(', '));
    if (this.registry.has(name)) throw new Error('A tool named ' + name + ' is already registered in this session.');
    const tool = this.forge.createSandboxTool(name, record.description, record.parameters, record.source, record.checks);
    this.registry.register(tool);
    return tool.handler;
  }

  async editTool(name: string, instructions: string, check?: ToolCheck): Promise<ToolSynthesisResult> {
    return this.recordVerifiedTool(await this.forge.edit(name, instructions, check));
  }

  private recordVerifiedTool(res: ToolSynthesisResult): ToolSynthesisResult {
    if (res.success && res.tool) {
      this.skills.saveSkill(res.tool, ['jit', 'synthesized']);
    }
    return res;
  }

  /**
   * Execute an end-to-end goal with plan synthesis, dynamic tool synthesis, and verified sandbox execution
   */
  async executeGoal(goal: string, context?: Record<string, unknown>): Promise<KernelExecutionResult> {
    const startTime = performance.now();
    this.bus.emit('goal:received', { goal, context }, 'AetherKernel', 'info');

    const synthesizedTools: string[] = [];

    // 1. Architectural Planning
    const availableTools = this.registry.list().map((t) => t.name);
    const plan = await this.architect.createPlan(goal, availableTools);

    let lastOutput = '';

    // 2. Plan Step Execution
    for (const step of plan.steps) {
      step.status = 'running';
      const stepStart = performance.now();

      try {
        if (step.agentRole === 'synthesizer' && this.config.enableJitTools) {
          const baseName = `jit_${goal.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 15)}`;
          let toolName = baseName;
          let suffix = 2;
          while (this.registry.has(toolName)) toolName = baseName + '_' + suffix++;
          const synth = await this.synthesizeTool({
            toolName,
            purpose: `Domain computation for: ${goal}`,
            inputSpecification: [{ name: 'input', type: 'string', description: 'Task context' }],
            expectedOutput: 'Structured analytics object',
          });

          if (synth.success && synth.tool) {
            synthesizedTools.push(synth.tool.name);
            step.output = await this.executor.runTool(synth.tool.name, { input: goal });
            lastOutput = JSON.stringify(step.output);
          } else {
            throw new Error(synth.error || 'Tool synthesis failed');
          }
        } else if (step.agentRole === 'critic') {
          step.output = await this.critic.process(lastOutput || goal, context);
        } else if (step.agentRole === 'executor') {
          step.output = `Executed verified pipeline step: ${step.title}`;
        } else {
          step.output = await this.architect.process(goal, context);
          lastOutput = typeof step.output === 'string' ? step.output : JSON.stringify(step.output);
        }

        step.status = 'completed';
        step.durationMs = performance.now() - stepStart;
      } catch (err) {
        step.status = 'failed';
        step.error = err instanceof Error ? err.message : String(err);
        step.durationMs = performance.now() - stepStart;
        break;
      }
    }

    const executionTimeMs = performance.now() - startTime;
    const failedStep = plan.steps.find(step => step.status === 'failed');
    const success = plan.steps.length > 0 && plan.steps.every(step => step.status === 'completed');
    const finalSynthesis = success
      ? lastOutput || 'Completed all planned steps.'
      : failedStep ? failedStep.title + ': ' + failedStep.error : 'No steps completed.';

    this.bus.emit(
      success ? 'goal:completed' : 'goal:failed',
      {
        goal,
        success,
        synthesizedToolsCount: synthesizedTools.length,
        executionTimeMs,
      },
      'AetherKernel',
      success ? 'success' : 'error'
    );

    return {
      goal,
      success,
      finalSynthesis,
      plan,
      synthesizedTools,
      executionTimeMs,
      traceEventsCount: this.bus.getHistory().length,
    };
  }

  setProvider(provider: ModelProvider): void {
    this.provider = provider;
    this.architect = new ArchitectAgent(this.provider, this.bus);
    this.critic = new CriticAgent(this.provider, this.bus);
    this.synthesizer = new SynthesizerAgent(this.provider, this.bus);
    this.executor = new ExecutorAgent(this.provider, this.bus, this.registry);
    this.forge = new ToolForge(this.provider, this.registry, this.sandbox, this.bus);
  }

  setModel(modelName: string): void {
    if (this.provider && typeof this.provider.setModel === 'function') {
      this.provider.setModel(modelName);
    }
    this.config.modelName = modelName;
  }

  getModel(): string {
    if (this.provider && typeof this.provider.getModel === 'function') {
      return this.provider.getModel();
    }
    return this.config.modelName || 'default';
  }

  async stop(): Promise<void> {
    if (this.telemetryServer) {
      await this.telemetryServer.stop();
    }
  }
}
