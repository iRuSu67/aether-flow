import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const entry = fileURLToPath(new URL('../dist/bin.js', import.meta.url));
function cli(args, input = '', environment = {}) {
  const result = spawnSync(process.execPath, [entry, ...args], {
    cwd: tmpdir(), input, encoding: 'utf8', timeout: 20000,
    env: { ...process.env, PROVIDER: 'mock', ...environment },
  });
  if (result.error) throw result.error;
  return result;
}

test('help and version are clean and do not require a provider', () => {
  const help = cli(['--help'], '', { PROVIDER: 'invalid' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /First session/);
  assert.doesNotMatch(help.stdout, /\u001b/);
  assert.match(cli(['--version']).stdout, /^\d+\.\d+\.\d+\s*$/);
});

test('redirected help and errors stay plain even when terminal color is requested', () => {
  const result = cli(['repl'], '/help\n/typo\n/exit', { FORCE_COLOR: '3' });
  assert.equal(result.status, 2);
  assert.match(result.stdout, /^Tools[\s\S]+Library[\s\S]+Session/m);
  assert.doesNotMatch(result.stdout + result.stderr, /\u001b|AetherFlow|›/);
  assert.match(result.stderr, /Unknown command/);
});

test('one-shot commands reject common usage mistakes before starting a goal', () => {
  for (const args of [['typo'], ['run'], ['synth'], ['serve', '99999']]) {
    const result = cli(args);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Usage:|Unknown command/);
  }
});

test('piped commands share state, finish in order and exit without prompts', () => {
  const session = cli(['repl'], [
    '/exec memory_store {"key":"release","content":"Review the CLI"}',
    '/exec memory_query {"query":"Review the CLI","topK":1}',
    '/exit',
    '/bad-after-exit',
  ].join('\n'));
  assert.equal(session.status, 0, session.stderr);
  assert.equal(session.stderr, '');
  assert.ok(session.stdout.indexOf('"stored": true') >= 0);
  assert.ok(session.stdout.indexOf('Review the CLI') > session.stdout.indexOf('"stored": true'));
  assert.doesNotMatch(session.stdout, /aether \[|\u001b/);
});

test('typos and malformed tool arguments report usage errors and allow recovery', () => {
  const session = cli(['interactive'], [
    '/typo', '/exec text_analyzer {bad}', '/exec text_analyzer []',
    '/exec text_analyzer {}', '/exec text_analyzer {"text":42}', '/exec text_analyzer {"text":"hello world"}',
  ].join('\n'));
  assert.equal(session.status, 2);
  assert.match(session.stderr, /Unknown command/);
  assert.match(session.stderr, /Expected a JSON object/);
  assert.match(session.stderr, /Missing argument "text"/);
  assert.match(session.stderr, /text must be of type string/);
  assert.equal(JSON.parse(session.stdout).avgWordLength, '5.0');
});

test('explicit model selection supports custom IDs without a model call', () => {
  const session = cli(['repl'], '/model ollama fixture:latest\n/model\n/exit\n');
  assert.equal(session.status, 0);
  assert.match(session.stdout, /Current: ollama \/ fixture:latest/);
});

test('runtime configuration errors use stderr and exit code 1', () => {
  const result = cli(['run', 'example'], '', { PROVIDER: 'invalid' });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Unknown provider/);
});

test('edit is discoverable and rejects incomplete, unknown and built-in targets', () => {
  const result = cli(['repl'], '/help\n/edit\n/edit absent fix it\n/edit text_analyzer change it\n/exit');
  assert.equal(result.status, 2);
  assert.match(result.stdout, /\/edit <tool> <instructions>/);
  assert.match(result.stderr, /Usage: \/edit/);
  assert.match(result.stderr, /Unknown tool "absent"/);
  assert.match(result.stderr, /Only generated tools/);
});

test('repl edits a generated tool in place and keeps the verified revision after failed retries', () => {
  const fixture = new URL('./fixtures/edit-provider.js', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--import', fixture, entry, 'repl'], {
    cwd: tmpdir(), encoding: 'utf8', timeout: 90000,
    env: { ...process.env, PROVIDER: 'mock' },
    input: [
      '/synth counter Return one', '/exec counter {}',
      '/edit counter Return two instead', '/exec counter {}',
      '/edit counter Request failing revision', '/code counter', '/exec counter {}', '/exit',
    ].join('\n'),
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /Updated counter/);
  assert.match(result.stderr, /fixture failure/);
  assert.deepEqual([...result.stdout.matchAll(/"count": (\d)/g)].map(match => match[1]), ['1', '2', '2']);
  assert.match(result.stdout, /counter[\s\S]*return \{ count: 2 \}/);
});

