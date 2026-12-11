import type { AvailabilityWindow, CalendarPreferences, CalendarTime, PlannedTaskTime, TaskBlockInput } from '../../application/models.js';
import { randomUUID } from 'node:crypto';
import type { Transaction } from 'kysely';
import { parseTimeRange } from '../../application/clock.js';
import { ApplicationError } from '../../application/errors.js';
import { calendarClock, calendarOccupiedMinutes, calendarPeriod, calendarPlanningHours, calendarPolicy, calendarRestAfter, calendarSleepTimes, calendarWeekday as weekday,
  calendarWithBreak, clockMinutes as time, planCalendar, shiftCalendarDate, suggestionDates,
  type CalendarBusySlot, type CalendarClock, type CalendarWork } from '../../application/services/calendar-planner.js';
import { db } from '../../database/index.js';
import type { Database } from '../../database/types.js';

export type { TaskBlockInput } from '../../application/models.js';

const blockColumns = ['id', 'task_id as taskId', 'assignment_id as assignmentId', 'scheduled_date as date',
  'start_minute as start', 'end_minute as end'] as const;
const preferenceColumns = ['period_order as periodOrder', 'daily_minutes as dailyMinutes',
  'session_minutes as sessionMinutes', 'adaptive', 'break_minutes as breakMinutes', 'sleep_json as sleepJson',
  'focus_hours_json as focusHoursJson'] as const;
type StoredBlock = CalendarTime & { id: string; taskId: string | null; assignmentId: string | null };

function publicBlock({ taskId, assignmentId, ...block }: StoredBlock): TaskBlockInput & { id: string } {
  return { ...block, taskId: (assignmentId ?? taskId)!, ...(assignmentId ? { assignment: true } : {}) };
}

function openTasks(trx: Transaction<Database>, userId: string) {
  return trx.selectFrom('tasks').leftJoin('projects', 'projects.id', 'tasks.project_id')
    .where((eb) => eb.or([eb('projects.user_id', '=', userId), eb('tasks.personal_user_id', '=', userId)]))
    .where('tasks.is_done', '=', 0).where('tasks.status', '!=', 'done')
    .where('tasks.fixed_date', 'is', null)
    .where((eb) => eb.or([eb('tasks.category', 'is', null), eb('tasks.category', '!=', 'employment')]));
}

function openAssignments(trx: Transaction<Database>, userId: string) {
  return trx.selectFrom('assignments').where('user_id', '=', userId).where('status', '!=', 'Completed');
}

type RepeatingTime = CalendarTime & { weekly?: boolean };
type BusyTime = RepeatingTime & CalendarBusySlot & { title: string; workBlock?: true };

function withRest(slot: BusyTime, minutes: number): BusyTime[] {
  return [slot, ...calendarRestAfter(slot, minutes).map((part) => ({
    ...part, weekly: slot.weekly, rest: true as const, title: `giờ nghỉ sau ${slot.title}`,
  }))];
}

export function storedFixedSlots(fixedSlot: CalendarTime | null, weeklySlotsJson: string | null): CalendarTime[] {
  if (weeklySlotsJson) return JSON.parse(weeklySlotsJson);
  return fixedSlot ? [fixedSlot] : [];
}

type BusyTimeOptions = {
  ignoredBlockId?: string;
  ignoredFixedTaskId?: string;
  ignoredStudyItem?: { kind: 'course-sessions' | 'schedule' | 'exams'; id: string };
  fixedOnly?: boolean;
  weekly?: boolean;
  includeRest?: boolean;
};

function overlapping(left: RepeatingTime, right: RepeatingTime) {
  if (left.start >= right.end || right.start >= left.end) return false;
  if (left.date === right.date) return true;
  if (!left.weekly && !right.weekly) return false;
  if (weekday(left.date) !== weekday(right.date)) return false;
  return Boolean((left.weekly && right.weekly) ||
    (left.weekly && left.date <= right.date) || (right.weekly && right.date <= left.date));
}
export function personalTime(date: string, value: string): CalendarTime | null {
  const range = parseTimeRange(value);
  return range ? { date, start: range[0], end: range[1] } : null;
}

