import type { KernelConfig } from '../types.js';
import { AnthropicProvider } from './AnthropicProvider.js';
import { GeminiProvider } from './GeminiProvider.js';
import { MockProvider } from './MockProvider.js';
import { OpenAIProvider } from './OpenAIProvider.js';
import type { ModelProvider } from './ModelProvider.js';

export type ProviderId = NonNullable<KernelConfig['provider']>;

const defaults = {
  anthropic: 'claude-fable-5',
  gemini: 'gemini-3.5-flash-lite',
  openai: 'gpt-4o-mini',
  deepseek: 'deepseek-chat',
  groq: 'llama-3.3-70b-versatile',
  ollama: 'llama3.2',
  mock: 'simulation-engine',
} satisfies Record<ProviderId, string>;

export function resolveProvider(config: KernelConfig = {}) {
  const env = process.env;
  const detected = (Object.keys(defaults) as ProviderId[]).find(id =>
    id === 'ollama' ? env.OLLAMA_BASE_URL : id !== 'mock' && env[id.toUpperCase() + '_API_KEY']
  );
  const id = config.provider ?? env.PROVIDER ?? detected ?? 'mock';
  if (!Object.hasOwn(defaults, id)) throw new Error('Unknown provider: ' + id);
  const provider = id as ProviderId;
  const model = config.modelName || env[id.toUpperCase() + '_MODEL'] || env.MODEL_NAME || env.MODEL || defaults[provider];
  return { provider, model };
}

export function createProvider(config: KernelConfig = {}): ModelProvider {
  const { provider, model } = resolveProvider(config);
  const key = config.apiKey ?? process.env[provider.toUpperCase() + '_API_KEY'] ?? '';
  switch (provider) {
    case 'mock': return new MockProvider();
    case 'gemini': return new GeminiProvider(key, model);
    case 'anthropic': return new AnthropicProvider(key, model, config.baseURL);
    case 'openai': return new OpenAIProvider(key, model, config.baseURL);
    case 'deepseek': return new OpenAIProvider(key, model, config.baseURL ?? 'https://api.deepseek.com/v1', provider);
    case 'groq': return new OpenAIProvider(key, model, config.baseURL ?? 'https://api.groq.com/openai/v1', provider);
    case 'ollama': {
      const base = (config.baseURL || process.env.OLLAMA_BASE_URL || 'http://localhost:11434').replace(/\/+$/, '');
      return new OpenAIProvider(key || 'ollama', model, base.endsWith('/v1') ? base : base + '/v1', provider);
    }
  }
}