test('export saves the edited module for plain Node and preserves an existing destination', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'aether-export-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const existing = join(cwd, 'already here.mjs');
  writeFileSync(existing, '// keep my code');
  const fixture = new URL('./fixtures/edit-provider.js', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--import', fixture, entry, 'repl'], {
    cwd, encoding: 'utf8', timeout: 90000, env: { ...process.env, PROVIDER: 'mock' },
    input: [
      '/synth counter Return one', '/edit counter Return two instead', '/export counter',
      '/export counter "second copy.mjs"', '/export counter "already here.mjs"', '/exit',
    ].join('\n'),
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /File already exists/);
  assert.equal(readFileSync(existing, 'utf8'), '// keep my code');
  assert.equal(readFileSync(join(cwd, 'counter.mjs'), 'utf8'), readFileSync(join(cwd, 'second copy.mjs'), 'utf8'));

  const run = spawnSync(process.execPath, ['--input-type=module', '-e',
    "import counter from './counter.mjs'; console.log(JSON.stringify(await counter({})));",
  ], { cwd, encoding: 'utf8', timeout: 10000 });
  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), { count: 2 });
});

test('project tool library survives restart, protects saved revisions and runs by SDK name', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'aether-library-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const fixture = new URL('./fixtures/edit-provider.js', import.meta.url).href;
  const invoke = (args, input) => {
    const result = spawnSync(process.execPath, ['--import', fixture, ...args], {
      cwd, input, encoding: 'utf8', timeout: 90000, env: { ...process.env, PROVIDER: 'mock' },
    });
    if (result.error) throw result.error;
    return result;
  };
  const repl = input => invoke([entry, 'repl'], input);
  const initial = repl('/synth add Sum two numbers\n/save add\n/edit add Return the sum in an object\n/save add\n/exit');
  assert.equal(initial.status, 1, initial.stderr);
  assert.match(initial.stderr, /already exists/);
  const saved = join(cwd, '.aetherflow', 'tools', 'add.json');
  const original = readFileSync(saved, 'utf8');
  assert.doesNotMatch(JSON.parse(original).source, /return \{ sum/);

  const revise = repl('/load add\n/edit add Return the sum in an object\n/save add --replace\n/exit');
  assert.equal(revise.status, 0, revise.stderr);
  const sdk = invoke(['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { AetherKernel, MockProvider } from ${JSON.stringify(import.meta.resolve('@aether-flow/core'))};
    MockProvider.prototype.generateText = () => { throw new Error('Unexpected model call'); };
    const aether = new AetherKernel({ provider: 'mock' });
    const execute = aether.sandbox.execute;
    aether.sandbox.execute = () => { throw new Error('Unexpected execution while loading'); };
    const add = await aether.loadTool('add');
    aether.sandbox.execute = execute;
    assert.deepEqual(await add({input:{a:2,b:3}}), {sum:5});
    await assert.rejects(aether.loadTool('add'), /already registered/);
    await assert.rejects(aether.loadTool('text_analyzer'), /already registered/);
    await assert.rejects(aether.loadTool('../add'), /portable tool name/);
    const other = new AetherKernel({ provider: 'mock', projectRoot: '.aetherflow' });
    await assert.rejects(other.loadTool('add'), /No saved tool/);
  `]);
  assert.equal(sdk.status, 0, sdk.stderr);
  const edited = JSON.parse(readFileSync(saved, 'utf8'));
  edited.source = 'export default function execute() { return process.pid; }';
  writeFileSync(saved, JSON.stringify(edited));
  const rejected = repl('/load add\n/exit');
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /failed AST verification/);
});

test('checks gate creation and revisions, survive restart, and collisions preserve the active tool', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'aether-check-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const fixture = new URL('./fixtures/edit-provider.js', import.meta.url).href;
  const run = lines => {
    const result = spawnSync(process.execPath, ['--import', fixture, entry, 'repl'], {
      cwd, input: lines.join('\n'), encoding: 'utf8', timeout: 90000, env: { ...process.env, PROVIDER: 'mock' },
    });
    if (result.error) throw result.error;
    return result;
  };
  const check = ' --check {"args":{"input":{"a":2,"b":3}},"expected":5}';
  const failed = run(['/load', '/synth add Return zero' + check, '/save add']);
  assert.match(failed.stdout, /No saved tools/);
  assert.match(failed.stderr, /expected 5, received 0/);
  assert.match(failed.stderr, /Only registered generated tools/);
  const first = run(['/synth add Sum numbers' + check, '/synth add Return zero', '/exec add {"input":{"a":2,"b":3}}', '/save add']);
  assert.match(first.stderr, /Name already in use: add.*edit/);
  assert.match(first.stdout, /^5$/m);
  const second = run(['/load', '/load add', '/edit add Return zero', '/exec add {"input":{"a":3,"b":4}}',
    '/edit add Accept numeric strings --check {"args":{"input":{"a":"2","b":3}},"expected":5}', '/save add --replace']);
  assert.ok(second.stdout.includes(cwd));
  assert.match(second.stdout, /^add$/m);
  assert.match(second.stderr, /expected 5, received 0/);
  assert.match(second.stdout, /^7$/m);
  assert.match(second.stdout, /Updated add/);
  const saved = JSON.parse(readFileSync(join(cwd, '.aetherflow', 'tools', 'add.json'), 'utf8'));
  assert.equal(saved.checks.length, 2);
});
