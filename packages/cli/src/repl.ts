import { createInterface } from 'node:readline';
import { AetherKernel, createProvider, resolveProvider, type ProviderId } from '@aether-flow/core';
import { executeTool, exportTool, inspectTool, parseToolRequest, requireText, runGoal, synthesize, UsageError } from './commands.js';

const commandGroups = {
  Tools: [
    ['/tools', 'List session tools'],
    ['/code <tool>', 'Inspect source and inputs'],
    ['/exec <tool> [json]', 'Run a tool'],
    ['/synth <name> [purpose] [--check JSON]', 'Create and verify'],
    ['/edit <tool> <instructions> [--check JSON]', 'Revise and verify'],
  ],
  Library: [
    ['/save <tool> [--replace]', 'Save to this project'],
    ['/load [tool]', 'List or load saved tools'],
    ['/export <tool> [path]', 'Write a new .mjs file'],
  ],
  Session: [
    ['/model [provider] [model]', 'Inspect or switch models'],
    ['/audit <text>', 'Check input rules'],
    ['/examples', 'Show sample commands'],
    ['/help', 'Show commands'],
    ['/clear', 'Clear the terminal'],
    ['/exit', 'Close the session'],
  ],
};
const providers = ['anthropic', 'gemini', 'openai', 'deepseek', 'groq', 'ollama', 'mock'] as const;
const examples = [
  '/code text_analyzer',
  '/exec text_analyzer {"text":"hello world"}',
  '/exec data_filter {"data":[{"n":3},{"n":1}],"sortBy":"n"}',
  'Calculate the average of 10, 20, and 30',
];

function splitFirst(input: string): [string, string] {
  const match = /^(\S+)\s*([\s\S]*)$/.exec(input.trim());
  return match ? [match[1], match[2]] : ['', ''];
}

function inferProvider(model: string, current: ProviderId): ProviderId {
  const id = model.toLowerCase();
  if (id === 'simulation-engine') return 'mock';
  if (id.includes(':')) return 'ollama';
  if (/^(claude|fable|mythos|anthropic)/.test(id)) return 'anthropic';
  if (/^(gpt|o[134](?:-|$)|openai|davinci)/.test(id)) return 'openai';
  if (id.startsWith('gemini')) return 'gemini';
  if (id.startsWith('deepseek')) return 'deepseek';
  if (/^(groq|llama-3\.3-70b)/.test(id)) return 'groq';
  if (/^(llama|qwen|mistral|ollama)/.test(id)) return 'ollama';
  if (current === 'mock') throw new UsageError('Specify the provider: /model <provider> <model>');
  return current;
}

function modelCommand(kernel: AetherKernel, current: ProviderId, input: string): ProviderId {
  if (!input) {
    console.log('Current: ' + current + ' / ' + kernel.getModel());
    for (const provider of providers) {
      const variable = provider === 'ollama' ? 'OLLAMA_BASE_URL' : provider.toUpperCase() + '_API_KEY';
      const status = provider === 'mock' ? 'offline simulator' : process.env[variable] ? 'configured' : variable + ' unset';
      console.log('  ' + provider.padEnd(11) + status);
    }
    return current;
  }
  const [first, rest] = splitFirst(input);
  const explicit = providers.find(id => id === first);
  if (!explicit && rest) throw new UsageError('Unknown provider "' + first + '". Type /model to list providers.');
  const provider = explicit ?? inferProvider(first, current);
  const model = explicit ? rest || resolveProvider({ provider }).model : first;
  if (provider !== 'mock' && provider !== 'ollama') {
    const variable = provider.toUpperCase() + '_API_KEY';
    if (!process.env[variable]) throw new UsageError('Set ' + variable + ' and restart the CLI to use ' + provider + '.');
  }
  kernel.setProvider(createProvider({ provider, modelName: model }));
  kernel.setModel(model);
  console.log('Using ' + provider + ' / ' + model);
  return provider;
}