export function firstWeeklySlot(day: number, startTime: string, endTime: string, from: string): CalendarTime {
  return { date: shiftCalendarDate(from, (day - weekday(from) + 7) % 7), start: time(startTime), end: time(endTime) };
}

export function timedExam(value: string): CalendarTime | null {
  if (!value.includes('T')) return null;
  const examDate = new Date(value);
  if (!Number.isFinite(examDate.getTime())) return null;
  const { date, minute } = calendarClock(undefined, examDate);
  // Exams currently store a start time. Reserve that minute without inferring a duration.
  return { date, start: minute, end: minute + 1 };
}

export async function lockCalendar(trx: Transaction<Database>, userId: string) {
  await trx.selectFrom('users').select('id').where('id', '=', userId).forUpdate().executeTakeFirstOrThrow();
}

async function calendarBusyTimes(
  trx: Transaction<Database>, userId: string, dates: string[],
  { ignoredBlockId, ignoredFixedTaskId, ignoredStudyItem, fixedOnly = false, weekly = false, includeRest = false }: BusyTimeOptions = {},
): Promise<BusyTime[]> {
  const firstDate = dates[0];
  if (!firstDate) return [];
  const sessionDates = includeRest
    ? [...new Set(dates.flatMap((date) => [shiftCalendarDate(date, -1), date]))]
    : dates;
  const weekdays = [...new Set(sessionDates.map(weekday))];
  const existing = fixedOnly ? [] : await trx.selectFrom('task_schedule_blocks').select(blockColumns)
    .where('user_id', '=', userId).where((eb) => weekly
      ? eb('scheduled_date', '>=', firstDate) : eb('scheduled_date', 'in', dates)).execute();
  const sessions = await trx.selectFrom('course_sessions').innerJoin('courses', 'courses.id', 'course_sessions.course_id')
    .select(['course_sessions.id', 'weekday', 'start_time', 'end_time', 'commute_minutes', 'courses.name'])
    .where('course_sessions.user_id', '=', userId).where('courses.status', '=', 'Active')
    .where('weekday', 'in', weekdays).execute();
  const events = await trx.selectFrom('schedule_items').select(['id', 'schedule_date', 'time', 'title'])
    .where('user_id', '=', userId).where((eb) => weekly
      ? eb('schedule_date', '>=', firstDate) : eb('schedule_date', 'in', dates)).execute();
  const exams = await trx.selectFrom('exams').leftJoin('courses', 'courses.id', 'exams.course_id')
    .select(['exams.id', 'exams.date', 'exams.title'])
    .where('exams.user_id', '=', userId)
    .where('exams.date', '>=', shiftCalendarDate(firstDate, -1))
    .$if(!weekly, (query) => query.where('exams.date', '<', shiftCalendarDate(dates.at(-1)!, 2)))
    .where((eb) => eb.or([eb('courses.id', 'is', null), eb('courses.status', '=', 'Active')]))
    .execute();
  const fixedTasks = await trx.selectFrom('tasks').select([
    'id', 'title', 'category', 'is_done', 'status', 'commute_minutes', 'weekly_slots_json',
    'fixed_date as date', 'fixed_start_minute as start', 'fixed_end_minute as end',
  ]).where('personal_user_id', '=', userId).where('fixed_date', 'is not', null).where((eb) => eb.or([
    eb('category', '=', 'employment'),
    weekly ? eb('fixed_date', '>=', firstDate) : eb('fixed_date', 'in', dates),
  ])).execute();
  return [
    ...existing.filter((block) => block.id !== ignoredBlockId).map((block) => ({
      ...block, title: 'phiên làm việc đã xếp', workBlock: true as const,
    })),
    ...fixedTasks.flatMap((item) => {
      const recurring = item.category === 'employment';
      if (item.id === ignoredFixedTaskId || !item.date || item.start === null || item.end === null ||
        (recurring && (item.is_done || item.status === 'done'))) return [];
      const slots = storedFixedSlots({ date: item.date, start: item.start, end: item.end }, item.weekly_slots_json);
      return slots.flatMap((slot) => withRest({ ...slot, weekly: recurring,
        title: `${recurring ? 'ca làm' : 'việc cố định'} ${item.title}` }, includeRest && recurring ? item.commute_minutes : 0));
    }),
    ...sessionDates.flatMap((date) => sessions.filter((session) =>
      session.weekday === weekday(date) && !(ignoredStudyItem?.kind === 'course-sessions' && ignoredStudyItem.id === session.id))
      .flatMap((session) => withRest({ date, start: time(session.start_time), end: time(session.end_time),
        title: `lịch học ${session.name}` }, includeRest ? session.commute_minutes : 0))),
    ...events.flatMap((event) => {
      if (ignoredStudyItem?.kind === 'schedule' && ignoredStudyItem.id === event.id) return [];
      const range = personalTime(event.schedule_date, event.time);
      return range ? [{ ...range, title: `sự kiện ${event.title}` }] : [];
    }),
    ...exams.flatMap((exam) => {
      if (ignoredStudyItem?.kind === 'exams' && ignoredStudyItem.id === exam.id) return [];
      const slot = timedExam(exam.date);
      if (!slot || (weekly ? slot.date < firstDate : !dates.includes(slot.date))) return [];
      return [{ ...slot, title: `lịch thi ${exam.title}` }];
    }),
  ];
}

