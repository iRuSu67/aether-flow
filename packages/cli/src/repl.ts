import { createInterface } from 'node:readline';
import { AetherKernel, createProvider, resolveProvider, type ProviderId } from '@aether-flow/core';
import { executeTool, inspectTool, requireText, runGoal, synthesize, UsageError } from './commands.js';

const commands = [
  ['/help', 'Show this guide'],
  ['/examples', 'Show copyable inputs'],
  ['/model [provider] [model]', 'Inspect configuration or switch model'],
  ['/tools', 'List tools in this session'],
  ['/code <tool>', 'Show parameters and generated source'],
  ['/exec <tool> [json]', 'Execute a tool with a JSON object'],
  ['/synth <name> [purpose]', 'Generate and verify a tool in Docker'],
  ['/audit <text>', 'Check text against the input rules'],
  ['/clear', 'Clear the terminal'],
  ['/exit', 'Close the session'],
];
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
  const commandNames = commands.map(([usage]) => usage.split(' ')[0]);
  const rl = createInterface({
    input: process.stdin, output: process.stdout, terminal: interactive,
    completer(line: string): [string[], string] {
      const [command] = splitFirst(line);
      let choices = commandNames;
      if (line.includes(' ')) {
        const names = command === '/model' ? providers :
          ['/code', '/inspect', '/exec'].includes(command) ? kernel.registry.list().map(tool => tool.name) : [];
        choices = names.map(name => command + ' ' + name);
      }
      return [choices.filter(choice => choice.startsWith(line)), line];
    },
  });
  const prompt = () => {
    if (interactive) {
      rl.setPrompt('aether [' + provider + '] › ');
      rl.prompt();
    }
  };
  if (interactive) {
    console.log('AetherFlow   ' + provider + ' / ' + kernel.getModel());
    console.log('Enter a goal, /examples for a first run, or /help for commands.\n');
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
            for (const [usage, detail] of commands) console.log(usage.padEnd(29) + detail);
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
