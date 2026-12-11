import type { Assignment, CalendarTaskBlock, CalendarTime, Course, CourseSession, Exam, Project, ProjectTask, ScheduleItem, TaskCategory } from './api';
import { parseClockMinutes } from './clock';
import { localDate, localDateTimeParts, parseTimeRange, type FreeDay } from './studyPlanning';

export const stepMinutes = 15;
export const restMinutes = 15;
const dailyMinutes = 240;
const sessionMinutes = 90;
export const workCategoryLabels: Record<TaskCategory, string> = {
  employment: 'Việc làm',
  personal: 'Việc cá nhân',
};

export const weekdayOf = (day: Date) => ((day.getDay() + 6) % 7) + 1;
export const dateOf = (date: string) => new Date(`${date}T12:00:00`);
export const roundTime = (minute: number) => Math.ceil(minute / stepMinutes) * stepMinutes;
export const overlaps = (a: CalendarTime, b: CalendarTime) => a.date === b.date && a.start < b.end && b.start < a.end;

export function occupiedMinutes(times: CalendarTime[]) {
  let end = 0;
  let minutes = 0;
  for (const time of [...times].sort((a, b) => a.start - b.start)) {
    minutes += Math.max(0, time.end - Math.max(time.start, end));
    end = Math.max(end, time.end);
  }
  return minutes;
}

export function shiftDate(day: Date, days: number) {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days, 12);
}

export function startOfWeek(day: Date) {
  return shiftDate(day, 1 - weekdayOf(day));
}

export function datesFrom(day: Date, count = 7) {
  return Array.from({ length: count }, (_, index) => localDate(shiftDate(day, index)));
}

function fixedTaskOccurrences(task: ProjectTask, date: string): CalendarTime[] {
  const slot = task.fixedSlot;
  if (task.category !== 'employment') return slot?.date === date ? [slot] : [];
  if (!undone(task)) return [];
  const weekday = weekdayOf(dateOf(date));
  return (task.weeklySlots ?? (slot ? [slot] : [])).flatMap((occurrence) =>
    date >= occurrence.date && weekdayOf(dateOf(occurrence.date)) === weekday ? [{ ...occurrence, date }] : []);
}

export type CalendarEntry =
  | (CalendarTime & { id: string; kind: 'course'; title: string; courseId: string; location: string })
  | (CalendarTime & { id: string; kind: 'exam'; title: string; exam: Exam })
  | (CalendarTime & { id: string; kind: 'personal'; title: string; event: ScheduleItem })
  | (CalendarTime & { id: string; kind: 'fixed-task'; title: string; taskId: string; done: boolean })
  | (CalendarTaskBlock & { kind: 'task' | 'suggestion'; title: string; done: boolean });

export function timedExamEntries(exams: Exam[]) {
  return exams.flatMap((exam): (CalendarTime & { id: string; kind: 'exam'; title: string; exam: Exam })[] => {
    const { date, time } = localDateTimeParts(exam.date);
    const start = parseClockMinutes(time);
    return start === undefined ? [] : [{ id: exam.id, kind: 'exam', date, start, end: start + 1, title: exam.title, exam }];
  });
}

export function fixedCalendarEntries(days: string[], courses: Course[], sessions: CourseSession[], events: ScheduleItem[],
  personalTasks: ProjectTask[], exams: Exam[] = [],
) {
  const courseMap = new Map(courses.filter((course) => course.status === 'Active').map((course) => [course.id, course]));
  const examEntries = timedExamEntries(exams);
  return days.flatMap((date): CalendarEntry[] => [
    ...sessions.flatMap((session): CalendarEntry[] => {
      const course = courseMap.get(session.courseId);
      if (!course || session.weekday !== weekdayOf(dateOf(date))) return [];
      const range = parseTimeRange(`${session.startTime} - ${session.endTime}`);
      if (!range) return [];
      return [{ id: `${date}-${session.id}`, kind: 'course', date, start: range[0], end: range[1],
        title: course.name, courseId: course.id, location: [session.location, session.room].filter(Boolean).join(' · ') }];
    }),
    ...events.filter((event) => event.date === date).flatMap((event): CalendarEntry[] => {
      const range = parseTimeRange(event.time);
      return range ? [{ id: event.id, kind: 'personal', date, start: range[0], end: range[1], title: event.title, event }] : [];
    }),
    ...examEntries.filter((exam) => exam.date === date),
    ...personalTasks.flatMap((task): CalendarEntry[] => fixedTaskOccurrences(task, date).map((occurrence) => ({
      ...occurrence, id: `fixed-${task.id}-${date}-${occurrence.start}`, kind: 'fixed-task',
      title: task.title, taskId: task.id, done: !undone(task),
    }))),
  ]);
}

