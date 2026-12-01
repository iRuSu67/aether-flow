import readline from 'node:readline';
import {
  AetherKernel,
  CognitiveEvent,
  createProvider,
  resolveProvider,
  type ProviderId,
} from '@aether-flow/core';

// Automatically load local .env if present
if (typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile();
  } catch {}
}

export async function startRepl() {
  const { provider, model: activeModel } = resolveProvider();
  const kernel = new AetherKernel({ provider, modelName: activeModel });
  let currentProvider = provider;
  const hasKey = provider !== 'mock';
  const modeBadge = hasKey
    ? `\x1b[32m[${activeModel}]\x1b[0m`
    : `\x1b[33m[offline simulation]\x1b[0m`;

  console.log('\x1b[36m\x1b[1m');
  console.log('╔══════════════════════════════════════════════════════════════════════════╗');
  console.log('║                  AETHERFLOW INTERACTIVE TERMINAL (REPL)                  ║');
  console.log('║      Type any math, data, or coding problem — or /help for guidance      ║');
  console.log('╚══════════════════════════════════════════════════════════════════════════╝');
  console.log('\x1b[0m' + modeBadge);
  console.log('\x1b[2mType /help for instructions, /examples for presets, or /model to switch AI.\x1b[0m\n');

  kernel.bus.subscribe((event: CognitiveEvent) => {
    if (event.severity === 'error') {
      console.log(`\x1b[31m[ERROR] [${event.agent || 'Kernel'}] ${event.type}\x1b[0m`);
    } else if (event.type === 'tool:executed') {
      const summary =
        typeof event.payload?.output === 'object'
          ? JSON.stringify(event.payload.output)
          : String(event.payload?.output || '');
      console.log(
        `\x1b[32m✔ [Tool Executed: ${event.payload?.toolName || 'tool'}]\x1b[0m \x1b[2m${summary.slice(0, 100)}\x1b[0m`
      );
    } else if (event.type === 'tool:synthesized') {
      console.log(`\x1b[35m[Tool Synthesized in Sandbox]\x1b[0m \x1b[1m${event.payload?.toolName}\x1b[0m`);
    }
  });

  // Tab auto-completion for commands, models, and registered tools
  function completer(line: string): [string[], string] {
    const commands = [
      '/help',
      '/model',
      '/tools',
      '/code',
      '/synth',
      '/exec',
      '/examples',
      '/audit',
      '/clear',
      '/exit',
    ];

    if (line.startsWith('/exec ') || line.startsWith('/code ') || line.startsWith('/inspect ')) {
      const prefix = line.startsWith('/exec ') ? '/exec ' : line.startsWith('/inspect ') ? '/inspect ' : '/code ';
      const sub = line.slice(prefix.length).trim();
      const toolNames = kernel.registry.list().map((t) => t.name);
      const hits = toolNames.filter((n) => n.startsWith(sub)).map((n) => prefix + n);
      return [hits.length ? hits : toolNames.map((n) => prefix + n), line];
    }

    if (line.startsWith('/model ')) {
      const sub = line.slice(7).trim();
      const modelSuggestions = [
        'gemini-3.5-flash-lite',
        'gemini-2.0-flash',
        'claude-fable-5',
        'claude-fable',
        'claude-3-5-sonnet',
        'gpt-4o',
        'gpt-4o-mini',
        'deepseek-chat',
        'deepseek-r1',
        'llama-3.3-70b-versatile',
        'llama3.2',
      ];
      const hits = modelSuggestions.filter((m) => m.startsWith(sub)).map((m) => '/model ' + m);
      return [hits.length ? hits : modelSuggestions.map((m) => '/model ' + m), line];
    }

    const hits = commands.filter((c) => c.startsWith(line));
    return [hits.length ? hits : commands, line];
  }

  function getPromptString(): string {
    return `\x1b[35m\x1b[1maether\x1b[0m \x1b[2m[${kernel.getModel()}]\x1b[0m\x1b[1m>\x1b[0m `;
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    completer,
    prompt: getPromptString(),
  });

  rl.prompt();

  rl.on('line', async (line) => {
    const input = line.trim();
    if (!input) {
      rl.prompt();
      return;
    }

    if (input === '/exit' || input === 'exit' || input === 'quit') {
      console.log('\x1b[33mTerminating AetherFlow session...\x1b[0m');
      await kernel.stop();
      process.exit(0);
    }

    if (input === '/clear' || input === 'clear') {
      console.clear();
      rl.prompt();
      return;
    }

    if (input === '/help' || input === 'help' || input === '?') {
      printReplHelp();
      rl.prompt();
      return;
    }

    if (input === '/examples' || input === 'examples') {
      printExamples();
      rl.prompt();
      return;
    }

    // Inspect or switch models
    if (input === '/model' || input.startsWith('/model ')) {
      const targetModel = input.slice(6).trim();
      if (!targetModel) {
        printModelStatus(kernel);
        rl.prompt();
        return;
      }

      // Check which provider this model belongs to:
      const lower = targetModel.toLowerCase();
      let matchedProvider: ProviderId = currentProvider;
      if (lower === 'simulation-engine') {
        matchedProvider = 'mock';
      } else if (lower.includes(':')) {
        matchedProvider = 'ollama';
      } else if (
        lower.includes('claude') ||
        lower.includes('fable') ||
        lower.includes('mythos') ||
        lower.includes('anthropic')
      ) {
        matchedProvider = 'anthropic';
      } else if (
        lower.includes('gpt') ||
        lower.includes('o1') ||
        lower.includes('o3') ||
        lower.includes('openai') ||
        lower.includes('davinci')
      ) {
        matchedProvider = 'openai';
      } else if (lower.includes('deepseek')) {
        matchedProvider = 'deepseek';
      } else if (lower.includes('groq') || lower.includes('llama-3.3-70b')) {
        matchedProvider = 'groq';
      } else if (lower.includes('llama') || lower.includes('ollama') || lower.includes('qwen') || lower.includes('mistral')) {
        matchedProvider = 'ollama';
      } else if (lower.includes('gemini')) {
        matchedProvider = 'gemini';
      }

      if (matchedProvider === 'mock' && lower !== 'simulation-engine') {
        console.log('Select a provider with PROVIDER before using a custom model in offline mode.');
        rl.prompt();
        return;
      }
      const requiredKey = matchedProvider.toUpperCase() + '_API_KEY';
      const isKeyAvailable = matchedProvider === 'mock' || matchedProvider === 'ollama' || Boolean(process.env[requiredKey]);
      currentProvider = matchedProvider;
      kernel.setProvider(createProvider({ provider: matchedProvider, modelName: targetModel }));
      kernel.setModel(targetModel);
      rl.setPrompt(getPromptString());

      if (!isKeyAvailable) {
        console.log(`\n\x1b[33mWarning: ${requiredKey} is not set in your .env file.\x1b[0m`);
        console.log(
          `\x1b[2mSwitched model to "${targetModel}" (${kernel.provider.name}), but live calls require ${requiredKey}.\x1b[0m`
        );
        console.log(`\x1b[2mType /model to see which providers are configured.\x1b[0m\n`);
      } else {
        console.log(
          `\n\x1b[32m✔ Active model:\x1b[0m \x1b[1m${targetModel}\x1b[0m\n`
        );
      }

      rl.prompt();
      return;
    }

    if (input === '/tools') {
      const tools = kernel.registry.list();
      console.log(`\x1b[36m\x1b[1mRegistered Tools on the Shelf (${tools.length}):\x1b[0m`);
      tools.forEach((t) => {
        const badge = t.isSynthesized ? '\x1b[35m[JIT]\x1b[0m' : '\x1b[32m[Core]\x1b[0m';
        console.log(`  • ${badge} \x1b[1m${t.name}\x1b[0m: ${t.description}`);
      });
      console.log(`\x1b[2mTip: Inspect code with /code <toolName>  |  Run with /exec <toolName> {"key": "val"}\x1b[0m\n`);
      rl.prompt();
      return;
    }

    // Inspect the JavaScript code of any tool
    if (input.startsWith('/code ') || input.startsWith('/inspect ')) {
      const toolName = input.replace(/^\/(code|inspect)\s+/, '').trim();
      const tool = kernel.registry.get(toolName);
      if (!tool) {
        console.log(`\x1b[31m✖ Tool "${toolName}" not found. Type /tools to view available tools.\x1b[0m\n`);
        rl.prompt();
        return;
      }
      console.log(`\n\x1b[1m\x1b[36m====================== TOOL INSPECTOR: ${tool.name} ======================\x1b[0m`);
      console.log(`\x1b[1mDescription:\x1b[0m ${tool.description}`);
      console.log(
        `\x1b[1mType:\x1b[0m        ${tool.isSynthesized ? '\x1b[35mDynamic JIT Synthesized Tool\x1b[0m' : '\x1b[32mStandard Built-in Core Tool\x1b[0m'}`
      );
      console.log(`\x1b[1mParameters:\x1b[0m  ${JSON.stringify(tool.parameters)}`);

      if (tool.synthesizedCode) {
        console.log(`\n\x1b[1m\x1b[33mVerified JavaScript Code (Executing in Docker Sandbox):\x1b[0m`);
        console.log('\x1b[2m────────────────────────────────────────────────────────────────────────────────\x1b[0m');
        console.log(`\x1b[36m${tool.synthesizedCode}\x1b[0m`);
        console.log('\x1b[2m────────────────────────────────────────────────────────────────────────────────\x1b[0m\n');
      } else {
        console.log(`\x1b[2m(Native built-in handler compiled in @aether-flow/core)\x1b[0m\n`);
      }

      rl.prompt();
      return;
    }

    if (input.startsWith('/exec ')) {
      const parts = input.slice(6).trim().split(/\s+(.*)/s);
      const toolName = parts[0];
      const rawArgs = parts[1] || '{}';

      if (!kernel.registry.has(toolName)) {
        console.log(`\x1b[31m✖ Tool "${toolName}" not found. Type /tools to view available tools.\x1b[0m\n`);
        rl.prompt();
        return;
      }

      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(rawArgs);
      } catch {
        args = { input: rawArgs };
      }

      console.log(`\x1b[33mExecuting "${toolName}" in Docker sandbox with input:\x1b[0m`, args);
      try {
        const output = await kernel.executor.runTool(toolName, args);
        console.log(`\x1b[32m\x1b[1m✔ Output Result:\x1b[0m`);
        console.log(typeof output === 'object' ? JSON.stringify(output, null, 2) : output);
        console.log();
      } catch (err) {
        console.log(`\x1b[31m✖ Execution failed:\x1b[0m`, err instanceof Error ? err.message : err);
      }
      rl.prompt();
      return;
    }

    if (input.startsWith('/synth ')) {
      const raw = input.slice(7).trim();
      const parts = raw.split(/\s+(.*)/s);
      const toolName = parts[0] || 'custom_calculator';
      const purpose = parts[1] || `Data computation and numeric analysis for ${toolName}`;

      console.log(`\x1b[33mSynthesizing JIT tool "${toolName}" in Docker sandbox...\x1b[0m`);
      const result = await kernel.synthesizeTool({
        toolName,
        purpose,
        inputSpecification: [{ name: 'input', type: 'object', description: 'Input data' }],
        expectedOutput: 'Computed numeric or structured analytic result',
      });

      if (result.success && result.tool) {
        console.log(`\x1b[32m✔ JIT Tool "${result.tool.name}" synthesized & verified in sandbox!\x1b[0m`);
        console.log(`\x1b[2mIterations: ${result.iterations} | Status: Ready in registry\x1b[0m`);
        console.log(`\x1b[2mTip: Inspect the code the AI wrote with: /code ${result.tool.name}\x1b[0m\n`);
      } else {
        console.log(`\x1b[31m✖ Synthesis failed: ${result.error}\x1b[0m\n`);
      }
      rl.prompt();
      return;
    }

    if (input.startsWith('/audit ')) {
      const query = input.slice(7);
      const audit = kernel.firewall.auditInput(query);
      console.log(
        `Allowed: ${audit.allowed ? '\x1b[32mYES\x1b[0m' : '\x1b[31mNO (BLOCKED BY FIREWALL)\x1b[0m'} (Risk Score: ${audit.riskScore})`
      );
      if (audit.flaggedRules.length > 0) {
        console.log(`Flagged Security Rules: \x1b[33m${audit.flaggedRules.join(', ')}\x1b[0m`);
      }
      console.log();
      rl.prompt();
      return;
    }

    // Default: Dispatch natural language goal to multi-agent kernel
    console.log(`\x1b[33mDispatching goal to multi-agent engine...\x1b[0m`);
    let res;
    try {
      res = await kernel.executeGoal(input);
    } catch (error) {
      console.error('Goal failed: ' + (error instanceof Error ? error.message : String(error)));
      rl.prompt();
      return;
    }

    if (!res.success) {
      console.error('Goal failed: ' + res.finalSynthesis);
      rl.prompt();
      return;
    }

    // Print execution steps
    console.log('\n\x1b[1m\x1b[36m──────────────── Execution Steps ────────────────\x1b[0m');
    for (const step of res.plan.steps) {
      const icon = step.status === 'completed' ? '\x1b[32m✔\x1b[0m' : '\x1b[31m✖\x1b[0m';
      console.log(`${icon} \x1b[1m[${step.agentRole}]\x1b[0m ${step.title}`);
      if (step.output) {
        const outStr =
          typeof step.output === 'object' ? JSON.stringify(step.output, null, 2) : String(step.output);
        const indented = outStr
          .split('\n')
          .map((l) => '    ' + l)
          .join('\n');
        console.log(`\x1b[2m${indented}\x1b[0m`);
      }
    }

    // Print final answer prominently!
    console.log('\n\x1b[1m\x1b[32m══════════════════════════════════════════════════════════════\x1b[0m');
    console.log('\x1b[1m\x1b[32mFINAL RESULT / ANSWER:\x1b[0m');
    console.log('\x1b[1m\x1b[32m══════════════════════════════════════════════════════════════\x1b[0m');
    let answerStr = res.finalSynthesis;
    try {
      const parsed = JSON.parse(res.finalSynthesis);
      answerStr = JSON.stringify(parsed, null, 2);
    } catch {}
    console.log(`\x1b[1m${answerStr}\x1b[0m`);
    console.log('\x1b[1m\x1b[32m══════════════════════════════════════════════════════════════\x1b[0m');
    console.log(
      `\x1b[2mTime: ${res.executionTimeMs.toFixed(1)}ms | Tools: ${res.synthesizedTools.length > 0 ? res.synthesizedTools.join(', ') : 'standard'}\x1b[0m\n`
    );

    rl.prompt();
  });
}

