#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { requireText, runGoal, synthesize, UsageError } from './commands.js';

const help = `AetherFlow · JavaScript tools for language models

Usage   aether <command>       From a checkout: npm run cli -- <command>

  repl                      Start an interactive session
  run "<goal>"              Execute one goal and print the result
  synth <name> [purpose] [--check JSON]  Generate, verify and print a JavaScript tool
  demo                      Run a sample goal with your configured model
  serve [port]              Start a telemetry WebSocket (default 4884)
  --version                 Print the CLI version
  --help                    Show this guide

First session
  npm run cli -- repl
  /exec text_analyzer {"text":"hello world"}

Built-in text analysis works offline. Generated tools require Docker.`;

async function main() {
  const [requested, ...args] = process.argv.slice(2);
  const command = requested ?? (process.stdin.isTTY && process.stdout.isTTY ? 'repl' : 'help');
  if (['help', '--help', '-h'].includes(command) || args[0] === '--help') {
    console.log(help);
    return;
  }
  if (command === '--version' || command === '-v') {
    const metadata = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    console.log(metadata.version);
    return;
  }

  try {
    process.loadEnvFile?.();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  if (command === 'repl' || command === 'interactive') {
    if (args.length) throw new UsageError('Usage: aether repl');
    const { startRepl } = await import('./repl.js');
    await startRepl();
    return;
  }
  if (command === 'serve') {
    const port = Number(args[0] ?? 4884);
    if (args.length > 1 || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new UsageError('Usage: aether serve [port from 1 to 65535]');
    }
    const { AetherKernel } = await import('@aether-flow/core');
    const kernel = new AetherKernel({ provider: 'mock' });
    await kernel.startTelemetry(port);
    console.error('Telemetry listening on port ' + port + '. Press Ctrl+C to stop.');
    const stop = () => { void kernel.stop(); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    return;
  }
  if (!['demo', 'run', 'synth'].includes(command)) {
    throw new UsageError('Unknown command "' + command + '". Run aether --help.');
  }
  if (command === 'run') requireText(args.join(' '), 'aether run "<goal>"');
  if (command === 'synth') requireText(args[0] || '', 'aether synth <name> [purpose]');
  if (command === 'demo' && args.length) throw new UsageError('Usage: aether demo');
  const { AetherKernel } = await import('@aether-flow/core');
  const kernel = new AetherKernel();
  try {
    if (command === 'synth') await synthesize(kernel, args[0], args.slice(1).join(' '));
    else await runGoal(kernel, command === 'demo' ? 'Calculate the average of 10, 20, and 30' : args.join(' '));
  } finally {
    await kernel.stop();
  }
}

main().catch(error => {
  console.error('aether: ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = error instanceof UsageError ? 2 : 1;
});
