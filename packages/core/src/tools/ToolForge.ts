import { isDeepStrictEqual } from 'node:util';
import { CognitiveBus } from '../kernel/CognitiveBus.js';
import { ModelProvider } from '../providers/ModelProvider.js';
import { isToolCheck, ToolCheck, ToolDefinition, ToolSynthesisRequest, ToolSynthesisResult } from '../types.js';
import { ASTVerifier } from './ASTVerifier.js';
import { Sandbox } from './Sandbox.js';
import { ToolRegistry } from './ToolRegistry.js';

export class ToolForge {
  private provider: ModelProvider;
  private registry: ToolRegistry;
  private sandbox: Sandbox;
  private astVerifier: ASTVerifier;
  private bus?: CognitiveBus;
  private maxRetries = 3;

  constructor(
    provider: ModelProvider,
    registry: ToolRegistry,
    sandbox?: Sandbox,
    bus?: CognitiveBus
  ) {
    this.provider = provider;
    this.registry = registry;
    this.sandbox = sandbox || new Sandbox();
    this.astVerifier = new ASTVerifier();
    this.bus = bus;
  }

  /**
   * Synthesize a tool just-in-time from a specification and verify in sandbox
   */
  async synthesize(request: ToolSynthesisRequest): Promise<ToolSynthesisResult> {
    if (this.registry.has(request.toolName)) {
      return { success: false, iterations: 0, error: 'Name already in use: ' + request.toolName + '. Use /edit for an existing generated tool.' };
    }
    return this.generate(request);
  }

  async edit(name: string, instructions: string, check?: ToolCheck): Promise<ToolSynthesisResult> {
    const original = this.registry.get(name);
    if (!original?.isSynthesized || !original.synthesizedCode) {
      return { success: false, iterations: 0, error: original ? 'Only generated tools with source can be edited.' : 'Unknown tool: ' + name };
    }
    if (!instructions.trim()) return { success: false, iterations: 0, error: 'Edit instructions are required.' };
    return this.generate({
      toolName: name,
      purpose: original.description,
      checks: [...(original.checks ?? []), ...(check ? [check] : [])],
      inputSpecification: original.parameters,
      expectedOutput: 'Preserve existing behavior except for the requested change.',
    }, instructions);
  }

