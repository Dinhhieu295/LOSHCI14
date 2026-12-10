import { Router } from 'express';
import { z } from 'zod';
import type { AuthService } from '../application/services/auth-service.js';
import { calendarAwakeWindow, calendarPlanningHours } from '../application/services/calendar-planner.js';
import { asyncHandler } from '../http/async-handler.js';
import { clockTimeSchema as time } from '../http/clock-schema.js';
import type { TaskCalendarRepository } from '../infrastructure/repositories/task-calendar-repository.js';
import { requireAuth } from '../middleware/require-auth.js';

const interval = {
  date: z.iso.date(),
  start: z.number().int().min(0).max(1425),
  end: z.number().int().min(15).max(1440),
};
const validLength = ({ start, end }: { start: number; end: number }) => end - start >= 15;
export const calendarTimeFields = z.object(interval);
export const calendarTimeSchema = calendarTimeFields.refine(validLength);
export const commuteMinutesSchema = z.number().int().min(0).max(1440).optional();
const blockSchema = z.object({ ...interval, taskId: z.uuid(), assignment: z.literal(true).optional() }).refine(validLength);
export const calendarBlocksSchema = z.object({ blocks: z.array(blockSchema).min(1).max(100) });
const timeZone = z.string().min(1).max(100).optional();
const period = z.enum(['morning', 'afternoon', 'evening']);
const sleepTime = z.union([
  time,
  z.strictObject({ mode: z.enum(['fixed', 'irregular']), time }),
  z.strictObject({ mode: z.literal('range'), start: time, end: time })
    .refine(({ start, end }) => start !== end, { path: ['end'], message: 'Hai đầu khoảng giờ phải khác nhau.' }),
]);
const sleepHours = z.strictObject({ bedtime: sleepTime, wakeTime: sleepTime });
const routineMinutes = z.number().int().min(0).max(120).optional();
const sleepSchedule = z.strictObject({
  weekday: sleepHours, weekend: sleepHours.optional(), afterWakeMinutes: routineMinutes, beforeSleepMinutes: routineMinutes,
}).refine(({ weekday, weekend, afterWakeMinutes = 0, beforeSleepMinutes = 0 }) =>
  [weekday, weekend ?? weekday].every((hours) => calendarAwakeWindow(hours).length > afterWakeMinutes + beforeSleepMinutes),
{ message: 'Giờ ngủ, giờ thức và khoảng đệm phải chừa lại một khoảng giờ thức để xếp lịch.' });
const focusWindow = z.strictObject({ start: time, end: time })
  .refine(({ start, end }) => start !== end, { path: ['end'], message: 'Giờ bắt đầu và kết thúc phải khác nhau.' });
const preferencesFields = {
  dailyMinutes: z.number().int().min(30).max(1440),
  sessionMinutes: z.number().int().min(15).max(1440),
  adaptive: z.boolean(),
  sleep: sleepSchedule.nullable().optional(),
  breakMinutes: z.number().int().min(0).max(60).optional(),
  focusHours: z.strictObject({ preferred: focusWindow, fallback: focusWindow.optional() }).nullable().optional(),
};
const preferencesSchema = z.union([
  z.strictObject({ ...preferencesFields, periodOrder: z.array(period).length(3)
    .refine((order) => new Set(order).size === order.length, 'Mỗi buổi chỉ được xếp hạng một lần.') }),
  z.strictObject({ ...preferencesFields, preferredPeriod: period.nullable() })
    .transform(({ preferredPeriod, ...preferences }) => ({ ...preferences, periodOrder: preferredPeriod ? [preferredPeriod] : [] })),
]).refine(({ dailyMinutes, sessionMinutes }) => sessionMinutes <= dailyMinutes, {
  path: ['sessionMinutes'], message: 'Một phiên phải nằm trong giới hạn thời lượng mỗi ngày.',
});

export function createCalendarRouter(auth: AuthService, repository: TaskCalendarRepository) {
  const router = Router();
  router.use(requireAuth(auth));
  router.get('/preferences', asyncHandler(async (req, res) => {
    const preferences = await repository.preferences(req.userId!);
    res.json(preferences ? { ...preferences, preferredPeriod: preferences.periodOrder[0] ?? null,
      defaultAvailability: calendarPlanningHours(preferences) } : null);
  }));
  router.put('/preferences', asyncHandler(async (req, res) => {
    await repository.savePreferences(req.userId!, preferencesSchema.parse(req.body));
    res.status(204).end();
  }));
  router.get('/task-blocks', asyncHandler(async (req, res) => res.json(await repository.list(req.userId!))));
  router.post('/task-blocks/suggest', asyncHandler(async (req, res) => {
    const input = z.object({ from: z.iso.date().optional(), timeZone, taskIds: z.array(z.uuid()).max(500).optional() }).parse(req.body);
    res.json(await repository.suggest(req.userId!, input.from, input.timeZone, input.taskIds));
  }));
  router.post('/task-blocks', asyncHandler(async (req, res) => {
    const { blocks } = calendarBlocksSchema.parse(req.body);
    res.status(201).json(await repository.create(req.userId!, blocks));
  }));
  router.patch('/task-blocks/:id', asyncHandler(async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const { timeZone: zone, ...target } = calendarTimeFields.extend({ timeZone }).refine(validLength).parse(req.body);
    res.json(await repository.move(req.userId!, id, target, zone));
  }));
  router.delete('/task-blocks/:id', asyncHandler(async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    await repository.remove(req.userId!, id);
    res.status(204).end();
  }));
  return router;
}
