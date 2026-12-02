import type { AvailabilityWindow, CalendarTime, PlannedTaskTime, TaskBlockInput } from '../models.js';
import { ApplicationError } from '../errors.js';

export const calendarDefaultHours: AvailabilityWindow[] = Array.from({ length: 7 }, (_, day) =>
  ({ weekday: day + 1, start: '07:00', end: '22:00' }));
const minimumSession = 15;
const maximumSession = 90;
const dailyBudget = 180;
const rest = 15;

export type CalendarClock = { date: string; minute: number };
export type CalendarWork = {
  taskId: string;
  assignment?: true;
  deadline: string | null;
  estimate: string;
  actual?: string;
  planned?: PlannedTaskTime;
};

export function calendarClock(timeZone = 'Asia/Ho_Chi_Minh', now = new Date()): CalendarClock {
  try {
    const [date, time] = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(now).split(' ');
    return { date: date!, minute: clockMinutes(time!) };
  } catch {
    throw new ApplicationError('INVALID_CALENDAR_TIME_ZONE', 'Múi giờ không hợp lệ.');
  }
}

export function clockMinutes(time: string) {
  const [hour, minute] = time.split(':').map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}

export function calendarWeekday(date: string) {
  return (new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7 + 1;
}

export function shiftCalendarDate(date: string, days: number) {
  const value = new Date(date + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function durationMinutes(value: string) {
  const raw = value.toLowerCase().trim().replace(',', '.');
  if (/^\d+$/.test(raw)) return Number(raw);
  const match = /^(?:(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h|giờ|tiếng))?\s*(?:(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|m|phút))?$/u.exec(raw);
  return match ? Math.round(Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0)) : 0;
}

const workKey = (work: Pick<TaskBlockInput, 'assignment' | 'taskId'>) => (work.assignment ? 'assignment:' : 'task:') + work.taskId;
const latest = (left: string, right: string) => left > right ? left : right;
const earliest = (left: string, right: string) => left < right ? left : right;
const roundUp = (value: number) => Math.ceil(value / 15) * 15;
const periods = { sáng: [420, 720], trưa: [660, 840], chiều: [720, 1080], tối: [1080, 1440] } as const;
type Day = { date: string; gaps: CalendarTime[]; budget: number };

export function suggestionDates(work: CalendarWork[], from: string, today: string) {
  const start = latest(from, today);
  const weekEnd = shiftCalendarDate(from, 6);
  const defaultEnd = latest(start, weekEnd);
  const deadline = work.reduce((end, item) => item.deadline && item.deadline > end ? item.deadline : end, defaultEnd);
  const end = earliest(shiftCalendarDate(start, 89), deadline);
  const dates = [];
  for (let date = start; date <= end; date = shiftCalendarDate(date, 1)) dates.push(date);
  return { dates, defaultEnd };
}

export function planCalendar(work: CalendarWork[], stored: TaskBlockInput[], dates: string[], defaultEnd: string,
  windows: AvailabilityWindow[], busyForDay: (date: string) => CalendarTime[], now: CalendarClock) {
  const bookedByDay = new Map<string, number>();
  const bookedByWork = new Map<string, { past: number; future: number }>();
  for (const block of stored) {
    const length = block.end - block.start;
    const key = workKey(block);
    const time = bookedByWork.get(key) ?? { past: 0, future: 0 };
    if (block.date < now.date || (block.date === now.date && block.end <= now.minute)) time.past += length;
    else time.future += length;
    bookedByWork.set(key, time);
    bookedByDay.set(block.date, (bookedByDay.get(block.date) ?? 0) + length);
  }

  const days: Day[] = dates.map((date) => {
    const blocked = busyForDay(date).sort((a, b) => a.start - b.start);
    const opens = windows.filter((window) => window.weekday === calendarWeekday(date))
      .map((window) => ({ start: clockMinutes(window.start), end: clockMinutes(window.end) }))
      .sort((a, b) => a.start - b.start);
    const gaps: CalendarTime[] = [];
    let previousEnd = 0;
    for (const open of opens) {
      let cursor = Math.max(previousEnd, open.start, date === now.date ? roundUp(now.minute) : 0);
      previousEnd = Math.max(previousEnd, open.end);
      for (const interval of blocked) {
        if (interval.end <= cursor) continue;
        if (interval.start >= open.end) break;
        if (interval.start - cursor >= minimumSession) gaps.push({ date, start: cursor, end: interval.start });
        cursor = Math.max(cursor, interval.end);
      }
      if (open.end - cursor >= minimumSession) gaps.push({ date, start: cursor, end: open.end });
    }
    return { date, gaps, budget: Math.max(0, dailyBudget - (bookedByDay.get(date) ?? 0)) };
  });
  const ordered = [...work].sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999') ||
    a.taskId.localeCompare(b.taskId));
  const blocks: TaskBlockInput[] = [];
  let remainingMinutes = 0;
  for (const item of ordered) {
    const booked = bookedByWork.get(workKey(item)) ?? { past: 0, future: 0 };
    const estimate = durationMinutes(item.estimate);
    let remaining = estimate ? Math.max(0, estimate - Math.max(booked.past, durationMinutes(item.actual ?? '')) - booked.future)
      : booked.past || booked.future ? 0 : 60;
    if (!remaining) continue;
    const bounds = item.planned?.period ? periods[item.planned.period] : undefined;
    const lower = item.planned?.start ?? bounds?.[0] ?? 0;
    const upper = item.planned?.end ?? bounds?.[1] ?? 1440;
    const pinnedDay = (item.planned?.period || item.planned?.start !== undefined || item.planned?.end !== undefined) &&
      item.planned?.date && item.planned.date >= now.date ? item.planned.date : undefined;
    const limit = item.deadline && item.deadline >= now.date ? item.deadline : defaultEnd;
    const room = (day: Day) => Math.min(day.budget, day.gaps.reduce((sum, gap) => {
      const length = Math.min(gap.end, upper) - roundUp(Math.max(lower, gap.start));
      if (length < minimumSession) return sum;
      const count = Math.floor((length + rest) / (maximumSession + rest));
      const tail = length - count * (maximumSession + rest);
      return sum + count * maximumSession + (tail >= minimumSession ? tail : 0);
    }, 0));
    const usable = days.filter((day) => day.date <= limit && (!pinnedDay || day.date === pinnedDay) && room(day) >= minimumSession);
    let laterCapacity = usable.reduce((sum, day) => sum + room(day), 0);
    for (const [index, day] of usable.entries()) {
      if (remaining < minimumSession || blocks.length >= 100) break;
      laterCapacity -= room(day);
      const fair = estimate ? roundUp(remaining / (usable.length - index)) : remaining;
      let target = Math.min(day.budget, remaining, Math.max(fair, remaining - laterCapacity));
      for (let i = 0; i < day.gaps.length && target >= minimumSession && blocks.length < 100; i++) {
        const gap = day.gaps[i]!;
        const start = roundUp(Math.max(lower, gap.start));
        const available = Math.min(upper, gap.end) - start;
        let length = Math.min(target, maximumSession, available);
        if (length >= minimumSession && remaining > length && remaining - length < minimumSession && length >= 2 * minimumSession) {
          length = remaining - minimumSession;
        }
        if (length < minimumSession) continue;
        const end = start + length;
        blocks.push({ date: day.date, start, end, taskId: item.taskId, ...(item.assignment ? { assignment: true } : {}) });
        const resize: CalendarTime[] = [];
        if (start - rest - gap.start >= minimumSession) resize.push({ ...gap, end: start - rest });
        if (gap.end - end - rest >= minimumSession) resize.push({ ...gap, start: end + rest });
        day.gaps.splice(i, 1, ...resize);
        i += (resize[0]?.start === gap.start ? 1 : 0) - 1;
        day.budget -= length;
        remaining -= length;
        target -= length;
      }
    }
    if (estimate) remainingMinutes += remaining;
  }
  return { blocks, remainingMinutes };
}