export async function reserveFixedCalendar(
  trx: Transaction<Database>, userId: string, slots: CalendarTime[],
  options: Pick<BusyTimeOptions, 'weekly' | 'ignoredFixedTaskId' | 'ignoredStudyItem'> & {
    restMinutes?: number;
    convertedTaskId?: string;
  } = {},
  now = calendarClock(),
) {
  if (!slots.length) return;
  await assertCalendarAvailable(trx, userId, slots, { ...options, fixedOnly: true });
  const occupied = slots.flatMap((slot) =>
    [slot, ...calendarRestAfter(slot, options.restMinutes ?? 0)].map((part) => ({ ...part, weekly: options.weekly })));
  const blocks = await trx.selectFrom('task_schedule_blocks').select(blockColumns)
    .where('user_id', '=', userId).where('scheduled_date', '>=', now.date)
    .$if(!options.weekly && !options.convertedTaskId, (query) => query.where('scheduled_date', 'in',
      [...new Set(occupied.map(({ date }) => date))])).execute();
  const displaced = blocks.filter((block) =>
    (block.date > now.date || block.end > now.minute) &&
    (block.taskId === options.convertedTaskId || occupied.some((part) => overlapping(part, block))));
  if (displaced.length) {
    await trx.deleteFrom('task_schedule_blocks').where('user_id', '=', userId)
      .where('id', 'in', displaced.map(({ id }) => id)).execute();
  }
}

