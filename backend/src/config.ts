import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().url().default('postgresql://lifeos:lifeos@127.0.0.1:5432/lifeos'),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  OPENAI_API_KEY: z.string().trim().optional(),
  OPENAI_MODEL: z.string().trim().min(1).default('gpt-5-mini'),
  OLLAMA_URL: z.preprocess((value) => value === '' ? undefined : value,
    z.url({ protocol: /^https?$/ }).optional()),
  OLLAMA_API_KEY: z.string().trim().optional(),
  OLLAMA_MODEL: z.string().trim().min(1).default('qwen3.5:2b-q4_K_M'),
  ASSISTANT_SETTINGS_KEY: z.preprocess((value) => value === '' ? undefined : value, z.string().trim().min(32).optional()),
  TELEGRAM_BOT_TOKEN: z.preprocess((value) => value === '' ? undefined : value, z.string().trim().min(10).optional()),
  TELEGRAM_WEBHOOK_SECRET: z.preprocess((value) => value === '' ? undefined : value,
    z.string().trim().min(8).max(256).regex(/^[A-Za-z0-9_-]+$/).optional()),
  TELEGRAM_BOT_USERNAME: z.preprocess(
    (value) => typeof value === 'string' ? value.trim().replace(/^@+/, '') || undefined : undefined,
    z.string().min(1).optional(),
  ),
  TELEGRAM_POLLING: z.preprocess((value) => {
    if (value === '' || value === undefined) return undefined;
    if (value === true || value === 'true' || value === '1') return true;
    if (value === false || value === 'false' || value === '0') return false;
    return value;
  }, z.boolean().optional()),
  PUBLIC_APP_URL: z.preprocess((value) => value === '' ? undefined : value,
    z.url({ protocol: /^https?$/ }).optional()),
});

export const config = envSchema.parse(process.env);