export function durationMinutes(value: string) {
  const raw = value.toLowerCase().trim().replace(',', '.');
  if (/^\d+$/.test(raw)) return Number(raw);
  const match = /^(?:(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h|giờ|tiếng))?\s*(?:(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|m|phút))?$/u.exec(raw);
  if (!match?.[1] && !match?.[2]) return null;
  return Math.round(Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0));
}

export function undone(task: Pick<ProjectTask, 'isDone' | 'status'>) {
  return !task.isDone && task.status !== 'done';
}

export function fixedTaskTimes(tasks: ProjectTask[], dates: string[]) {
  return dates.flatMap((date) => tasks.flatMap((task) => fixedTaskOccurrences(task, date)));
}

export function calendarRestTimes(days: string[], sessions: CourseSession[], personalTasks: ProjectTask[]) {
  const knownDays = new Set(days);
  const nearby = new Set(days.flatMap((date) => [localDate(shiftDate(dateOf(date), -1)), date]));
  const shifts = personalTasks.filter((task) => task.category === 'employment' && task.commuteMinutes);
  const classes = sessions.filter((session) => session.commuteMinutes);
  const buffers = (slot: CalendarTime, minutes: number, id: string, title: string) => {
    const { date, start, end } = slot;
    const next = localDate(shiftDate(dateOf(date), 1));
    return [
      { date, start: end, end: Math.min(1440, end + minutes) },
      { date: next, start: 0, end: end + minutes - 1440 },
    ].flatMap((time) => knownDays.has(time.date) && time.start < time.end
      ? [{ ...time, id: `${id}-${date}-${start}-${time.date}`, title: `Giờ nghỉ sau ${title}` }] : []);
  };
  return [...nearby].flatMap((date) => {
    const day = weekdayOf(dateOf(date));
    return [
      ...classes.flatMap((session) => {
        const range = session.weekday === day ? parseTimeRange(`${session.startTime}–${session.endTime}`) : null;
        return range ? buffers({ date, start: range[0], end: range[1] }, session.commuteMinutes!, session.id, 'lịch học') : [];
      }),
      ...shifts.flatMap((task) => fixedTaskOccurrences(task, date)
        .flatMap((slot) => buffers(slot, task.commuteMinutes!, task.id, task.title))),
    ];
  });
}

export interface WorkItem {
  task: Pick<ProjectTask, 'id' | 'title' | 'isDone' | 'status' | 'category' | 'fixedSlot' | 'plannedSlot' | 'dueDate' | 'estimate' | 'actual'>;
  group: { id: string | null; title: string };
  assignment?: Assignment;
}

export interface QueueItem extends WorkItem {
  remaining: number | null;
  hasScheduledTime: boolean;
}

const plannedPeriods = {
  sáng: [420, 720], trưa: [660, 840], chiều: [720, 1080], tối: [1080, 1440],
} as const;

export function plannedBounds(task: Pick<ProjectTask, 'plannedSlot'>) {
  const planned = task.plannedSlot;
  const range = planned?.period ? plannedPeriods[planned.period] : undefined;
  return { start: planned?.start ?? range?.[0], end: planned?.end ?? range?.[1] };
}

export const queueSessionMinutes = (item: QueueItem) => Math.max(stepMinutes, Math.min(item.remaining ?? 60, sessionMinutes));

export function collectWork(projects: Project[], tasksByProject: Record<string, ProjectTask[]>, personalTasks: ProjectTask[],
  assignments: Assignment[] = [], courses: Course[] = []): WorkItem[] {
  const courseNames = new Map(courses.map((course) => [course.id, course.name]));
  return [
    ...projects.flatMap((project) => (tasksByProject[project.id] ?? []).map((task) => ({ task, group: project }))),
    ...personalTasks.map((task) => ({ task, group: { id: null, title: workCategoryLabels[task.category ?? 'personal'] } })),
    ...assignments.map((assignment): WorkItem => ({
      assignment,
      task: {
        id: assignment.id, title: assignment.title, category: null, isDone: assignment.status === 'Completed', status: assignment.status,
        fixedSlot: null, dueDate: assignment.deadline && (assignment.deadline.length > 10
          ? localDate(new Date(assignment.deadline)) : assignment.deadline),
        estimate: assignment.estimatedTime ?? '', actual: '',
      },
      group: { id: null, title: assignment.courseId ? courseNames.get(assignment.courseId) ?? 'Bài tập' : 'Bài tập' },
    })),
  ];
}