function printModelStatus(kernel: AetherKernel) {
  const currentModel = kernel.getModel();
  const currentProv = kernel.provider.name;

  const providers = [
    {
      name: 'Google Gemini',
      keyEnv: 'GEMINI_API_KEY',
      hasKey: Boolean(process.env.GEMINI_API_KEY),
      models: 'gemini-3.5-flash-lite, gemini-2.0-flash, gemini-1.5-pro',
    },
    {
      name: 'Anthropic Claude',
      keyEnv: 'ANTHROPIC_API_KEY',
      hasKey: Boolean(process.env.ANTHROPIC_API_KEY),
      models: 'claude-fable-5, claude-fable, claude-3-5-sonnet, claude-3-5-haiku',
    },
    {
      name: 'OpenAI',
      keyEnv: 'OPENAI_API_KEY',
      hasKey: Boolean(process.env.OPENAI_API_KEY),
      models: 'gpt-4o, gpt-4o-mini, o1, o3-mini',
    },
    {
      name: 'DeepSeek',
      keyEnv: 'DEEPSEEK_API_KEY',
      hasKey: Boolean(process.env.DEEPSEEK_API_KEY),
      models: 'deepseek-chat, deepseek-r1, deepseek-coder',
    },
    {
      name: 'Groq',
      keyEnv: 'GROQ_API_KEY',
      hasKey: Boolean(process.env.GROQ_API_KEY),
      models: 'llama-3.3-70b-versatile, mixtral-8x7b-32768',
    },
    {
      name: 'Ollama (Local)',
      keyEnv: 'OLLAMA_BASE_URL',
      hasKey: Boolean(process.env.OLLAMA_BASE_URL),
      models: 'llama3.2, qwen2.5-coder, mistral, deepseek-r1:8b',
    },
    {
      name: 'Offline Simulator',
      keyEnv: 'None (Built-in)',
      hasKey: true,
      models: 'simulation-engine',
    },
  ];

  console.log('\n\x1b[1m\x1b[36m============================== MODEL & API STATUS ==============================\x1b[0m');
  console.log(`\x1b[1mCURRENT ACTIVE:\x1b[0m \x1b[32m\x1b[1m${currentProv}\x1b[0m -> \x1b[33m\x1b[1m${currentModel}\x1b[0m\n`);

  console.log(
    `\x1b[1m${'PROVIDER'.padEnd(20)} ${'STATUS'.padEnd(16)} ${'AVAILABLE MODELS / EXAMPLES'}\x1b[0m`
  );
  console.log('\x1b[2m────────────────────────────────────────────────────────────────────────────────\x1b[0m');

  for (const p of providers) {
    const isOnline = p.hasKey;
    const statusText = isOnline
      ? `\x1b[32m[CONFIGURED]\x1b[0m`
      : `\x1b[31m[UNSET]\x1b[0m \x1b[2m(${p.keyEnv})\x1b[0m`;

    const isActive =
      currentModel &&
      p.models.toLowerCase().includes(currentModel.toLowerCase());
    const marker = isActive ? '\x1b[33m> \x1b[0m' : '   ';

    console.log(
      `${marker}\x1b[1m${p.name.padEnd(17)}\x1b[0m ${statusText.padEnd(28)} \x1b[2m${p.models}\x1b[0m`
    );
  }

  console.log('\x1b[2m────────────────────────────────────────────────────────────────────────────────\x1b[0m');
  console.log(`\x1b[1mTo switch to any model:\x1b[0m \x1b[36m/model <model_name>\x1b[0m`);
  console.log(`\x1b[2mExamples:\x1b[0m`);
  console.log(`  • \x1b[33m/model gemini-3.5-flash-lite\x1b[0m  (Google Gemini)`);
  console.log(`  • \x1b[33m/model claude-fable-5\x1b[0m         (Anthropic Claude Fable)`);
  console.log(`  • \x1b[33m/model gpt-4o\x1b[0m                 (OpenAI)`);
  console.log(`  • \x1b[33m/model deepseek-r1\x1b[0m            (DeepSeek)`);
  console.log('\x1b[1m\x1b[36m================================================================================\x1b[0m\n');
}

