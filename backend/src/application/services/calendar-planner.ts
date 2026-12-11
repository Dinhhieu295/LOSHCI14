import type { AvailabilityWindow, CalendarPeriod, CalendarPreferences, CalendarSleepSchedule, CalendarTime, FocusWindow, PlannedTaskTime, SleepHours, SleepTime, TaskBlockInput } from '../models.js';
import { ApplicationError } from '../errors.js';

export const calendarDefaultHours: AvailabilityWindow[] = Array.from({ length: 7 }, (_, day) =>
  ({ weekday: day + 1, start: '07:00', end: '22:00' }));
export const calendarAllDayHours = calendarDefaultHours.map(({ weekday }) => ({ weekday, start: '00:00', end: '24:00' }));
const minimumSession = 15;
const fixedTransition = 30;
const morningStart = 5 * 60;
const afternoonStart = 12 * 60;
const eveningStart = 18 * 60;
const periodStarts = [morningStart, afternoonStart, eveningStart];

export function calendarPeriod(minute: number): CalendarPeriod {
  if (minute < morningStart || minute >= eveningStart) return 'evening';
  return minute < afternoonStart ? 'morning' : 'afternoon';
}

export function calendarPolicy(preferences: CalendarPreferences | null, recentMoves: number[] = []) {
  const focus = preferences?.focusHours;
  const baseline = preferences?.focusHours === undefined ? preferences?.periodOrder ?? [] : [];
  const weights: Record<CalendarPeriod, number> = { morning: 0, afternoon: 0, evening: 0 };
  baseline.forEach((period, index) => { weights[period] = 3 - index; });
  if (preferences?.adaptive && recentMoves.length >= 3) {
    for (const start of recentMoves) weights[calendarPeriod(start)] += 1;
  }
  const periods = new Set<CalendarPeriod>([...baseline, 'morning', 'afternoon', 'evening']);
  const periodOrder = [...periods].filter((period) => weights[period] > 0).sort((a, b) => weights[b] - weights[a]);
  const scoreWindow = (window: FocusWindow, kind: 'preferred' | 'fallback', weight: number, daytimeContinuation?: number) => splitFocusWindow(window)
    .flatMap((range, index) => {
      if (index === 0) return [{ ...range, kind, weight }];
      if (daytimeContinuation === undefined || range.end <= morningStart) return [{ ...range, kind, weight: weight - 15 }];
      return [
        { ...range, end: morningStart, kind, weight: weight - 15 },
        { ...range, start: morningStart, kind: 'continuation' as const, weight: daytimeContinuation },
      ];
    });
  return {
    dailyMinutes: preferences?.dailyMinutes ?? 180,
    sessionMinutes: Math.min(preferences?.sessionMinutes ?? 90, preferences?.dailyMinutes ?? 180),
    breakMinutes: preferences?.breakMinutes ?? 15,
    sleep: preferences?.sleep,
    focusWindows: focus ? [
      ...scoreWindow(focus.preferred, 'preferred', 60, focus.fallback ? 20 : undefined),
      ...(focus.fallback ? scoreWindow(focus.fallback, 'fallback', 40) : []),
    ] : [],
    periodOrder, adapted: baseline.join() !== periodOrder.join(),
  };
}

export type CalendarClock = { date: string; minute: number };
export type CalendarWork = {
  taskId: string;
  assignment?: true;
  deadline: string | null;
  deadlineMinute?: number;
  estimate: string;
  actual?: string;
  planned?: PlannedTaskTime;
  dependencies?: string[];
};

const compareClock = (a: CalendarClock, b: CalendarClock) => a.date.localeCompare(b.date) || a.minute - b.minute;

export function calendarClock(timeZone = 'Asia/Ho_Chi_Minh', now = new Date()): CalendarClock {
  try {
    const [date, time] = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(now).split(' ');
    return { date: date!, minute: clockMinutes(time!) };
  } catch {
    throw new ApplicationError('INVALID_CALENDAR_TIME_ZONE', 'Múi giờ không hợp lệ.');
  }
}

