import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