function printExamples() {
  console.log(`
\x1b[1m\x1b[36m========================= PRESET EXAMPLES TO TRY =========================\x1b[0m
\x1b[2mCopy and paste any of these directly into the aether> prompt:\x1b[0m

\x1b[1m1. Statistics & Data Variance:\x1b[0m
   \x1b[33mCalculate the standard deviation and variance of numbers: 12, 45, 67, 89, 120\x1b[0m

\x1b[1m2. Financial Portfolio CAGR:\x1b[0m
   \x1b[33mCalculate 3-year compound growth: start 50000, end 120000, years 3\x1b[0m

\x1b[1m3. High-Speed Prime Factorization:\x1b[0m
   \x1b[33mFind all prime numbers between 1 and 1000 and calculate their average\x1b[0m

\x1b[1m4. Regex Pattern Extraction:\x1b[0m
   \x1b[33mParse this text and extract all email addresses: contact support@corp.com or sales@store.org\x1b[0m

\x1b[1m5. Security Injection Firewall Audit:\x1b[0m
   \x1b[33m/audit export API_KEY="AIzaSySecretFakeApiKey12345678901234"\x1b[0m

\x1b[1m6. Inspect Synthesized Code:\x1b[0m
   \x1b[33m/code calculate_rolling_cagr\x1b[0m

\x1b[1m===========================================================================\x1b[0m
`);
}