export function calendarTimestamp(date: string, minute: number, timeZone = 'Asia/Ho_Chi_Minh') {
  const wallTime = Date.parse(`${date}T00:00:00Z`) + minute * 60_000;
  let instant = wallTime;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const local = calendarClock(timeZone, new Date(instant));
    const delta = wallTime - Date.parse(`${local.date}T00:00:00Z`) - local.minute * 60_000;
    if (!delta) return new Date(instant).toISOString();
    instant += delta;
  }
  throw new ApplicationError('INVALID_CALENDAR_TIME_ZONE', 'Giờ này không tồn tại trong múi giờ đã chọn.');
}

export function clockMinutes(time: string) {
  const [hour, minute] = time.split(':').map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}

type TimeInterval = Pick<CalendarTime, 'start' | 'end'>;

function splitFocusWindow(window: FocusWindow): TimeInterval[] {
  const start = clockMinutes(window.start);
  const end = clockMinutes(window.end);
  return start < end ? [{ start, end }] : [{ start, end: 1440 }, { start: 0, end }].filter((range) => range.start < range.end);
}

export function calendarPlanningHours(preferences: CalendarPreferences | null): AvailabilityWindow[] {
  if (preferences?.sleep) return calendarAllDayHours;
  const focus = preferences?.focusHours;
  if (!focus) return calendarDefaultHours;
  const timeLabel = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  const ranges = mergedTimes([{ start: 420, end: 1320 }, ...splitFocusWindow(focus.preferred),
    ...(focus.fallback ? splitFocusWindow(focus.fallback) : [])]);
  return calendarDefaultHours.flatMap(({ weekday }) =>
    ranges.map(({ start, end }) => ({ weekday, start: timeLabel(start), end: timeLabel(end) })));
}

