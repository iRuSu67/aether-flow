import assert from 'node:assert/strict';
import test from 'node:test';
import { AetherKernel, createProvider, resolveProvider, type ProviderId } from '../index.js';

test('kernel selects each configured adapter and keeps credentials out of startup history', () => {
  const adapters: Record<ProviderId, string> = {
    mock: 'MockSimulationEngine', gemini: 'GoogleGeminiProvider', anthropic: 'AnthropicClaudeProvider',
    openai: 'OpenAICompatibleProvider', deepseek: 'deepseek', groq: 'groq', ollama: 'ollama',
  };
  for (const provider of Object.keys(adapters) as ProviderId[]) {
    const kernel = new AetherKernel({ provider, modelName: 'fixture', apiKey: 'private-test-key' });
    assert.equal(kernel.provider.name, adapters[provider]);
    const init = kernel.bus.getHistory().find(event => event.type === 'kernel:init');
    assert.deepEqual(init?.payload, { provider: adapters[provider], model: 'fixture' });
  }
});

test('an explicit provider uses its own credential even with another API key configured', async t => {
  const saved = { ...process.env };
  t.after(() => { process.env = saved; });
  process.env.PROVIDER = 'groq';
  process.env.OPENAI_API_KEY = 'other-provider';
  delete process.env.GROQ_API_KEY;
  assert.equal(resolveProvider().provider, 'groq');
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [] }));
  await assert.rejects(createProvider().generateText({ prompt: 'test' }), /API key/);
  assert.equal(fetch.mock.callCount(), 0);
  process.env.GROQ_API_KEY = 'groq-fixture';
  await createProvider().generateText({ prompt: 'test' });
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer groq-fixture');
});

test('goal failure stops dependent steps and reports the failing step to callers and telemetry', async t => {
  const kernel = new AetherKernel({ provider: 'mock' });
  t.mock.method(kernel.architect, 'process', async () => { throw new Error('fixture error'); });
  const result = await kernel.executeGoal('offline failure');
  assert.equal(result.success, false);
  assert.match(result.finalSynthesis, /fixture error/);
  assert.deepEqual(result.plan.steps.map(step => step.status), ['failed', 'pending', 'pending', 'pending']);
  assert.equal(kernel.bus.getHistory().at(-1)?.type, 'goal:failed');
});

test('successful goals report completed steps and a success event', async () => {
  const kernel = new AetherKernel({ provider: 'mock', enableJitTools: false });
  const result = await kernel.executeGoal('offline success');
  assert.equal(result.success, true);
  assert.ok(result.plan.steps.every(step => step.status === 'completed'));
  assert.equal(kernel.bus.getHistory().at(-1)?.type, 'goal:completed');
});

test('exhausted tool synthesis fails the goal and preserves the diagnostic', async t => {
  const kernel = new AetherKernel({ provider: 'mock' });
  t.mock.method(kernel, 'synthesizeTool', async () => ({ success: false, error: 'contract failed' }));
  const result = await kernel.executeGoal('offline synthesis failure');
  assert.equal(result.success, false);
  assert.match(result.finalSynthesis, /contract failed/);
  assert.deepEqual(result.plan.steps.map(step => step.status), ['completed', 'failed', 'pending', 'pending']);
});
