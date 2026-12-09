import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const flags = process.argv.slice(2);
if (flags.length > 1 || (flags.length && !['--docker', '--live'].includes(flags[0]))) {
  throw new Error('Usage: npm run smoke:release -- [--docker | --live]');
}
const live = flags.includes('--live');
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Start with npm run smoke:release.');
const docker = live || flags.includes('--docker') || spawnSync('docker', ['--version'], { stdio: 'ignore', timeout: 2000 }).status === 0;
function checkStep(label, result) {
  if (!result.error && result.status === 0) return;
  const status = [];
  if (result.status !== null) status.push('exit ' + result.status);
  if (result.signal) status.push('signal ' + result.signal);
  if (result.error) status.push(result.error.code || 'spawn error');
  const detail = !live && result.stderr ? '\n' + result.stderr.trimEnd() : '';
  throw new Error('[' + label + '] ' + (status.join(', ') || 'no exit status') + detail);
}

if (docker) {
  checkStep('docker-info', spawnSync('docker', ['info'], { stdio: 'ignore', timeout: 15000 }));
}
if (live) {
  if (!['ollama', 'openai', 'gemini', 'anthropic', 'groq', 'deepseek'].includes(process.env.PROVIDER)) {
    throw new Error('[provider-config] Explicitly select an authorized provider in PROVIDER.');
  }
}
const cwd = mkdtempSync(join(tmpdir(), 'aether-release-'));
function run(label, args, input, noCredentials = false, inspect) {
  const env = { ...process.env, AETHER_TEST_REQUIRE_DOCKER: docker ? '1' : '0' };
  if (!live || noCredentials) {
    env.PROVIDER = 'mock';
    for (const key of Object.keys(env)) if (key.endsWith('_API_KEY')) delete env[key];
  }
  const result = spawnSync(process.execPath, args, { cwd, env, input, encoding: 'utf8', timeout: 180000 });
  if (inspect && !result.error && result.signal === null) inspect(result);
  checkStep(label, result);
  return result.stdout;
}
try {
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  const archives = ['core', 'cli'].map(pkg => {
    const output = run('pack-' + pkg, [npm, 'pack', join(root, 'packages', pkg), '--ignore-scripts', '--json'], undefined, true);
    return './' + JSON.parse(output)[0].filename;
  });
  run('install-packages', [npm, 'install', '--ignore-scripts', '--no-audit', '--no-fund', ...archives], undefined, true);
  const preload = [];
  if (!live) {
    const fixture = join(cwd, 'fixture.mjs');
    copyFileSync(join(root, 'packages/cli/test/fixtures/edit-provider.js'), fixture);
    preload.push('--import', pathToFileURL(fixture).href);
  }
  const cli = [...preload, join(cwd, 'node_modules/@aether-flow/cli/dist/bin.js'), 'repl'];
  const basic = ' --check {"args":{"input":{"a":2,"b":3}},"expected":5}';
  const strings = ' --check {"args":{"input":{"a":"2","b":3,"c":1}},"expected":6}';
  // Frame each command's stdout using the installed CLI's own static examples.
  const separator = run('read-command-marker', cli, '/examples\n/exit\n');
  function session(label, steps) {
    const lines = steps.flatMap(step => [step.command, '/examples']);
    run(label, cli, [...lines, '/exit'].join('\n'), false, result => {
      const outputs = result.stdout.split(separator);
      const failure = result.stderr.split('\n').find(line => line.startsWith('aether:')) || '';
      const categories = [
        [/OpenAI API Error \(404\)/, 'provider-not-found'],
        [/OpenAI API Error \(500\)/, 'provider-server-error'],
        [/API Error|fetch failed|API key is required/, 'provider-request'],
        [/AST Security Scan Failed/, 'static-validation'],
        [/ expected .*received /, 'arithmetic-mismatch'],
        [/timed? ?out/i, 'timeout'],
        [/identical to the current source/, 'unchanged-revision'],
        [/SyntaxError|Unexpected token|export default|not a function/i, 'module-format'],
      ];
      for (const [i, step] of steps.entries()) {
        if (i >= outputs.length - 1 || !step.accept(outputs[i].trim(), result.stderr)) {
          const category = categories.find(([pattern]) => pattern.test(failure))?.[1] || 'unexpected-command-result';
          throw new Error('[' + step.label + '] ' + category);
        }
        console.log('Passed [' + step.label + ']');
      }
    });
  }
  const equals = expected => output => output === expected;
  session('create-session', [
    { label: 'synth-add-with-check', command: '/synth add Sum args.input.a and args.input.b as numbers' + basic,
      accept: (output, stderr) => Boolean(output) && /^Verified add in \d+ attempt\(s\)\./m.test(stderr) },
    { label: 'execute-add', command: '/exec add {"input":{"a":2,"b":3}}', accept: equals('5') },
    { label: 'save-add', command: '/save add', accept: equals('Saved add in .aetherflow/tools') },
  ]);
  session('revision-session', [
    { label: 'load-add', command: '/load add', accept: equals('Loaded add. Use /code or /exec to inspect or run it.') },
    { label: 'edit-add-with-check', command: '/edit add Accept numeric strings and include optional third operand args.input.c in the sum.' + strings,
      accept: equals('Updated add. Inspect it with /code add.') },
    { label: 'save-revision', command: '/save add --replace', accept: equals('Saved add in .aetherflow/tools') },
  ]);
  const sdk = join(cwd, 'consumer.mjs');
  writeFileSync(sdk, `import assert from 'node:assert/strict';
import { AetherKernel } from '@aether-flow/core';
const aether = new AetherKernel({provider:'mock'});
const add = await aether.loadTool('add');
assert.deepEqual(await add({input:{a:2,b:3}}), 5);
assert.deepEqual(await add({input:{a:'7',b:4,c:2}}), 13);
await aether.stop();`);
  run('assert-sdk-result', [...preload, sdk], undefined, true);
  console.log('Packed CLI and SDK passed create, check, edit, save, restart and SDK lookup by name (' + (live ? 'live provider + Docker' : docker ? 'deterministic fixture + Docker' : 'deterministic fixture + development subprocess') + ').');
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