export async function assertCalendarAvailable(
  trx: Transaction<Database>, userId: string, blocks: CalendarTime[],
  options: BusyTimeOptions = {},
  limits?: { dailyMinutes: number; sessionMinutes: number },
) {
  const dates = [...new Set(blocks.map((block) => block.date))].sort();
  const busy = await calendarBusyTimes(trx, userId, dates, options);
  for (const block of blocks) {
    if (limits && block.end - block.start > limits.sessionMinutes) {
      throw new ApplicationError('CALENDAR_LIMIT', 'Phiên này vượt thời lượng tối đa mỗi phiên trong Thói quen xếp lịch.');
    }
    const conflict = busy.find((item) => overlapping(item, { ...block, weekly: options.weekly }));
    if (conflict) {
      throw new ApplicationError('CALENDAR_CONFLICT', `Khung giờ này trùng với ${conflict.title}. Hãy chọn giờ khác.`);
    }
    const next = { ...block, weekly: options.weekly, title: 'phiên làm việc khác trong đề xuất' };
    if (limits) {
      const occupied = busy.filter((item) => overlapping(item, { date: block.date, start: 0, end: 1440 }));
      if (calendarOccupiedMinutes([...occupied, next]) > limits.dailyMinutes) {
        throw new ApplicationError('CALENDAR_LIMIT', 'Phiên này vượt tổng thời gian mỗi ngày trong Thói quen xếp lịch.');
      }
    }
    busy.push(next);
  }
}

async function planCalendarForUser(trx: Transaction<Database>, userId: string, work: CalendarWork[], stored: StoredBlock[],
  windows: AvailabilityWindow[], now: CalendarClock, policy: ReturnType<typeof calendarPolicy>, from?: string) {
  const { dates, defaultEnd } = suggestionDates(work, from, now.date);
  const busy = await calendarBusyTimes(trx, userId, dates, { includeRest: true });
  return planCalendar(work, stored.map(publicBlock), dates, defaultEnd, windows, (date) =>
    busy.filter((item) => !item.workBlock && overlapping(item, { date, start: 0, end: 1440 })), now, policy);
}

export class TaskCalendarRepository {
  async preferences(userId: string, connection: typeof db | Transaction<Database> = db): Promise<CalendarPreferences | null> {
    const record = await connection.selectFrom('calendar_preferences').select(preferenceColumns)
      .where('user_id', '=', userId).executeTakeFirst();
    if (!record) return null;
    const { sleepJson, focusHoursJson, ...preferences } = record;
    return { ...preferences, sleep: sleepJson ? JSON.parse(sleepJson) : null,
      ...(focusHoursJson !== null ? { focusHours: JSON.parse(focusHoursJson) } : {}) };
  }

  async savePreferences(userId: string, preferences: CalendarPreferences) {
    const values = { period_order: preferences.periodOrder, daily_minutes: preferences.dailyMinutes,
      session_minutes: preferences.sessionMinutes, adaptive: preferences.adaptive,
      ...(preferences.sleep !== undefined ? { sleep_json: preferences.sleep ? JSON.stringify(preferences.sleep) : null } : {}),
      ...(preferences.breakMinutes !== undefined ? { break_minutes: preferences.breakMinutes } : {}),
      ...(preferences.focusHours !== undefined ? { focus_hours_json: JSON.stringify(preferences.focusHours) } : {}),
    };
    await db.transaction().execute(async (trx) => {
      await lockCalendar(trx, userId);
      await trx.insertInto('calendar_preferences').values({ user_id: userId, ...values })
        .onConflict((conflict) => conflict.column('user_id').doUpdateSet(values)).execute();
    });
  }

  async freeSlots(userId: string, date: string, windows: CalendarTime[], duration: number) {
    const busy = await db.transaction().execute(async (trx) => {
      const dates = [-1, 0, 1].map((offset) => shiftCalendarDate(date, offset));
      const [busyTimes, preferences] = await Promise.all([calendarBusyTimes(trx, userId, dates, { includeRest: true }), this.preferences(userId, trx)]);
      const breakMinutes = preferences?.breakMinutes ?? 15;
      return [...calendarSleepTimes(date, preferences?.sleep),
        ...busyTimes.flatMap((slot) => slot.workBlock ? calendarWithBreak(slot, breakMinutes) : [slot])];
    });
    const slots: CalendarTime[] = [];
    for (const window of windows) {
      const conflicts = busy.filter((item) => overlapping(item, window)).sort((a, b) => a.start - b.start);
      let start = window.start;
      for (const item of conflicts) {
        if (start + duration <= item.start) slots.push({ date, start, end: start + duration });
        start = Math.max(start, item.end);
      }
      if (start + duration <= window.end) slots.push({ date, start, end: start + duration });
    }
    return slots.sort((a, b) => a.start - b.start).slice(0, 3);
  }

