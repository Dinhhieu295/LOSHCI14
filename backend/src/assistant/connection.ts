import { config } from '../config.js';
import { HttpError } from '../http/errors.js';
import { defaultGroqModel } from './provider.js';
import type { AiConnection, AssistantStore } from './store.js';

export const defaultModels = {
  openai: config.OPENAI_MODEL, gemini: 'gemini-3.8-flash', groq: defaultGroqModel,
  ollama: config.OLLAMA_URL ? config.OLLAMA_MODEL : 'gemma4:31b',
} satisfies Record<AiConnection['provider'], string>;

export async function assistantConnection(userId: string, store?: AssistantStore): Promise<AiConnection> {
  if (await store?.prefersOllama(userId)) return { provider: 'ollama', model: defaultModels.ollama };
  const saved = await store?.connection(userId);
  if (saved) return saved;
  if (config.OPENAI_API_KEY) return { provider: 'openai', model: defaultModels.openai, apiKey: config.OPENAI_API_KEY };
  if (config.OLLAMA_URL) return { provider: 'ollama', model: defaultModels.ollama };
  throw new HttpError(503, 'Chọn kết nối trong Cài đặt để dùng trợ lý.', 'ASSISTANT_UNAVAILABLE');
}