export function calendarWeekday(date: string) {
  return (new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7 + 1;
}

function sleepBounds(value: SleepTime) {
  if (typeof value !== 'string' && value.mode === 'range') return [clockMinutes(value.start), clockMinutes(value.end)] as const;
  const minute = clockMinutes(typeof value === 'string' ? value : value.time);
  return [minute, minute] as const;
}

const forwardMinutes = (start: number, end: number) => (end - start + 1440) % 1440;

export function calendarAwakeWindow(hours: SleepHours) {
  const [bedStart, bedEnd] = sleepBounds(hours.bedtime);
  const [wakeStart, wakeEnd] = sleepBounds(hours.wakeTime);
  const length = forwardMinutes(wakeEnd, bedStart);
  const overlap = forwardMinutes(bedStart, bedEnd) + forwardMinutes(wakeStart, wakeEnd) > 1440 - length;
  return { start: wakeEnd, length: overlap ? 0 : length };
}

export function calendarSleepTimes(date: string, sleep?: CalendarSleepSchedule | null): CalendarTime[] {
  if (!sleep) return [];
  const hours = calendarWeekday(date) >= 6 && sleep.weekend ? sleep.weekend : sleep.weekday;
  const awake = calendarAwakeWindow(hours);
  const afterWake = sleep.afterWakeMinutes ?? 0;
  const length = awake.length - afterWake - (sleep.beforeSleepMinutes ?? 0);
  if (length <= 0) return [{ date, start: 0, end: 1440 }];
  const start = (awake.start + afterWake) % 1440;
  const end = start + length;
  if (end > 1440) return [{ date, start: end - 1440, end: start }];
  return [{ date, start: 0, end: start }, { date, start: end, end: 1440 }].filter(({ start, end }) => start < end);
}

export function shiftCalendarDate(date: string, days: number) {
  const value = new Date(date + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function calendarWithBreak({ date, start, end }: CalendarTime, rest: number): CalendarTime[] {
  const ranges = [{ date, start: Math.max(0, start - rest), end: Math.min(1440, end + rest) }];
  if (start < rest) ranges.push({ date: shiftCalendarDate(date, -1), start: 1440 + start - rest, end: 1440 });
  if (end + rest > 1440) ranges.push({ date: shiftCalendarDate(date, 1), start: 0, end: end + rest - 1440 });
  return ranges;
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
const focusPeriods = ['morning', 'afternoon', 'evening'] as const;
const periodBounds = [[morningStart, afternoonStart], [afternoonStart, eveningStart], [eveningStart, 1440]] as const;
type PeriodLoad = Record<CalendarPeriod, number>;
export type CalendarBusySlot = CalendarTime & { rest?: true };

export function calendarRestAfter({ date, end }: CalendarTime, minutes: number): CalendarTime[] {
  if (minutes <= 0) return [];
  const until = end + minutes;
  return [
    { date, start: end, end: Math.min(1440, until) },
    { date: shiftCalendarDate(date, 1), start: 0, end: until - 1440 },
  ].filter((part) => part.start < part.end);
}

type Day = {
  date: string;
  gaps: CalendarTime[];
  budget: number;
  load: number;
  fixedPeriods: PeriodLoad;
  transitions: TimeInterval[];
  periods: PeriodLoad;
  week: PeriodLoad;
};

const emptyLoad = (): PeriodLoad => ({ morning: 0, afternoon: 0, evening: 0 });
const overlapMinutes = (left: TimeInterval, right: TimeInterval) => Math.max(0, Math.min(left.end, right.end) - Math.max(left.start, right.start));

function countPeriod(load: PeriodLoad, { start, end }: TimeInterval) {
  load.evening += Math.max(0, Math.min(end, morningStart) - start);
  focusPeriods.forEach((period, index) => {
    const [from, to] = periodBounds[index]!;
    load[period] += Math.max(0, Math.min(end, to) - Math.max(start, from));
  });
}

function mergedTimes(intervals: TimeInterval[]) {
  const merged: TimeInterval[] = [];
  for (const { start, end } of [...intervals].sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else merged.push({ start, end });
  }
  return merged;
}

export function calendarOccupiedMinutes(intervals: CalendarBusySlot[]) {
  return mergedTimes(intervals.filter((interval) => !interval.rest)).reduce((sum, { start, end }) => sum + end - start, 0);
}

export function suggestionDates(work: CalendarWork[], from: string | undefined, today: string) {
  const start = latest(from ?? today, today);
  const defaultEnd = shiftCalendarDate(start, 27);
  const deadline = work.reduce((end, item) => item.deadline && item.deadline > end ? item.deadline : end, defaultEnd);
  const end = earliest(shiftCalendarDate(start, 89), deadline);
  const dates = [];
  for (let date = start; date <= end; date = shiftCalendarDate(date, 1)) dates.push(date);
  return { dates, defaultEnd };
}

export function planCalendar(work: CalendarWork[], stored: TaskBlockInput[], dates: string[], defaultEnd: string,
  windows: AvailabilityWindow[], busyForDay: (date: string) => CalendarBusySlot[], now: CalendarClock, policy = calendarPolicy(null)) {
  const { dailyMinutes, sessionMinutes, breakMinutes: rest } = policy;
  const anchors = [...new Set([...periodStarts, ...policy.focusWindows.map(({ start }) => roundUp(start))])];
  const bookedByDay = new Map<string, CalendarTime[]>();
  const dayLoad = new Map<string, PeriodLoad>();
  const weekLoad = new Map<string, PeriodLoad>();
  const loadFor = (map: Map<string, PeriodLoad>, key: string) => {
    const load = map.get(key) ?? emptyLoad();
    map.set(key, load);
    return load;
  };
  const weekOf = (date: string) => shiftCalendarDate(date, 1 - calendarWeekday(date));
  const bookedByWork = new Map<string, { past: number; future: number; first?: CalendarClock; finish?: CalendarClock }>();
  const workBusyByDate = new Map<string, CalendarTime[]>();
  for (const block of stored) {
    const length = block.end - block.start;
    const key = workKey(block);
    const time = bookedByWork.get(key) ?? { past: 0, future: 0 };
    if (block.date < now.date || (block.date === now.date && block.end <= now.minute)) time.past += length;
    else {
      time.future += length;
      const start = { date: block.date, minute: block.start };
      const finish = { date: block.date, minute: block.end };
      if (!time.first || compareClock(start, time.first) < 0) time.first = start;
      if (!time.finish || compareClock(finish, time.finish) > 0) time.finish = finish;
    }
    bookedByWork.set(key, time);
    const booked = bookedByDay.get(block.date) ?? [];
    booked.push(block);
    bookedByDay.set(block.date, booked);
    countPeriod(loadFor(dayLoad, block.date), block);
    countPeriod(loadFor(weekLoad, weekOf(block.date)), block);
    for (const range of calendarWithBreak(block, rest)) {
      const busy = workBusyByDate.get(range.date) ?? [];
      busy.push(range);
      workBusyByDate.set(range.date, busy);
    }
  }

  const fixedLoads = new Map<string, { minutes: number; periods: PeriodLoad }>();
  const fixedBusy = new Map<string, CalendarTime[]>();
  const transitions = new Map<string, CalendarTime[]>();
  for (const date of dates) {
    const occupied = busyForDay(date);
    const fixed = mergedTimes(occupied.filter((interval) => !interval.rest));
    const fixedPeriods = emptyLoad();
    const unavailable = fixedBusy.get(date) ?? [];
    unavailable.push(...occupied.filter((interval) => interval.rest));
    fixedBusy.set(date, unavailable);
    for (const slot of fixed) {
      const duration = slot.end - slot.start;
      countPeriod(fixedPeriods, slot);
      const recovery = duration >= 180 ? Math.max(fixedTransition, rest) : 0;
      const fixedSlot = { date, ...slot };
      for (const part of [fixedSlot, ...calendarRestAfter(fixedSlot, recovery)]) {
        const busy = fixedBusy.get(part.date) ?? [];
        busy.push(part);
        fixedBusy.set(part.date, busy);
      }
      if (!recovery) {
        for (const part of calendarWithBreak({ date, ...slot }, fixedTransition)) {
          const busy = transitions.get(part.date) ?? [];
          busy.push(part);
          transitions.set(part.date, busy);
        }
      }
    }
    fixedLoads.set(date, { minutes: calendarOccupiedMinutes([...occupied, ...(bookedByDay.get(date) ?? [])]), periods: fixedPeriods });
  }
  const days: Day[] = dates.map((date) => {
    const blocked = [...(fixedBusy.get(date) ?? []), ...(workBusyByDate.get(date) ?? []), ...calendarSleepTimes(date, policy.sleep)]
      .sort((a, b) => a.start - b.start);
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
    const fixed = fixedLoads.get(date)!;
    return { date, gaps, budget: Math.max(0, dailyMinutes - fixed.minutes), load: fixed.minutes,
      fixedPeriods: fixed.periods, transitions: mergedTimes(transitions.get(date) ?? []),
      periods: loadFor(dayLoad, date), week: loadFor(weekLoad, weekOf(date)) };
  });
  const byDate = new Map(days.map((day) => [day.date, day]));
  const hasUpcomingDeadline = (item: CalendarWork) => Boolean(item.deadline &&
    (item.deadline > now.date || (item.deadline === now.date && (item.deadlineMinute ?? 1440) > now.minute)));
  const byPriority = [...work].sort((a, b) => Number(hasUpcomingDeadline(b)) - Number(hasUpcomingDeadline(a)) ||
    (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999') ||
    (a.deadlineMinute ?? 1440) - (b.deadlineMinute ?? 1440) || a.taskId.localeCompare(b.taskId));
  const workById = new Map(work.filter((item) => !item.assignment).map((item) => [item.taskId, item]));
  const prerequisites = new Set(work.flatMap((item) => item.dependencies ?? []));
  const ordered: CalendarWork[] = [];
  const visited = new Set<string>();
  const visit = (item: CalendarWork) => {
    const key = workKey(item);
    if (visited.has(key)) return;
    visited.add(key);
    for (const id of item.dependencies ?? []) {
      const dependency = workById.get(id);
      if (dependency) visit(dependency);
    }
    ordered.push(item);
  };
  byPriority.forEach(visit);

  const blocks: TaskBlockInput[] = [];
  const plannedFinishes = new Map<string, CalendarClock>();
  const blockedByDependencies: { taskId: string; dependencyIds: string[] }[] = [];
  let remainingMinutes = 0;
  const urgentThrough = shiftCalendarDate(now.date, 1);
  for (const item of ordered) {
    const booked = bookedByWork.get(workKey(item)) ?? { past: 0, future: 0 };
    const estimate = durationMinutes(item.estimate);
    let remaining = estimate ? Math.max(0, estimate - Math.max(booked.past, durationMinutes(item.actual ?? '')) - booked.future)
      : booked.past || booked.future ? 0 : 60;
    const deadline = hasUpcomingDeadline(item) ? item.deadline : null;
    const deadlineEnd = deadline ? { date: deadline, minute: item.deadlineMinute ?? 1440 } : undefined;
    let after: CalendarClock | undefined;
    const dependencyIds = (item.dependencies ?? []).filter((id) => {
      const finish = plannedFinishes.get(id);
      if (!finish || (booked.first && compareClock(booked.first, finish) < 0) ||
          (deadlineEnd && compareClock(deadlineEnd, finish) <= 0)) return true;
      if (!after || compareClock(finish, after) > 0) after = finish;
      return false;
    });
    if (dependencyIds.length) {
      blockedByDependencies.push({ taskId: item.taskId, dependencyIds });
      if (estimate) remainingMinutes += remaining;
      continue;
    }
    let finish = booked.finish;
    const bounds = item.planned?.period ? periods[item.planned.period] : undefined;
    const lower = item.planned?.start ?? bounds?.[0] ?? 0;
    const upper = item.planned?.end ?? bounds?.[1] ?? 1440;
    const pinnedDay = (item.planned?.period || item.planned?.start !== undefined || item.planned?.end !== undefined) &&
      item.planned?.date && item.planned.date >= now.date ? item.planned.date : undefined;
    const limit = deadline ?? defaultEnd;
    const isPrerequisite = !item.assignment && prerequisites.has(item.taskId);
    const urgent = Boolean(estimate && deadline && deadline <= urgentThrough);
    const endFor = (date: string) => date === deadline ? Math.min(upper, item.deadlineMinute ?? 1440) : upper;
    const startFor = (date: string) => date === after?.date ? Math.max(lower, after.minute) : lower;
    const gapLength = (gap: CalendarTime) => Math.min(gap.end, endFor(gap.date)) - roundUp(Math.max(startFor(gap.date), gap.start));
    const gapRoom = (gap: CalendarTime) => {
      const length = gapLength(gap);
      if (length < minimumSession) return 0;
      if (length <= sessionMinutes) return length;
      const stride = roundUp(sessionMinutes + rest);
      const count = Math.floor((length - sessionMinutes) / stride) + 1;
      const tail = length - count * stride;
      return count * sessionMinutes + (tail >= minimumSession ? tail : 0);
    };
    const gapCapacity = (day: Day) => day.gaps.reduce((sum, gap) => sum + gapRoom(gap), 0);
    const schedule = () => {
      const room = (day: Day) => Math.min(Math.max(0, day.budget), gapCapacity(day));
      const usable = days.map((day, index) => ({ day, cost: day.load + index * 30 }))
        .filter(({ day }) => day.date <= limit && (!after || day.date >= after.date) &&
          (!pinnedDay || day.date === pinnedDay) && room(day) >= minimumSession)
        .sort((a, b) => isPrerequisite ? a.day.date.localeCompare(b.day.date) : a.cost - b.cost).map(({ day }) => day);
      const longestSession = (day: Day) => Math.min(room(day), Math.max(0, ...day.gaps.map(gapLength)));
      for (const [index, day] of usable.entries()) {
        if (!remaining || blocks.length >= 100) break;
        const availableToday = room(day);
        if (availableToday < minimumSession) continue;
        const later = usable.slice(index + 1);
        const laterCapacity = later.reduce((sum, day) => sum + room(day), 0);
        const neededMinutes = Math.max(remaining, minimumSession);
        const focus = Math.min(neededMinutes, sessionMinutes);
        if (!isPrerequisite && longestSession(day) < focus && laterCapacity >= neededMinutes && later.some((day) => longestSession(day) >= focus)) continue;
        const preferredToday = isPrerequisite || neededMinutes - focus < minimumSession ? neededMinutes : focus;
        let target = Math.min(availableToday, neededMinutes, Math.max(preferredToday, neededMinutes - laterCapacity));
        if (target >= 2 * minimumSession && remaining > target && remaining - target < minimumSession && laterCapacity >= minimumSession) {
          target = remaining - minimumSession;
        }
        const dayAnchors = [...new Set([...anchors, ...day.transitions.map(({ end }) => roundUp(end))])];
        while (target >= minimumSession && blocks.length < 100) {
          const capacity = gapCapacity(day);
          const needed = urgent ? Math.min(capacity, remaining) : target;
          const choices = day.gaps.flatMap((gap, index) => {
            const first = roundUp(Math.max(startFor(day.date), gap.start));
            const starts = [first, ...dayAnchors.filter((start) => start > first)];
            return starts.flatMap((start) => {
              let length = Math.min(target, sessionMinutes, Math.min(endFor(day.date), gap.end) - start);
              if (target >= 2 * minimumSession && target > length && target - length < minimumSession) {
                length = target - minimumSession;
              }
              if (length < minimumSession) return [];
              const end = start + length;
              const resize = [{ ...gap, end: start - rest }, { ...gap, start: end + rest }]
                .filter((piece) => piece.end - piece.start >= minimumSession);
              const lost = gapRoom(gap) - length - resize.reduce((sum, piece) => sum + gapRoom(piece), 0);
              const period = calendarPeriod(start + Math.floor(length / 2));
              const rank = policy.periodOrder.indexOf(period);
              let focusScore = 0;
              let withinPreferred = false;
              let withinFallback = false;
              for (const window of policy.focusWindows) {
                const overlap = overlapMinutes({ start, end }, window);
                focusScore = Math.max(focusScore, window.weight * overlap / length);
                withinPreferred ||= overlap === length && window.kind === 'preferred';
                withinFallback ||= overlap === length && window.kind === 'fallback';
              }
              const preference = focusScore + (rank === -1 ? 0 : (focusPeriods.length - rank) * (policy.focusWindows.length ? 3 : 15));
              const bookedToday = day.periods[period];
              const weeklyPenalty = bookedToday > 0 ? day.week[period] / 3 : 0;
              const score = preference - day.fixedPeriods[period] * 0.6 - bookedToday - weeklyPenalty;
              const transitionMinutes = day.transitions.reduce((sum, interval) => sum + overlapMinutes({ start, end }, interval), 0);
              return [{ index, start, end, length, resize, score, lost, transitionMinutes, withinFallback,
                unpreferredMorning: period === 'morning' && !withinPreferred && !withinFallback }];
            });
          });
          const compareFit = (a: (typeof choices)[number], b: (typeof choices)[number]) => Math.max(0, needed - capacity + a.lost) -
            Math.max(0, needed - capacity + b.lost) || b.length - a.length || a.transitionMinutes - b.transitionMinutes;
          const [best] = choices.sort((a, b) => compareFit(a, b) || (isPrerequisite ? a.end - b.end : 0) || b.score - a.score ||
            (policy.periodOrder.length || policy.focusWindows.length ? Number(a.start < morningStart) - Number(b.start < morningStart) : 0) ||
            a.start - b.start);
          const choice = !isPrerequisite && best?.unpreferredMorning
            ? choices.find((candidate) => candidate.withinFallback && compareFit(candidate, best) === 0) ?? best : best;
          if (!choice) break;
          const { index: gapIndex, start, end, length, resize } = choice;
          const block = { date: day.date, start, end, taskId: item.taskId, ...(item.assignment ? { assignment: true as const } : {}) };
          blocks.push(block);
          const blockEnd = { date: day.date, minute: end };
          if (!finish || compareClock(blockEnd, finish) > 0) finish = blockEnd;
          day.gaps.splice(gapIndex, 1, ...resize);
          for (const range of calendarWithBreak(block, rest).slice(1)) {
            const adjacent = byDate.get(range.date);
            if (adjacent) adjacent.gaps = adjacent.gaps.map((gap) => range.start === 0
              ? { ...gap, start: Math.max(gap.start, range.end) } : { ...gap, end: Math.min(gap.end, range.start) })
              .filter((gap) => gap.end - gap.start >= minimumSession);
          }
          day.budget -= length;
          day.load += length;
          countPeriod(day.periods, block);
          countPeriod(day.week, block);
          remaining = Math.max(0, remaining - length);
          target -= length;
        }
      }
    };
    if (remaining) schedule();
    if (!item.assignment && !remaining && finish) plannedFinishes.set(item.taskId, finish);
    if (estimate) remainingMinutes += remaining;
  }
  return { blocks, remainingMinutes, blockedByDependencies };
}