  async list(userId: string) {
    const blocks = await db.selectFrom('task_schedule_blocks').select(blockColumns).where('user_id', '=', userId)
      .orderBy('scheduled_date').orderBy('start_minute').execute();
    return blocks.map(publicBlock);
  }

  suggest(userId: string, from?: string, timeZone?: string, taskIds?: string[]) {
    const now = calendarClock(timeZone);
    return db.transaction().setIsolationLevel('repeatable read').execute(async (trx) => {
      if (taskIds?.length === 0) return { blocks: [], remainingMinutes: 0, blockedByDependencies: [],
        dailyMinutes: calendarPolicy(null).dailyMinutes, personalization: null };
      const tasks = openTasks(trx, userId).select(['tasks.id', 'tasks.project_id', 'tasks.due_date', 'tasks.estimate',
        'tasks.actual', 'tasks.planned_slot_json', 'tasks.dependencies_json']);
      const assignments = openAssignments(trx, userId).select(['id', 'deadline', 'estimated_time']);
      const [taskRows, assignmentRows, stored, settings, preferences] = await Promise.all([
        tasks.execute(),
        (taskIds ? assignments.where('id', 'in', taskIds) : assignments).execute(),
        trx.selectFrom('task_schedule_blocks').select(blockColumns).select('adapted_at').where('user_id', '=', userId).execute(),
        trx.selectFrom('study_availability').select('windows_json').where('user_id', '=', userId).executeTakeFirst(),
        this.preferences(userId, trx),
      ]);
      const projectByTaskId = new Map(taskRows.map((item) => [item.id, item.project_id]));
      const availableTasks = new Map(taskRows.map((item): [string, CalendarWork] => {
        const planned = item.planned_slot_json ? JSON.parse(item.planned_slot_json) as PlannedTaskTime : undefined;
        const dependencies = item.project_id ? (JSON.parse(item.dependencies_json) as string[])
          .filter((id) => projectByTaskId.get(id) === item.project_id) : [];
        return [item.id, { taskId: item.id, deadline: planned?.date ?? item.due_date,
          estimate: item.estimate, actual: item.actual, planned, dependencies }];
      }));
      const pending = taskIds ? [...taskIds] : [...availableTasks.keys()];
      const requested = new Map<string, CalendarWork>();
      while (pending.length) {
        const id = pending.pop()!;
        const item = availableTasks.get(id);
        if (!item || requested.has(id)) continue;
        requested.set(id, item);
        pending.push(...(item.dependencies ?? []));
      }
      const work: CalendarWork[] = [
        ...requested.values(),
        ...assignmentRows.map((item): CalendarWork => {
          const deadline = item.deadline && item.deadline.length > 10 ? calendarClock(timeZone, new Date(item.deadline)) : undefined;
          return { taskId: item.id, assignment: true, estimate: item.estimated_time,
            deadline: deadline?.date ?? item.deadline, deadlineMinute: deadline?.minute };
        }),
      ];
      const windows: AvailabilityWindow[] = settings ? JSON.parse(settings.windows_json) : calendarPlanningHours(preferences);
      const recentMoves = preferences?.adaptive ? stored.filter((row) => row.adapted_at)
        .sort((a, b) => b.adapted_at!.localeCompare(a.adapted_at!) || a.id.localeCompare(b.id)).slice(0, 12).map(({ start }) => start) : [];
      const policy = calendarPolicy(preferences, recentMoves);
      const result = await planCalendarForUser(trx, userId, work, stored.map(({ adapted_at: _adapted, ...row }) => row), windows, now, policy, from);
      const { dailyMinutes, sessionMinutes, periodOrder, adapted, breakMinutes } = policy;
      return { ...result, dailyMinutes,
        personalization: preferences ? { dailyMinutes, sessionMinutes, breakMinutes, periodOrder, preferredPeriod: periodOrder[0] ?? null, adapted } : null };
    });
  }