  private async generate(request: ToolSynthesisRequest, instructions?: string): Promise<ToolSynthesisResult> {
    const original = this.registry.get(request.toolName);
    if (original && !original.isSynthesized) {
      return { success: false, iterations: 0, error: 'Cannot replace built-in tool: ' + request.toolName };
    }
    const checks = structuredClone(request.checks ?? []);
    if (!checks.every(isToolCheck)) return { success: false, iterations: 0, error: 'Invalid tool check: supply args and expected.' };
    this.bus?.emit(
      'tool:requested',
      { toolName: request.toolName, purpose: request.purpose },
      'ToolForge',
      'info'
    );

    let lastError: string | undefined;
    let code = '';
    let iterations = 0;

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      iterations = attempt;
      let prompt = this.buildSynthesisPrompt(request, attempt, lastError, code);
      if (checks.length) prompt += '\nRequired input/output examples: ' + JSON.stringify(checks);
      if (instructions) {
        prompt += '\nCurrent registered source:\n' + original?.synthesizedCode
          + '\nRequested edit:\n' + instructions
          + '\nReturn the complete revised module with the same entry point and input parameters.';
      }

      try {
        const rawCode = await this.provider.generateText({ prompt });
        code = this.extractCode(rawCode);

        if (instructions && code === original?.synthesizedCode?.trim()) {
          lastError = 'The candidate is identical to the current source.';
          continue;
        }

        // Static AST Security Verification
        const astReport = this.astVerifier.verify(code);
        if (!astReport.isSafe) {
          lastError = `AST Security Scan Failed: ${astReport.bannedPatternsDetected.join(', ')}`;
          this.bus?.emit('self_heal:triggered', { attempt, error: lastError, tool: request.toolName }, 'ToolForge', 'warn');
          continue;
        }

        let verificationDurationMs = 0;
        let verificationError: string | undefined;
        const cases = checks.length ? checks : [{ args: this.generateSampleArgs(request) }];
        for (const example of cases) {
          const run = await this.sandbox.execute(code, example.args);
          verificationDurationMs += run.durationMs;
          if (!run.success) verificationError = run.error || 'Execution failed';
          else if ('expected' in example && !isDeepStrictEqual(run.result, example.expected)) {
            verificationError = 'For ' + JSON.stringify(example.args) + ' expected ' + JSON.stringify(example.expected)
              + ', received ' + JSON.stringify(run.result);
          }
          if (verificationError) break;
        }
        if (verificationError) {
          lastError = verificationError;
          this.bus?.emit('self_heal:triggered', { attempt, error: lastError, tool: request.toolName }, 'ToolForge', 'warn');
          continue;
        }

        const createdTool = this.createSandboxTool(request.toolName, request.purpose, request.inputSpecification, code, checks);

        // Register into registry
        if (this.registry.get(request.toolName) !== original) {
          return { success: false, iterations, error: 'The tool changed during verification. Retry with the current version.' };
        }
        this.registry.register(createdTool);

        this.bus?.emit(
          'tool:synthesized',
          {
            toolName: request.toolName,
            iterations,
            verificationDurationMs,
          },
          'ToolForge',
          'success'
        );

        return {
          success: true,
          tool: createdTool,
          code,
          iterations,
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    return {
      success: false,
      error: `Failed to synthesize valid tool after ${this.maxRetries} attempts. Last error: ${lastError}`,
      code,
      iterations,
    };
  }

  createSandboxTool(name: string, description: string, parameters: ToolDefinition['parameters'], code: string, checks: ToolCheck[] = []): ToolDefinition {
    return {
      name, description, parameters, checks, isSynthesized: true, synthesizedCode: code, createdAt: Date.now(),
      handler: async args => {
        const run = await this.sandbox.execute(code, args);
        if (!run.success) throw new Error('Generated tool ' + name + ' failed: ' + run.error);
        return run.result;
      },
    };
  }

  private buildSynthesisPrompt(
    req: ToolSynthesisRequest,
    attempt: number,
    previousError?: string,
    previousCode?: string
  ): string {
    let prompt = `You are an expert systems programmer. Synthesize a self-contained JavaScript tool function.
Tool Name: ${req.toolName}
Purpose: ${req.purpose}
Parameters: ${JSON.stringify(req.inputSpecification, null, 2)}
Expected Output: ${req.expectedOutput}

Format strictly as:
export default async function execute(args) {
  // your logic here
  return { ... };
}
Only output the code, no markdown commentary.`;

    if (attempt > 1 && previousError) {
      prompt += `\n\n[SELF-HEALING ATTEMPT ${attempt}]:
The previous implementation produced the following error:
${previousError}
Previous code:
${previousCode}
Fix the bug, ensure safe null/undefined handling, and return the corrected code.`;
    }

    return prompt;
  }

  private extractCode(raw: string): string {
    const codeMatch = raw.match(/```(?:javascript|js|typescript|ts)?\s*([\s\S]*?)```/);
    if (codeMatch && codeMatch[1]) {
      return codeMatch[1].trim();
    }
    return raw.trim();
  }

  private generateSampleArgs(req: ToolSynthesisRequest): Record<string, unknown> {
    const sample: Record<string, unknown> = {};
    for (const param of req.inputSpecification) {
      if (param.type === 'number') sample[param.name] = 42;
      else if (param.type === 'boolean') sample[param.name] = true;
      else if (param.type === 'array') sample[param.name] = [1, 2, 3];
      else if (param.type === 'object') sample[param.name] = { key: 'sample' };
      else sample[param.name] = 'test_value';
    }
    return sample;
  }
}