export function buildQueue(work: WorkItem[], blocks: CalendarTaskBlock[], now: Date) {
  const reserved = new Map<string, { past: number; future: number }>();
  const today = localDate(now);
  const minute = now.getHours() * 60 + now.getMinutes();
  for (const block of blocks) {
    const booked = reserved.get(block.taskId) ?? { past: 0, future: 0 };
    const length = block.end - block.start;
    if (block.date < today || (block.date === today && block.end <= minute)) booked.past += length;
    else booked.future += length;
    reserved.set(block.taskId, booked);
  }
  return work.flatMap((item): QueueItem[] => {
    const { task } = item;
    if (!undone(task) || task.fixedSlot || task.category === 'employment') return [];
    const estimate = durationMinutes(task.estimate);
    const booked = reserved.get(task.id) ?? { past: 0, future: 0 };
    const hasScheduledTime = booked.past + booked.future > 0;
    const remaining = estimate
      ? Math.max(0, estimate - Math.max(booked.past, durationMinutes(task.actual) ?? 0) - booked.future)
      : hasScheduledTime ? 0 : null;
    return [{ ...item, remaining, hasScheduledTime }];
  }).sort((a, b) => Number(a.remaining === 0) - Number(b.remaining === 0) ||
    (a.task.dueDate ?? a.task.plannedSlot?.date ?? '9999')
    .localeCompare(b.task.dueDate ?? b.task.plannedSlot?.date ?? '9999') ||
    a.task.title.localeCompare(b.task.title, 'vi'));
}

export function suggestTaskBlocks(queue: QueueItem[], days: FreeDay[], existing: CalendarTaskBlock[], today: string) {
  const scheduled = new Map<string, number>();
  for (const block of existing) {
    scheduled.set(block.date, (scheduled.get(block.date) ?? 0) + block.end - block.start);
  }
  const slots = days.flatMap((day) => day.slots.map(([start, end]) => ({ date: day.date, start: roundTime(start), end })));
  const blocks: Omit<CalendarTaskBlock, 'id'>[] = [];
  for (const item of queue) {
    let remaining = item.remaining ?? queueSessionMinutes(item);
    const due = item.task.dueDate;
    const plannedDate = item.task.plannedSlot?.date;
    const bounds = plannedBounds(item.task);
    for (const slot of slots) {
      if (remaining < stepMinutes || blocks.length >= 100) break;
      if (due && due >= today && slot.date > due) break;
      if (plannedDate && slot.date !== plannedDate) continue;
      const end = Math.min(slot.end, bounds.end ?? slot.end);
      let start = roundTime(Math.max(slot.start, bounds.start ?? slot.start));
      while (remaining >= stepMinutes && blocks.length < 100) {
        const budget = dailyMinutes - (scheduled.get(slot.date) ?? 0);
        const length = Math.floor(Math.min(end - start, budget, remaining, sessionMinutes) / stepMinutes) * stepMinutes;
        if (length < stepMinutes) break;
        blocks.push({ taskId: item.task.id, date: slot.date, start, end: start + length });
        scheduled.set(slot.date, (scheduled.get(slot.date) ?? 0) + length);
        slot.start = start + length + restMinutes;
        start = slot.start;
        remaining -= length;
      }
    }
  }
  return blocks;
}

export function layoutDay(entries: CalendarEntry[]) {
  const ordered = [...entries].sort((a, b) => a.start - b.start || b.end - a.end);
  let group: { entry: CalendarEntry; lane: number }[] = [];
  let laneEnds: number[] = [];
  let groupEnd = -1;
  const layout: { entry: CalendarEntry; lane: number; count: number }[] = [];
  const flush = () => {
    for (const entry of group) layout.push({ ...entry, count: laneEnds.length });
    group = [];
    laneEnds = [];
  };
  for (const entry of ordered) {
    if (entry.start >= groupEnd) flush();
    const freeLane = laneEnds.findIndex((end) => end <= entry.start);
    const lane = freeLane < 0 ? laneEnds.length : freeLane;
    laneEnds[lane] = entry.end;
    group.push({ entry, lane });
    groupEnd = Math.max(groupEnd, entry.end);
  }
  flush();
  return layout;
}