export async function startRepl() {
  let { provider } = resolveProvider();
  const kernel = new AetherKernel({ provider });
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const colorDepth = interactive && process.env.NO_COLOR === undefined && process.env.TERM !== 'dumb'
    ? process.stdout.getColorDepth() : 1;
  const foreground = colorDepth >= 8 ? '38;5;109' : '36';
  const accent = (text: string) => colorDepth >= 4 ? '\x1b[' + foreground + 'm' + text + '\x1b[39m' : text;
  const commandNames = Object.values(commandGroups).flat().map(([usage]) => usage.split(' ')[0]);
  const rl = createInterface({
    input: process.stdin, output: process.stdout, terminal: interactive,
    completer(line: string): [string[], string] {
      const [command] = splitFirst(line);
      let choices = commandNames;
      if (line.includes(' ')) {
        const names = command === '/model' ? providers :
          ['/edit', '/export', '/save'].includes(command) ? kernel.registry.list().filter(tool => tool.isSynthesized).map(tool => tool.name) :
          ['/code', '/inspect', '/exec'].includes(command) ? kernel.registry.list().map(tool => tool.name) : [];
        choices = names.map(name => command + ' ' + name);
      }
      return [choices.filter(choice => choice.startsWith(line)), line];
    },
  });
  const prompt = () => {
    if (interactive) {
      rl.setPrompt(accent(provider) + ' › ');
      rl.prompt();
    }
  };
  if (interactive) {
    console.log(accent('AetherFlow') + '  ' + provider + ' / ' + kernel.getModel());
    console.log('Enter a goal or type /help.');
    rl.on('SIGINT', () => rl.close());
  }

  try {
    prompt();
    for await (const line of rl) {
      const input = line.trim();
      const [command, args] = splitFirst(input);
      if (['/exit', '/quit', 'exit', 'quit'].includes(input)) break;
      try {
        // Bare aliases apply only when entered alone. "Help me ..." is a goal.
        switch (command.startsWith('/') ? command : input) {
          case '': break;
          case '/help': case 'help': case '?':
            for (const [title, rows] of Object.entries(commandGroups)) {
              const width = Math.max(...rows.map(([usage]) => usage.length));
              console.log(accent(title));
              for (const [usage, detail] of rows) {
                const row = '  ' + usage.padEnd(width) + '  ' + detail;
                console.log(interactive && row.length > process.stdout.columns
                  ? '  ' + usage + '\n    ' + detail : row);
              }
            }
            break;
          case '/examples': case 'examples': console.log(examples.join('\n')); break;
          case '/clear': case 'clear': if (interactive) console.clear(); break;
          case '/model': provider = modelCommand(kernel, provider, args); break;
          case '/tools':
            for (const tool of kernel.registry.list()) {
              console.log(tool.name.padEnd(21) + (tool.isSynthesized ? '[generated] ' : '') + tool.description);
            }
            break;
          case '/inspect': case '/code': {
            const tool = inspectTool(kernel, requireText(args, '/code <tool>'));
            console.log(tool.name + '  ·  ' + (tool.isSynthesized ? 'generated JavaScript' : 'built-in'));
            console.log(tool.description);
            for (const p of tool.parameters) console.log('  ' + p.name + ' (' + p.type + (p.required ? ', required' : '') + ')  ' + p.description);
            if (tool.synthesizedCode) console.log('\n' + tool.synthesizedCode);
            break;
          }
          case '/exec': {
            const [name, json] = splitFirst(requireText(args, '/exec <tool> [json]'));
            await executeTool(kernel, name, json);
            break;
          }
          case '/save': {
            const [name, flag] = splitFirst(requireText(args, '/save <tool> [--replace]'));
            if (flag && flag !== '--replace') throw new UsageError('Usage: /save <tool> [--replace]');
            await kernel.saveTool(name, { replace: flag === '--replace' });
            console.log('Saved ' + name + ' in .aetherflow/tools');
            break;
          }
          case '/load':
            if (!args) {
              const { projectRoot, names } = await kernel.listSavedTools();
              console.log('Project: ' + projectRoot);
              console.log(names.length ? names.join('\n') : 'No saved tools. Use /save <tool> to save one.');
              break;
            }
            await kernel.loadTool(args);
            console.log('Loaded ' + args + '. Use /code or /exec to inspect or run it.');
            break;
          case '/export': {
            const [name, path] = splitFirst(requireText(args, '/export <tool> [path]'));
            await exportTool(kernel, name, path.replace(/^"([\s\S]*)"$/, '$1'));
            break;
          }
          case '/edit': {
            const [name, request] = splitFirst(args);
            const { text: instructions, check } = await parseToolRequest(request);
            requireText(instructions, '/edit <tool> <instructions>');
            const tool = inspectTool(kernel, name);
            if (!tool.isSynthesized) throw new UsageError('Only generated tools can be edited. See /tools.');
            const result = await kernel.editTool(name, instructions, check);
            if (!result.success) throw new Error(result.error || 'Revision failed.');
            console.log('Updated ' + name + '. Inspect it with /code ' + name + '.');
            break;
          }
          case '/synth': {
            const [name, purpose] = splitFirst(requireText(args, '/synth <name> [purpose]'));
            await synthesize(kernel, name, purpose);
            break;
          }
          case '/audit': {
            const audit = kernel.firewall.auditInput(requireText(args, '/audit <text>'));
            console.log(JSON.stringify({ allowed: audit.allowed, riskScore: audit.riskScore, flaggedRules: audit.flaggedRules }, null, 2));
            break;
          }
          default:
            if (command.startsWith('/')) throw new UsageError('Unknown command "' + command + '". Type /help.');
            await runGoal(kernel, input);
        }
      } catch (error) {
        console.error('aether: ' + (error instanceof Error ? error.message : String(error)));
        if (!interactive) process.exitCode = error instanceof UsageError ? 2 : 1;
      }
      prompt();
    }
  } finally {
    rl.close();
    await kernel.stop();
  }
}
