import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CalendarPreferences } from '../src/application/models.js';
import { calendarAllDayHours, calendarDefaultHours, calendarPlanningHours, calendarPolicy, calendarRestAfter, calendarSleepTimes, planCalendar, suggestionDates } from '../src/application/services/calendar-planner.js';

const today = '2030-01-07';
const tomorrow = '2030-01-08';
const later = '2030-01-09';
const now = { date: today, minute: 0 };
const preferences: CalendarPreferences = { periodOrder: ['morning'], dailyMinutes: 90, sessionMinutes: 45, adaptive: true };

test('schedules a dependency chain in order even when the final task is due first', () => {
  const work = [
    { taskId: 'review', dependencies: ['implement'], deadline: today, estimate: '30m' },
    { taskId: 'implement', dependencies: ['design'], deadline: tomorrow, estimate: '60m' },
    { taskId: 'design', deadline: later, estimate: '90m' },
  ];
  const { blocks, blockedByDependencies } = planCalendar(work, [], [today, tomorrow, later], later,
    calendarDefaultHours, () => [], now);
  assert.deepEqual(blocks.map((block) => block.taskId), ['design', 'implement', 'review']);
  assert.ok(blocks.every((block) => block.date === today));
  assert.ok(blocks[1]!.start >= blocks[0]!.end + 15);
  assert.ok(blocks[2]!.start >= blocks[1]!.end + 15);
  assert.deepEqual(blockedByDependencies, []);
});

test('places a dependent after the last existing session of all prerequisites', () => {
  const work = [
    { taskId: 'send', dependencies: ['build', 'review'], deadline: tomorrow, estimate: '30m' },
    { taskId: 'build', deadline: today, estimate: '30m' },
    { taskId: 'review', deadline: tomorrow, estimate: '30m' },
  ];
  const stored = [
    { taskId: 'review', date: tomorrow, start: 630, end: 660 },
    { taskId: 'build', date: today, start: 420, end: 450 },
  ];
  const { blocks } = planCalendar(work, stored, [today, tomorrow], tomorrow, calendarDefaultHours, () => [], now);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0]?.date, tomorrow);
  assert.ok(blocks[0]!.start >= 675);
});

test('reports a dependent when a prerequisite cannot be fully scheduled', () => {
  const work = [
    { taskId: 'send', dependencies: ['draft'], deadline: today, estimate: '30m' },
    { taskId: 'draft', deadline: today, estimate: '120m' },
  ];
  const windows = [{ weekday: 1, start: '08:00', end: '09:00' }];
  const result = planCalendar(work, [], [today], today, windows, () => [], now);
  assert.ok(result.blocks.some((block) => block.taskId === 'draft'));
  assert.ok(result.blocks.every((block) => block.taskId !== 'send'));
  assert.deepEqual(result.blockedByDependencies, [{ taskId: 'send', dependencyIds: ['draft'] }]);
});

test('waits for confirmation when an open prerequisite has only past sessions', () => {
  const work = [
    { taskId: 'submit', dependencies: ['draft'], deadline: tomorrow, estimate: '30m' },
    { taskId: 'draft', deadline: today, estimate: '30m' },
  ];
  const stored = [{ taskId: 'draft', date: today, start: 420, end: 450 }];
  const result = planCalendar(work, stored, [today, tomorrow], tomorrow, calendarDefaultHours, () => [], { date: today, minute: 480 });
  assert.deepEqual(result.blocks, []);
  assert.deepEqual(result.blockedByDependencies, [{ taskId: 'submit', dependencyIds: ['draft'] }]);
});

test('survey weights favor the selected period and default planning starts at the first available time', () => {
  const work = [{ taskId: 'project-task', deadline: today, estimate: '45' }];
  const suggest = (profile: CalendarPreferences | null) =>
    planCalendar(work, [], [today], today, calendarDefaultHours, () => [], now, calendarPolicy(profile));
  assert.equal(suggest(null).blocks[0]?.start, 420);
  assert.equal(suggest({ ...preferences, periodOrder: ['evening', 'afternoon', 'morning'] }).blocks[0]?.start, 1080);
});