  preview(userId: string, blocks: TaskBlockInput[], ignoredId?: string) {
    return db.transaction().execute((trx) => this.validate(trx, userId, blocks, ignoredId));
  }

  create(userId: string, blocks: TaskBlockInput[]) {
    return db.transaction().execute(async (trx) => {
      await lockCalendar(trx, userId);
      await this.validate(trx, userId, blocks);
      return this.insertBlocks(trx, userId, blocks);
    });
  }

  reschedule(userId: string, blockIds: string[], from: string, timeZone?: string) {
    const now = calendarClock(timeZone);
    const start = from > now.date ? from : now.date;
    return db.transaction().execute(async (trx) => {
      await lockCalendar(trx, userId);
      const [stored, settings, preferences] = await Promise.all([
        trx.selectFrom('task_schedule_blocks').select(blockColumns).where('user_id', '=', userId).execute(),
        trx.selectFrom('study_availability').select('windows_json').where('user_id', '=', userId).executeTakeFirst(),
        this.preferences(userId, trx),
      ]);
      const origins = new Map(stored.filter(({ id, date }) => blockIds.includes(id) && date < start)
        .map((block) => [block.id, block]));
      if (!origins.size) return [];
      const lengths = new Map([...origins].map(([id, block]) => [id, block.end - block.start]));
      // Plan exactly the duration of each selected session, independently of the whole task estimate.
      const work = [...lengths].map(([taskId, length]) => ({ taskId, estimate: `${length}m`, deadline: null }));
      const windows: AvailabilityWindow[] = settings ? JSON.parse(settings.windows_json) : calendarPlanningHours(preferences);
      const result = await planCalendarForUser(trx, userId, work, stored.filter(({ id }) => !origins.has(id)),
        windows, now, calendarPolicy(preferences), start);
      const replacements = result.blocks.map(({ taskId, ...target }) => {
        lengths.set(taskId, lengths.get(taskId)! - (target.end - target.start));
        const origin = publicBlock(origins.get(taskId)!);
        return { ...target, taskId: origin.taskId, ...(origin.assignment ? { assignment: true as const } : {}) };
      });
      if ([...lengths.values()].some((minutes) => minutes !== 0)) return [];

      await trx.deleteFrom('task_schedule_blocks').where('user_id', '=', userId).where('id', 'in', [...origins.keys()]).execute();
      await this.validate(trx, userId, replacements);
      return this.insertBlocks(trx, userId, replacements);
    });
  }

  private async insertBlocks(trx: Transaction<Database>, userId: string, blocks: TaskBlockInput[]) {
    const created = await trx.insertInto('task_schedule_blocks').values(blocks.map((block) => ({
      id: randomUUID(), user_id: userId, task_id: block.assignment ? null : block.taskId,
      assignment_id: block.assignment ? block.taskId : null,
      scheduled_date: block.date, start_minute: block.start, end_minute: block.end,
    }))).returning(blockColumns).execute();
    return created.map(publicBlock);
  }