function printReplHelp() {
  console.log(`
\x1b[1m\x1b[36m====================== AETHERFLOW USER GUIDE ======================\x1b[0m

\x1b[1mHOW TO ASK QUESTIONS (Natural Language):\x1b[0m
  You do NOT need code. Just type your problem or calculation and hit Enter!
  The AI will synthesize any missing code, test it in Docker, and give you the answer.

  \x1b[1mUniversal Model Support:\x1b[0m Works with ANY model (Claude Fable, Mythos, GPT-4o/5, Gemini, DeepSeek, Groq, Ollama).
  \x1b[1mQuick Examples Menu:\x1b[0m Type \x1b[33m/examples\x1b[0m to see 5 ready-to-run scenarios.

\x1b[1mSLASH COMMANDS (Press Tab to auto-complete):\x1b[0m
  • \x1b[32m/model\x1b[0m                        Show all models, providers, and their configuration status
  • \x1b[32m/model <name>\x1b[0m                 Switch to ANY model (e.g. /model claude-fable-5, /model gpt-4o)
  • \x1b[32m/tools\x1b[0m                        Show all currently registered tools on the shelf
  • \x1b[32m/code <toolName>\x1b[0m              Inspect the real JavaScript code the AI wrote
  • \x1b[32m/synth <name> [purpose]\x1b[0m       Make the AI craft a new tool & test it in Docker
  • \x1b[32m/exec <toolName> [jsonArgs]\x1b[0m   Run any tool directly with your own input data
  • \x1b[32m/examples\x1b[0m                     Show copy-pasteable example scenarios
  • \x1b[32m/audit <text>\x1b[0m                 Test the firewall for prompt injections or secrets
  • \x1b[32m/help\x1b[0m                         Show this guide
  • \x1b[32m/clear\x1b[0m                        Clear the screen
  • \x1b[32m/exit\x1b[0m (or exit)               Quit this terminal

\x1b[1m===================================================================\x1b[0m
`);
}
