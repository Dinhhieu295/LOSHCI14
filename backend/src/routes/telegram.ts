import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AuthService } from '../application/services/auth-service.js';
import { config } from '../config.js';
import { asyncHandler } from '../http/async-handler.js';
import { HttpError } from '../http/errors.js';
import { requireAuth } from '../middleware/require-auth.js';
import type { TelegramUpdate } from '../telegram/client.js';
import type { TelegramNotificationService } from '../telegram/service.js';

const scenarioKindSchema = z.enum(['morning', 'urgent', 'nudge', 'evening']).default('morning');
const optionalSendTime = z.number().int().min(0).max(1439).nullable().optional();

const settingsPatchSchema = z.strictObject({
  timeZone: z.string().trim().min(1).max(100).optional(),
  morningEnabled: z.boolean().optional(),
  eveningEnabled: z.boolean().optional(),
  urgentEnabled: z.boolean().optional(),
  nudgeEnabled: z.boolean().optional(),
  morningMinute: optionalSendTime,
  eveningMinute: optionalSendTime,
  nudgeLeadMinutes: z.number().int().min(0).max(120).optional(),
});

const webhookUpdateSchema = z.object({
  update_id: z.number().int(),
  message: z.record(z.string(), z.unknown()).optional(),
  callback_query: z.record(z.string(), z.unknown()).optional(),
});

function hasValidWebhookSecret(providedHeader: string | undefined, expectedSecret: string): boolean {
  if (!providedHeader) return false;
  const provided = Buffer.from(providedHeader, 'utf8');
  const expected = Buffer.from(expectedSecret, 'utf8');
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

export function createTelegramRouter(auth: AuthService, telegram: TelegramNotificationService) {
  const router = Router();

  router.post('/webhook', asyncHandler(async (req, res) => {
    const secret = config.TELEGRAM_WEBHOOK_SECRET;
    if (!config.TELEGRAM_BOT_TOKEN || !secret) {
      throw new HttpError(503, 'Webhook Telegram chưa được cấu hình.', 'TELEGRAM_NOT_CONFIGURED');
    }
    if (!hasValidWebhookSecret(req.header('x-telegram-bot-api-secret-token'), secret)) {
      throw new HttpError(401, 'Webhook secret không hợp lệ.', 'INVALID_WEBHOOK_SECRET');
    }
    const update = webhookUpdateSchema.parse(req.body) as unknown as TelegramUpdate;
    await telegram.handleUpdate(update);
    res.json({ ok: true });
  }));

  router.use(requireAuth(auth));

  router.get('/settings', asyncHandler(async (req, res) => {
    res.json(await telegram.getSettings(req.userId!));
  }));

  router.put('/settings', asyncHandler(async (req, res) => {
    const patch = settingsPatchSchema.parse(req.body);
    res.json(await telegram.updateSettings(req.userId!, patch));
  }));

  router.post('/link-code', asyncHandler(async (req, res) => {
    res.status(201).json(await telegram.createLinkCode(req.userId!));
  }));

  router.delete('/link', asyncHandler(async (req, res) => {
    res.json(await telegram.unlink(req.userId!));
  }));

  router.get('/preview', asyncHandler(async (req, res) => {
    const kind = scenarioKindSchema.parse(typeof req.query.kind === 'string' ? req.query.kind : undefined);
    res.json(await telegram.preview(req.userId!, kind));
  }));

  router.post('/test-send', asyncHandler(async (req, res) => {
    const body = z.object({ kind: scenarioKindSchema }).default({ kind: 'morning' }).parse(req.body ?? {});
    res.json(await telegram.sendTest(req.userId!, body.kind));
  }));

  return router;
}
