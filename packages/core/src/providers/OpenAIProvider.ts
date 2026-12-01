import { CompletionRequest, ModelProvider } from './ModelProvider.js';

export class OpenAIProvider implements ModelProvider {
  public name = 'OpenAICompatibleProvider';
  private apiKey: string;
  private baseURL: string;
  private model: string;

  constructor(apiKey?: string, model?: string, baseURL = 'https://api.openai.com/v1', provider = 'openai') {
    this.apiKey = apiKey ?? process.env.OPENAI_API_KEY ?? '';
    this.name = provider === 'openai' ? this.name : provider;
    this.model =
      model ||
      process.env.OPENAI_MODEL ||
      process.env.MODEL_NAME ||
      process.env.MODEL ||
      'gpt-4o';
    this.baseURL = baseURL;
  }

  setModel(model: string): void {
    this.model = model;
  }

  getModel(): string {
    return this.model;
  }

  async generateText(request: CompletionRequest): Promise<string> {
    if (!this.apiKey) {
      throw new Error(
        'An API key is required for ' + this.name + '.'
      );
    }

    const messages = [];
    if (request.systemPrompt) {
      messages.push({ role: 'system', content: request.systemPrompt });
    }
    messages.push({ role: 'user', content: request.prompt });

    const response = await fetch(`${this.baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        temperature: request.temperature ?? 0.7,
        max_tokens: request.maxTokens ?? 2048,
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`OpenAI API Error (${response.status}): ${err}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };

    return data.choices?.[0]?.message?.content || '';
  }

  async generateStructured<T>(request: CompletionRequest, schemaDescription: string): Promise<T> {
    const prompt = `${request.prompt}\nRespond strictly with valid JSON conforming to:\n${schemaDescription}`;
    const text = await this.generateText({ ...request, prompt });
    const cleaned = text.replace(/```json/g, '').replace(/```/g, '').trim();
    return JSON.parse(cleaned) as T;
  }
}