  move(userId: string, id: string, target: CalendarTime, timeZone?: string) {
    const now = calendarClock(timeZone);
    return db.transaction().execute(async (trx) => {
      await lockCalendar(trx, userId);
      const current = await trx.selectFrom('task_schedule_blocks').select(blockColumns)
        .where('user_id', '=', userId).where('id', '=', id).executeTakeFirst();
      if (!current) throw new ApplicationError('RESOURCE_ITEM_NOT_FOUND', 'Không tìm thấy phiên làm việc.');
      const source = publicBlock(current);
      let extra = (target.end - target.start) - (current.end - current.start);
      const trimmedBlocks: ReturnType<typeof publicBlock>[] = [];
      const removedBlockIds: string[] = [];
      let trimmedMinutes = 0;
      if (extra > 0) {
        const future = await trx.selectFrom('task_schedule_blocks').select(blockColumns)
          .where('user_id', '=', userId).where(source.assignment ? 'assignment_id' : 'task_id', '=', source.taskId)
          .where('id', '!=', id).where('scheduled_date', '>=', target.date > now.date ? target.date : now.date)
          .orderBy('scheduled_date', 'desc').orderBy('start_minute', 'desc').execute();
        for (const block of future) {
          if (extra === 0) break;
          if ((block.date === now.date && block.start <= now.minute) ||
              (block.date === target.date && block.start <= target.start)) continue;
          const duration = block.end - block.start;
          const remove = extra >= duration;
          const cut = remove ? duration : Math.min(extra, duration - 15);
          if (!cut) continue;
          if (remove) {
            await trx.deleteFrom('task_schedule_blocks').where('id', '=', block.id).execute();
            removedBlockIds.push(block.id);
          } else {
            const end = block.end - cut;
            await trx.updateTable('task_schedule_blocks').set({ end_minute: end }).where('id', '=', block.id).execute();
            trimmedBlocks.push(publicBlock({ ...block, end }));
          }
          extra -= cut;
          trimmedMinutes += cut;
        }
      }
      await this.validate(trx, userId, [{ ...source, ...target }], id);
      const changedPeriod = calendarPeriod(current.start) !== calendarPeriod(target.start);
      const isFuture = target.date > now.date || (target.date === now.date && target.start > now.minute);
      const learn = changedPeriod && isFuture && (await this.preferences(userId, trx))?.adaptive;
      const updated = await trx.updateTable('task_schedule_blocks')
        .set({ scheduled_date: target.date, start_minute: target.start, end_minute: target.end,
          ...(changedPeriod ? { adapted_at: learn ? new Date().toISOString() : null } : {}) })
        .where('user_id', '=', userId).where('id', '=', id).returning(blockColumns).executeTakeFirstOrThrow();
      return { ...publicBlock(updated), ...(trimmedMinutes ? { trimmedBlocks, removedBlockIds, trimmedMinutes } : {}) };
    });
  }

  remove(userId: string, id: string) {
    return db.transaction().execute(async (trx) => {
      await lockCalendar(trx, userId);
      const row = await trx.deleteFrom('task_schedule_blocks').where('user_id', '=', userId)
        .where('id', '=', id).returning('id').executeTakeFirst();
      if (!row) throw new ApplicationError('RESOURCE_ITEM_NOT_FOUND', 'Không tìm thấy phiên làm việc.');
    });
  }

  private async validate(trx: Transaction<Database>, userId: string, blocks: TaskBlockInput[], ignoredId?: string) {
    const tasks = [...new Set(blocks.filter((block) => !block.assignment).map((block) => block.taskId))];
    const assignments = [...new Set(blocks.filter((block) => block.assignment).map((block) => block.taskId))];
    const [open, homework] = await Promise.all([
      tasks.length ? openTasks(trx, userId).select('tasks.id').where('tasks.id', 'in', tasks).forShare('tasks').execute() : [],
      assignments.length ? openAssignments(trx, userId).select('id').where('id', 'in', assignments).forShare().execute() : [],
    ]);
    if (open.length !== tasks.length || homework.length !== assignments.length) {
      throw new ApplicationError('TASK_NOT_FOUND', 'Chỉ xếp giờ cho công việc linh hoạt và bài tập chưa hoàn thành trong tài khoản.');
    }

    const { dailyMinutes, sessionMinutes } = calendarPolicy(await this.preferences(userId, trx));
    await assertCalendarAvailable(trx, userId, blocks, { ignoredBlockId: ignoredId, includeRest: true }, { dailyMinutes, sessionMinutes });
  }
}