test('moves can override survey weights once there is enough evidence, and disabling adaptation restores baseline', () => {
  assert.equal(calendarPolicy(preferences, [1080, 1110]).periodOrder[0], 'morning');
  assert.equal(calendarPolicy(preferences, [1080, 1110, 1140]).periodOrder[0], 'morning');
  const moves = [1080, 1110, 1140, 1170];
  const learned = calendarPolicy(preferences, moves);
  assert.equal(learned.periodOrder[0], 'evening');
  assert.equal(learned.adapted, true);
  const work = [{ taskId: 'assignment', assignment: true as const, deadline: today, estimate: '45' }];
  assert.equal(planCalendar(work, [], [today], today, calendarDefaultHours, () => [], now, learned).blocks[0]?.start, 1080);
  assert.equal(calendarPolicy({ ...preferences, adaptive: false }, moves).periodOrder[0], 'morning');
});

test('daily totals count fixed events and saved sessions only once when they overlap', () => {
  const stored = [{ taskId: 'existing', date: today, start: 420, end: 450 }];
  const work = [{ taskId: 'project-task', deadline: later, estimate: '180' }];
  const { blocks, remainingMinutes } = planCalendar(work, stored, [today, tomorrow], tomorrow, calendarDefaultHours,
    (date) => date === today ? [{ date, start: 405, end: 465 }] : [], now, calendarPolicy(preferences));
  assert.ok(blocks.every((block) => block.end - block.start <= 45));
  assert.equal(blocks.filter((block) => block.date === today).reduce((sum, block) => sum + block.end - block.start, 0), 30);
  assert.equal(blocks.filter((block) => block.date === tomorrow).reduce((sum, block) => sum + block.end - block.start, 0), 90);
  assert.equal(remainingMinutes, 60);
});

test('available time and the assignment deadline take precedence over the favored period', () => {
  const work = [{ taskId: 'assignment', assignment: true as const, deadline: today, deadlineMinute: 600, estimate: '60' }];
  const policy = calendarPolicy({ ...preferences, dailyMinutes: 180, periodOrder: ['evening', 'afternoon', 'morning'] });
  const result = planCalendar(work, [], [today, tomorrow], tomorrow, calendarDefaultHours,
    (date) => [{ date, start: 420, end: 555 }], now, policy);
  assert.deepEqual(result.blocks, [{ date: today, start: 555, end: 600, taskId: 'assignment', assignment: true }]);
  assert.equal(result.remainingMinutes, 15);
});

test('uses the second-ranked period when the first is unavailable', () => {
  const work = [{ taskId: 'task', deadline: today, estimate: '30' }];
  const policy = calendarPolicy({ ...preferences, dailyMinutes: 390, periodOrder: ['evening', 'afternoon', 'morning'] });
  const result = planCalendar(work, [], [today], today, calendarDefaultHours,
    (date) => [{ date, start: 1080, end: 1440 }], now, policy);
  assert.equal(result.blocks[0]?.start, 720);
});

test('accepts custom minute counts and fills a 95-minute budget with sessions of up to 25 minutes', () => {
  const work = [{ taskId: 'task', deadline: later, estimate: '95' }];
  const policy = calendarPolicy({ ...preferences, dailyMinutes: 95, sessionMinutes: 25 });
  const result = planCalendar(work, [], [today], today, calendarDefaultHours, () => [], now, policy);
  assert.equal(result.remainingMinutes, 0);
  assert.deepEqual(result.blocks.map(({ start, end }) => end - start), [25, 25, 25, 20]);
});

