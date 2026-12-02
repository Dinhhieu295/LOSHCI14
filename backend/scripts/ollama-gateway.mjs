import { createHash, timingSafeEqual } from 'node:crypto';
import express from 'express';

const key = process.env.OLLAMA_API_KEY?.trim();
if (!key || key.length < 32) throw new Error('Set OLLAMA_API_KEY to a secret of at least 32 characters.');

const model = process.env.OLLAMA_MODEL || 'qwen3.5:2b-q4_K_M';
const port = Number(process.env.OLLAMA_GATEWAY_PORT || 11435);
const chatUrl = 'http://127.0.0.1:11434/api/chat';
const hash = (value) => createHash('sha256').update(value).digest();
const expected = hash(`Bearer ${key}`);
const app = express();
let busy = false;

app.disable('x-powered-by');
app.post('/api/chat', (req, res, next) => {
  if (!timingSafeEqual(hash(req.get('authorization') || ''), expected)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  next();
}, express.json({ limit: '12mb', inflate: false }), async (req, res) => {
  const { messages, tools, format, options } = req.body ?? {};
  if (req.body?.model !== model || !Array.isArray(messages) || messages.length === 0) {
    res.status(400).json({ error: 'Invalid chat request' });
    return;
  }
  if (busy) {
    res.set('Retry-After', '10').status(429).json({ error: 'Ollama is handling another request' });
    return;
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once('close', abort);
  busy = true;
  try {
    const upstream = await fetch(chatUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model, messages, tools, format, stream: false, think: false,
        options: { temperature: options?.temperature === 0 ? 0 : undefined,
          num_predict: options?.num_predict === 2400 ? 2400 : 1500 },
      }),
      redirect: 'error',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(95_000)]),
    });
    if (!upstream.ok) {
      res.status(502).json({ error: 'Ollama rejected the chat request' });
      return;
    }
    res.json(await upstream.json());
  } catch {
    if (!res.destroyed) res.status(502).json({ error: 'Ollama is unavailable' });
  } finally {
    busy = false;
    res.off('close', abort);
  }
});

app.use((error, _req, res, _next) => {
  const status = error.status === 413 ? 413 : 400;
  res.status(status).json({ error: 'Invalid chat payload' });
});

app.listen(port, '127.0.0.1', () => console.log(`Ollama gateway listening on 127.0.0.1:${port}`));