test('an urgent assignment cannot exceed the daily total before its deadline', () => {
  const work = [{ taskId: 'assignment', assignment: true as const, deadline: tomorrow, deadlineMinute: 540, estimate: '240' }];
  const policy = calendarPolicy({ ...preferences, periodOrder: ['evening', 'afternoon', 'morning'], dailyMinutes: 180, sessionMinutes: 45 });
  const result = planCalendar(work, [], [today, tomorrow], tomorrow, calendarDefaultHours,
    (date) => [{ date, start: 600, end: 720 }], now, policy);
  assert.equal(result.remainingMinutes, 120);
  for (const date of [today, tomorrow]) {
    assert.equal(result.blocks.filter((block) => block.date === date).reduce((sum, block) => sum + block.end - block.start, 0), 60);
  }
  assert.ok(result.blocks.every(({ date, end, start }) => (date === today || end <= 540) &&
    (end <= 600 || start >= 720) && end - start <= 45));
  const chronological = result.blocks.toSorted((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
  for (const [index, block] of chronological.entries()) {
    const previous = chronological[index - 1];
    if (previous?.date === block.date) assert.ok(block.start - previous.end >= 15);
  }
});

test('urgent work uses both days within the usual budget if there is enough time', () => {
  const work = [{ taskId: 'task', deadline: tomorrow, estimate: '120' }];
  const policy = calendarPolicy({ ...preferences, dailyMinutes: 60 });
  const result = planCalendar(work, [], [today, tomorrow], tomorrow, calendarDefaultHours, () => [], now, policy);
  assert.equal(result.remainingMinutes, 0);
  for (const date of [today, tomorrow]) {
    assert.equal(result.blocks.filter((block) => block.date === date).reduce((sum, block) => sum + block.end - block.start, 0), 60);
  }
});

test('uses the next four weeks for work without a deadline and lets a one-day-per-week plan cross weeks', () => {
  const work = [{ taskId: 'task', deadline: null, estimate: '120' }];
  const { dates, defaultEnd } = suggestionDates(work, undefined, today);
  assert.equal(dates[0], today);
  assert.equal(dates.length, 28);
  const policy = calendarPolicy({ ...preferences, dailyMinutes: 60, sessionMinutes: 60 });
  const result = planCalendar(work, [], dates, defaultEnd, [{ weekday: 1, start: '07:00', end: '12:00' }], () => [], now, policy);
  assert.equal(result.remainingMinutes, 0);
  assert.deepEqual(result.blocks.map((block) => block.date), [today, '2030-01-14']);
});

test('a short task with a distant deadline is planned as one session, ahead of its deadline', () => {
  const work = [{ taskId: 'task', deadline: '2030-02-16', estimate: '45' }];
  const { dates, defaultEnd } = suggestionDates(work, undefined, today);
  const result = planCalendar(work, [], dates, defaultEnd, calendarDefaultHours, (date) => date === today
    ? [{ date, start: 435, end: 1440 }] : [], now, calendarPolicy(preferences));
  assert.deepEqual(result.blocks, [{ taskId: 'task', date: tomorrow, start: 420, end: 465 }]);
});

test('reserves a scarce window for an upcoming deadline before overdue work', () => {
  const work = [
    { taskId: 'overdue', deadline: '2030-01-06', estimate: '30' },
    { taskId: 'due', deadline: today, estimate: '30' },
  ];
  const result = planCalendar(work, [], [today], today, [{ weekday: 1, start: '07:00', end: '07:30' }], () => [], now);
  assert.deepEqual(result.blocks, [{ taskId: 'due', date: today, start: 420, end: 450 }]);
  assert.equal(result.remainingMinutes, 30);
});

test('respects overnight sleep and different weekend wake times', () => {
  const saturday = '2030-01-12';
  const policy = calendarPolicy({ ...preferences, sleep: {
    weekday: { bedtime: '23:00', wakeTime: '06:00' },
    weekend: { bedtime: '23:30', wakeTime: '10:00' },
  } });
  const work = [{ taskId: 'task', deadline: saturday, estimate: '45' }];
  const weekday = planCalendar(work, [], [today], saturday, calendarAllDayHours, () => [], now, policy);
  const weekend = planCalendar(work, [], [saturday], saturday, calendarAllDayHours, () => [], now, policy);
  assert.equal(weekday.blocks[0]?.start, 360);
  assert.equal(weekend.blocks[0]?.start, 600);
});

test('an urgent deadline cannot use daytime sleep', () => {
  const policy = calendarPolicy({ ...preferences, sleep: { weekday: { bedtime: '08:00', wakeTime: '15:00' } } });
  const work = [{ taskId: 'urgent', deadline: today, deadlineMinute: 840, estimate: '60' }];
  const nights = [{ weekday: 1, start: '08:00', end: '14:00' }];
  const result = planCalendar(work, [], [today], today, nights, () => [], now, policy);
  assert.deepEqual(result.blocks, []);
  assert.equal(result.remainingMinutes, 60);
});

test('the selected break applies across midnight for suggested and saved sessions', () => {
  const policy = calendarPolicy({ ...preferences, dailyMinutes: 60, sessionMinutes: 60, breakMinutes: 30 });
  const windows = [{ weekday: 1, start: '23:00', end: '24:00' }, { weekday: 2, start: '00:00', end: '02:00' }];
  const firstWork = { taskId: 'night', deadline: today, estimate: '60' };
  const secondWork = { taskId: 'morning', deadline: tomorrow, estimate: '45' };
  const result = planCalendar([firstWork, secondWork], [], [today, tomorrow], tomorrow, windows, () => [], now, policy);
  assert.equal(result.blocks[0]?.end, 1440);
  assert.equal(result.blocks[1]?.start, 30);
  const saved = planCalendar([secondWork], [result.blocks[0]!], [tomorrow], tomorrow, windows, () => [], now, policy);
  assert.equal(saved.blocks[0]?.start, 30);
});

test('a two-hour rest follows the fixed shift across midnight and does not spend the next day budget', () => {
  const shift = { date: today, start: 1320, end: 1380 };
  const rest = calendarRestAfter(shift, 120).map((slot) => ({ ...slot, rest: true as const }));
  assert.deepEqual(rest.map(({ date, start, end }) => [date, start, end]), [[today, 1380, 1440], [tomorrow, 0, 60]]);
  const work = [{ taskId: 'before', deadline: today, estimate: '60' }, { taskId: 'after', deadline: tomorrow, estimate: '60' }];
  const hours = [{ weekday: 1, start: '20:00', end: '24:00' }, { weekday: 2, start: '00:00', end: '03:00' }];
  const result = planCalendar(work, [], [today, tomorrow], tomorrow, hours, (date) =>
    [shift, ...rest].filter((slot) => slot.date === date), now,
  calendarPolicy({ ...preferences, dailyMinutes: 120, sessionMinutes: 60 }));
  const [before, after] = result.blocks;
  assert.equal(before?.taskId, 'before');
  assert.ok(before!.end <= shift.start);
  assert.deepEqual(after, { taskId: 'after', date: tomorrow, start: 60, end: 120 });
  assert.equal(result.remainingMinutes, 0);
});

test('a session can use a short gap and never exceeds the daily limit even with older preferences', () => {
  const policy = calendarPolicy({ ...preferences, dailyMinutes: 30, sessionMinutes: 60 });
  const work = [{ taskId: 'short', deadline: today, estimate: '25' }];
  const result = planCalendar(work, [], [today], today, [{ weekday: 1, start: '08:00', end: '08:25' }], () => [], now, policy);
  assert.equal(policy.sessionMinutes, 30);
  assert.equal(result.remainingMinutes, 0);
  assert.equal(result.blocks[0]!.end - result.blocks[0]!.start, 25);
});

test('sleep ranges protect the latest wake and earliest bedtime with optional buffers', () => {
  const sleep = {
    weekday: { wakeTime: { mode: 'range' as const, start: '08:00', end: '10:00' },
      bedtime: { mode: 'range' as const, start: '23:00', end: '01:00' } },
    weekend: { wakeTime: { mode: 'irregular' as const, time: '11:00' }, bedtime: { mode: 'fixed' as const, time: '02:00' } },
    afterWakeMinutes: 30, beforeSleepMinutes: 30,
  };
  assert.deepEqual(calendarSleepTimes(today, sleep), [{ date: today, start: 0, end: 630 }, { date: today, start: 1350, end: 1440 }]);
  assert.deepEqual(calendarSleepTimes('2030-01-12', sleep), [{ date: '2030-01-12', start: 90, end: 690 }]);
});

test('moves flexible work off a heavy day while keeping it before its deadline', () => {
  const work = [{ taskId: 'assignment', assignment: true as const, deadline: tomorrow, estimate: '45' }];
  const result = planCalendar(work, [], [today, tomorrow], tomorrow, calendarDefaultHours,
    (date) => date === today ? [{ date, start: 420, end: 720 }] : [], now, calendarPolicy(preferences));
  assert.equal(result.blocks[0]?.date, tomorrow);
  assert.equal(result.remainingMinutes, 0);
});

test('keeps a gap after a long fixed block even when the deadline is urgent', () => {
  const work = [{ taskId: 'urgent', deadline: today, deadlineMinute: 810, estimate: '60' }];
  const result = planCalendar(work, [], [today], today, calendarDefaultHours,
    (date) => [{ date, start: 420, end: 720 }], now, calendarPolicy({ ...preferences, dailyMinutes: 360, sessionMinutes: 90 }));
  assert.deepEqual(result.blocks, [{ date: today, start: 750, end: 810, taskId: 'urgent' }]);
});

test('spreads a mixed workload across days and uses other periods despite an evening preference', () => {
  const work = ['one', 'two', 'three', 'four', 'five'].map((taskId) => ({ taskId, deadline: later, estimate: '45' }));
  const policy = calendarPolicy({ ...preferences, dailyMinutes: 180, periodOrder: ['evening', 'afternoon', 'morning'] });
  const result = planCalendar(work, [], [today, tomorrow, later], later, calendarDefaultHours, () => [], now, policy);
  assert.equal(result.remainingMinutes, 0);
  assert.equal(result.blocks.length, 5);
  assert.equal(new Set(result.blocks.map((block) => block.date)).size, 3);
  assert.ok(result.blocks.some(({ start }) => start >= 1080));
  assert.ok(result.blocks.some(({ start }) => start < 1080));
});

test('an early-morning preference starts after waking for a user who sleeps after midnight', () => {
  const work = [{ taskId: 'task', deadline: today, estimate: '45' }];
  const policy = calendarPolicy({ ...preferences, periodOrder: ['morning', 'afternoon', 'evening'],
    sleep: { weekday: { bedtime: '02:00', wakeTime: '10:00' } } });
  const result = planCalendar(work, [], [today], today, calendarAllDayHours, () => [], now, policy);
  assert.equal(result.blocks[0]?.start, 600);
});

test('starts inside the chosen focus hours and uses the fallback when those hours are busy', () => {
  const profile: CalendarPreferences = { ...preferences, dailyMinutes: 225, adaptive: false,
    focusHours: { preferred: { start: '19:15', end: '21:00' }, fallback: { start: '14:45', end: '16:00' } } };
  const work = [{ taskId: 'task', deadline: today, estimate: '45' }];
  const free = planCalendar(work, [], [today], today, calendarPlanningHours(profile), () => [], now, calendarPolicy(profile));
  const busy = planCalendar(work, [], [today], today, calendarPlanningHours(profile),
    (date) => [{ date, start: 1140, end: 1320 }], now, calendarPolicy(profile));
  assert.equal(free.blocks[0]?.start, 1155);
  assert.equal(busy.blocks[0]?.start, 885);
});

test('a focus window over midnight adds both sides to default availability while sleep remains protected', () => {
  const night: CalendarPreferences = { ...preferences, focusHours: { preferred: { start: '23:00', end: '02:00' } } };
  const work = [{ taskId: 'task', deadline: today, deadlineMinute: 90, estimate: '45' }];
  assert.deepEqual(calendarPlanningHours(night).filter((window) => window.weekday === 1), [
    { weekday: 1, start: '00:00', end: '02:00' }, { weekday: 1, start: '07:00', end: '22:00' },
    { weekday: 1, start: '23:00', end: '24:00' },
  ]);
  const free = planCalendar(work, [], [today], today, calendarPlanningHours(night), () => [], now, calendarPolicy(night));
  const sleeping = { ...night, sleep: { weekday: { bedtime: '23:30', wakeTime: '07:00' } } };
  const protectedHours = planCalendar(work, [], [today], today, calendarPlanningHours(sleeping), () => [], now, calendarPolicy(sleeping));
  assert.equal(free.blocks[0]?.start, 0);
  assert.equal(protectedHours.blocks.length, 0);
});

test('uses a quiet Sunday afternoon instead of sitting a session right after an early appointment', () => {
  const sunday = '2030-01-13';
  const profile: CalendarPreferences = { ...preferences, dailyMinutes: 210, sessionMinutes: 90, adaptive: false,
    focusHours: { preferred: { start: '08:00', end: '10:00' } } };
  const work = [{ taskId: 'assignment', assignment: true as const, deadline: sunday, estimate: '90' }];
  const result = planCalendar(work, [], [sunday], sunday, calendarPlanningHours(profile),
    (date) => [{ date, start: 360, end: 480 }], { date: sunday, minute: 0 }, calendarPolicy(profile));
  assert.deepEqual(result.blocks, [{ date: sunday, start: 720, end: 810, taskId: 'assignment', assignment: true }]);
});

test('keeps a half-hour after a short fixed appointment when a full session still fits before the deadline', () => {
  const work = [{ taskId: 'task', deadline: today, deadlineMinute: 600, estimate: '90' }];
  const result = planCalendar(work, [], [today], today, calendarDefaultHours,
    (date) => [{ date, start: 360, end: 480 }], now, calendarPolicy({ ...preferences, dailyMinutes: 210, sessionMinutes: 90 }));
  assert.deepEqual(result.blocks, [{ date: today, start: 510, end: 600, taskId: 'task' }]);
});

test('allows the only feasible session near a short appointment when preserving the gap would miss the deadline', () => {
  const work = [{ taskId: 'task', deadline: today, deadlineMinute: 570, estimate: '90' }];
  const result = planCalendar(work, [], [today], today, calendarDefaultHours,
    (date) => [{ date, start: 360, end: 480 }], now, calendarPolicy({ ...preferences, dailyMinutes: 210, sessionMinutes: 90 }));
  assert.deepEqual(result.blocks, [{ date: today, start: 480, end: 570, taskId: 'task' }]);
  assert.equal(result.remainingMinutes, 0);
});

test('uses a free evening in the preferred hours even when earlier evenings that week are occupied', () => {
  const profile: CalendarPreferences = { ...preferences, adaptive: false, sessionMinutes: 90,
    focusHours: { preferred: { start: '20:00', end: '22:00' } } };
  const stored = [today, tomorrow].map((date) => ({ date, start: 1200, end: 1290, taskId: 'existing' }));
  const work = [{ taskId: 'task', deadline: later, estimate: '90' }];
  const result = planCalendar(work, stored, [later], later, calendarDefaultHours, () => [], now, calendarPolicy(profile));
  assert.deepEqual(result.blocks, [{ date: later, start: 1200, end: 1290, taskId: 'task' }]);
});

test('balances extra sessions into other periods after using the preferred evening that day', () => {
  const profile: CalendarPreferences = { ...preferences, adaptive: false, dailyMinutes: 180, sessionMinutes: 90,
    focusHours: { preferred: { start: '18:00', end: '22:00' }, fallback: { start: '14:00', end: '17:00' } } };
  const stored = [today, tomorrow].map((date) => ({ date, start: 1200, end: 1290, taskId: 'existing' }));
  const work = ['first', 'second'].map((taskId) => ({ taskId, deadline: later, estimate: '90' }));
  const result = planCalendar(work, stored, [later], later, calendarDefaultHours, () => [], now, calendarPolicy(profile));
  assert.deepEqual(result.blocks.map(({ start }) => start), [1080, 840]);
});

test('starts in the evening ahead of the morning continuation of the same overnight focus window', () => {
  const profile: CalendarPreferences = { ...preferences, adaptive: false, dailyMinutes: 300, sessionMinutes: 90, breakMinutes: 30,
    sleep: { weekday: { bedtime: '00:00', wakeTime: { mode: 'range', start: '05:00', end: '06:00' } },
      beforeSleepMinutes: 30, afterWakeMinutes: 30 },
    focusHours: { preferred: { start: '20:00', end: '12:00' }, fallback: { start: '14:00', end: '17:00' } } };
  const policy = calendarPolicy(profile);
  const work = [{ taskId: 'task', deadline: today, estimate: '90' }];
  const free = planCalendar(work, [], [today], today, calendarPlanningHours(profile), () => [], now, policy);
  const constrained = planCalendar([{ ...work[0]!, deadlineMinute: 720 }], [], [today], today,
    calendarPlanningHours(profile), () => [], now, policy);
  assert.equal(free.blocks[0]?.start, 1200);
  assert.equal(constrained.blocks[0]?.start, 390);
});

test('tries the explicit afternoon fallback before the daytime tail of a preferred overnight window', () => {
  const profile: CalendarPreferences = { ...preferences, adaptive: false, dailyMinutes: 330, sessionMinutes: 90,
    sleep: { weekday: { bedtime: '00:00', wakeTime: '06:00' }, afterWakeMinutes: 30, beforeSleepMinutes: 30 },
    focusHours: { preferred: { start: '20:00', end: '12:00' }, fallback: { start: '14:00', end: '17:00' } } };
  const work = [{ taskId: 'assignment', deadline: today, estimate: '90' }];
  const plan = planCalendar(work, [], [today], today, calendarPlanningHours(profile),
    (date) => [{ date, start: 1170, end: 1410 }], now, calendarPolicy(profile));
  assert.equal(plan.blocks[0]?.start, 840);
});

test('keeps an actual after-midnight preference ahead of its afternoon fallback', () => {
  const profile: CalendarPreferences = { ...preferences, adaptive: false, sessionMinutes: 90,
    focusHours: { preferred: { start: '23:00', end: '02:00' }, fallback: { start: '14:00', end: '17:00' } } };
  const work = [{ taskId: 'assignment', deadline: today, estimate: '90' }];
  const windows = [{ weekday: 1, start: '00:00', end: '02:00' }, { weekday: 1, start: '14:00', end: '17:00' }];
  const plan = planCalendar(work, [], [today], today, windows, () => [], now, calendarPolicy(profile));
  assert.equal(plan.blocks[0]?.start, 0);
});

test('uses room left in the afternoon fallback before an unpreferred early morning', () => {
  const profile: CalendarPreferences = { ...preferences, adaptive: false, dailyMinutes: 360, sessionMinutes: 90, breakMinutes: 30,
    sleep: { weekday: { bedtime: '00:00', wakeTime: '06:00' }, afterWakeMinutes: 30, beforeSleepMinutes: 30 },
    focusHours: { preferred: { start: '20:00', end: '12:00' }, fallback: { start: '14:00', end: '17:00' } } };
  const stored = [{ date: today, start: 840, end: 930, taskId: 'existing' }, { date: today, start: 1200, end: 1290, taskId: 'existing' }];
  const work = [{ taskId: 'task', deadline: today, estimate: '60' }];
  const plan = planCalendar(work, stored, [today], today, calendarPlanningHours(profile),
    (date) => [{ date, start: 480, end: 600 }], now, calendarPolicy(profile));
  assert.deepEqual(plan.blocks, [{ date: today, start: 960, end: 1020, taskId: 'task' }]);
});
