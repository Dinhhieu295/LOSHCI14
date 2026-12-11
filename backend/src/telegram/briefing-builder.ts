import { parseClockMinutes, parseTimeRange } from '../application/clock.js';
import type {
  CalendarSleepSchedule,
  CalendarTime,
  Project,
  Task,
  TaskBlockInput,
} from '../application/models.js';
import {
  calendarAwakeWindow,
  calendarClock,
  calendarSleepTimes,
  calendarWeekday,
  durationMinutes,
  shiftCalendarDate,
  type CalendarClock,
} from '../application/services/calendar-planner.js';

export type TelegramScenarioKind = 'morning' | 'urgent' | 'nudge' | 'evening';

export interface BriefingAssignment {
  id: string;
  title: string;
  courseId: string | null;
  priority: string;
  deadline: string | null;
  status: string;
  estimatedTime?: string;
  dependencies?: string[];
}

export interface BriefingExam {
  id: string;
  title: string;
  courseId: string | null;
  date: string;
  type: string;
  weight: number;
  prepProgress: number;
}

export interface BriefingCourse {
  id: string;
  name: string;
  code?: string;
  status: string;
}

export interface BriefingCourseSession {
  id: string;
  courseId: string;
  weekday: number;
  startTime: string;
  endTime: string;
  restMinutes?: number;
  location?: string;
  room?: string;
}

export interface BriefingScheduleItem {
  id: string;
  title: string;
  time: string;
  date: string;
}

export interface BriefingSnapshot {
  now: CalendarClock;
  timeZone: string;
  projects: (Pick<Project, 'id' | 'title' | 'status'> & Partial<Pick<Project, 'endDate'>>)[];
  tasks: Task[];
  courses: BriefingCourse[];
  assignments: BriefingAssignment[];
  exams: BriefingExam[];
  courseSessions: BriefingCourseSession[];
  scheduleItems: BriefingScheduleItem[];
  taskBlocks: (TaskBlockInput & { id: string })[];
  sleep?: CalendarSleepSchedule | null;
  freeSlotsToday?: CalendarTime[];
  availableMinutesWithin48h?: number;
  completedIds?: string[];
  webAppUrl?: string;
}

export type UrgentReason = 'overdue' | 'due_today' | 'exam_soon' | 'slack_risk';

export interface UrgentBriefingItem {
  itemType: 'task' | 'assignment' | 'exam';
  id: string;
  title: string;
  contextLabel: string;
  reason: UrgentReason;
  deadlineLabel: string;
  minutesUntilDeadline: number;
  unscheduledMinutes: number;
  severity: number;
  completed: boolean;
  canAutoSchedule: boolean;
  dedupeKey: string;
}

export interface TimelineEntry {
  source: 'course_session' | 'employment' | 'fixed_task' | 'schedule_item' | 'task_block';
  id: string;
  targetId?: string;
  targetType?: 'task' | 'assignment';
  title: string;
  contextLabel: string;
  start: number;
  end: number;
  restMinutes?: number;
  completed: boolean;
  dedupeKey: string;
}

export interface PrioritySuggestionItem {
  itemType: 'task' | 'assignment';
  id: string;
  title: string;
  contextLabel: string;
  remainingMinutes: number;
  priority: string;
  suggestedSlot?: CalendarTime;
  completed: boolean;
}

export interface BriefingAction {
  id: string;
  label: string;
  kind: 'done_task' | 'done_assignment' | 'auto_schedule' | 'reschedule_tomorrow' | 'snooze_urgent' | 'open_web';
  targetId?: string;
  payload: Record<string, unknown>;
  url?: string;
}

export interface RenderedTelegramBriefing {
  kind: TelegramScenarioKind;
  title: string;
  html: string;
  urgentCount: number;
  timelineCount: number;
  priorityCount: number;
  shouldNotifyAuto: boolean;
  dedupeKey: string;
  actions: BriefingAction[];
}

export interface NotificationScheduleWindow {
  morningMinute: number;
  eveningMinute: number;
  quietSummary: string;
}

export function escapeTelegramHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function formatClockMinute(minute: number): string {
  const safe = Math.max(0, Math.min(1440, Math.round(minute)));
  const hh = String(Math.floor(safe / 60)).padStart(2, '0');
  const mm = String(safe % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatDurationVi(minutes: number): string {
  const rounded = Math.max(0, Math.round(minutes));
  if (rounded < 60) return `${rounded}p`;
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return m ? `${h}h${m}p` : `${h}h`;
}

function formatDateVi(date: string): string {
  const [, month, day] = date.split('-');
  return month && day ? `${day}/${month}` : date;
}

function weekdayLabelVi(date: string): string {
  const labels = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];
  return labels[(calendarWeekday(date) - 1) % 7] ?? '';
}

function parseDeadlineClock(value: string | null | undefined, timeZone: string): { clock: CalendarClock; hasExplicitTime: boolean } | null {
  if (!value || !value.trim()) return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { clock: { date: trimmed, minute: 1439 }, hasExplicitTime: false };
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return { clock: calendarClock(timeZone, parsed), hasExplicitTime: true };
}

function minutesBetweenClocks(from: CalendarClock, to: CalendarClock): number {
  const [y1, m1, d1] = from.date.split('-').map(Number);
  const [y2, m2, d2] = to.date.split('-').map(Number);
  const dayDiff = Math.round((Date.UTC(y2!, m2! - 1, d2!) - Date.UTC(y1!, m1! - 1, d1!)) / 60000);
  return dayDiff + (to.minute - from.minute);
}

function formatDeadlineBadge(clock: CalendarClock, hasExplicitTime: boolean, nowDate: string, minutesUntil: number): string {
  if (minutesUntil < 0) {
    const overdueDays = Math.floor(Math.abs(minutesUntil) / 1440);
    if (overdueDays >= 1) return `Trễ ${overdueDays} ngày (${formatDateVi(clock.date)})`;
    return `Quá hạn ${formatDurationVi(Math.abs(minutesUntil))}`;
  }
  if (clock.date === nowDate) {
    return hasExplicitTime ? `Hôm nay ${formatClockMinute(clock.minute)}` : 'Hạn hôm nay';
  }
  if (clock.date === shiftCalendarDate(nowDate, 1)) {
    return hasExplicitTime ? `Ngày mai ${formatClockMinute(clock.minute)}` : 'Ngày mai';
  }
  return hasExplicitTime ? `${formatDateVi(clock.date)} ${formatClockMinute(clock.minute)}` : formatDateVi(clock.date);
}

export function computeNotificationSchedule(date: string, sleep?: CalendarSleepSchedule | null): NotificationScheduleWindow {
  if (!sleep) {
    return {
      morningMinute: 7 * 60,
      eveningMinute: 21 * 60 + 30,
      quietSummary: '23:00–06:30',
    };
  }
  const hours = calendarWeekday(date) >= 6 && sleep.weekend ? sleep.weekend : sleep.weekday;
  const awake = calendarAwakeWindow(hours);
  const afterWake = sleep.afterWakeMinutes ?? 15;
  const beforeSleep = sleep.beforeSleepMinutes ?? 0;
  const morningMinute = (awake.start + afterWake) % 1440;
  const eveningOffset = Math.max(45, awake.length - beforeSleep - 30);
  const eveningMinute = (awake.start + eveningOffset) % 1440;
  const sleepSlots = calendarSleepTimes(date, sleep);
  const quietSummary = sleepSlots.length
    ? sleepSlots.map((slot) => `${formatClockMinute(slot.start)}–${formatClockMinute(slot.end)}`).join(', ')
    : '23:00–06:30';
  return { morningMinute, eveningMinute, quietSummary };
}

export function isQuietMinute(date: string, minute: number, sleep?: CalendarSleepSchedule | null): boolean {
  if (!sleep) return minute >= 23 * 60 || minute < 6 * 60 + 30;
  const sleepSlots = calendarSleepTimes(date, sleep);
  return sleepSlots.some((slot) => minute >= slot.start && minute < slot.end);
}

function priorityScore(priority: string): number {
  if (priority === 'High') return 300;
  if (priority === 'Medium') return 180;
  return 80;
}

export interface BriefingEvaluation {
  urgentItems: UrgentBriefingItem[];
  timelineItems: TimelineEntry[];
  priorityQueue: PrioritySuggestionItem[];
  unfinishedBlocksToday: TimelineEntry[];
  tomorrowHotItems: UrgentBriefingItem[];
}

function timelineForDate(snapshot: BriefingSnapshot, date: string): TimelineEntry[] {
  const completedSet = new Set(snapshot.completedIds ?? []);
  const projectById = new Map(snapshot.projects.map((project) => [project.id, project]));
  const courseById = new Map(snapshot.courses.map((course) => [course.id, course]));
  const taskById = new Map(snapshot.tasks.map((task) => [task.id, task]));
  const assignmentById = new Map(snapshot.assignments.map((assignment) => [assignment.id, assignment]));

  const timelineItems: TimelineEntry[] = [];
  const todayWeekday = calendarWeekday(date);

  for (const session of snapshot.courseSessions) {
    const course = courseById.get(session.courseId);
    if (course && course.status === 'Completed') continue;
    if (session.weekday !== todayWeekday) continue;
    const start = parseClockMinutes(session.startTime);
    const end = parseClockMinutes(session.endTime, true);
    if (start === undefined || end === undefined || start >= end) continue;
    const place = [session.room, session.location].filter(Boolean).join(' · ');
    timelineItems.push({
      source: 'course_session',
      id: session.id,
      title: course ? course.name : 'Buổi học',
      contextLabel: place || (course?.code ?? 'Lịch học'),
      start,
      end,
      restMinutes: session.restMinutes,
      completed: false,
      dedupeKey: `nudge:course_session:${session.id}:${date}:${start}`,
    });
  }

  for (const task of snapshot.tasks) {
    if (!task.fixedSlot) continue;
    const isEmployment = task.category === 'employment';
    const done = task.isDone || task.status === 'done';
    if (isEmployment && done) continue;
    const slots = isEmployment ? task.weeklySlots ?? [task.fixedSlot] : [task.fixedSlot];
    for (const slot of slots) {
      const matchesToday = isEmployment
        ? calendarWeekday(slot.date) === todayWeekday && slot.date <= date
        : slot.date === date;
      if (!matchesToday) continue;
      timelineItems.push({
        source: isEmployment ? 'employment' : 'fixed_task',
        id: isEmployment ? `${task.id}:${slot.start}` : task.id,
        ...(!isEmployment ? { targetId: task.id, targetType: 'task' as const } : {}),
        title: task.title,
        contextLabel: isEmployment ? 'Ca làm việc' : 'Lịch cố định',
        start: slot.start,
        end: slot.end,
        restMinutes: isEmployment ? task.commuteMinutes : undefined,
        completed: done || completedSet.has(task.id),
        dedupeKey: `nudge:${isEmployment ? 'employment' : 'fixed_task'}:${task.id}:${date}:${slot.start}`,
      });
    }
  }

  for (const item of snapshot.scheduleItems) {
    if (item.date !== date) continue;
    const range = parseTimeRange(item.time);
    const single = range ? undefined : parseClockMinutes(item.time);
    const start = range ? range[0] : single;
    const end = range ? range[1] : (single !== undefined ? Math.min(1440, single + 60) : undefined);
    if (start === undefined || end === undefined || start >= end) continue;
    timelineItems.push({
      source: 'schedule_item',
      id: item.id,
      title: item.title,
      contextLabel: 'Sự kiện cá nhân',
      start,
      end,
      completed: false,
      dedupeKey: `nudge:schedule_item:${item.id}:${date}:${start}`,
    });
  }

  for (const block of snapshot.taskBlocks) {
    if (block.date !== date) continue;
    if (block.assignment) {
      const assignment = assignmentById.get(block.taskId);
      if (!assignment) continue;
      const course = assignment.courseId ? courseById.get(assignment.courseId) : undefined;
      timelineItems.push({
        source: 'task_block',
        id: block.id,
        targetId: assignment.id,
        targetType: 'assignment',
        title: assignment.title,
        contextLabel: course ? (course.code || course.name) : 'Phiên bài tập',
        start: block.start,
        end: block.end,
        completed: assignment.status === 'Completed' || completedSet.has(assignment.id),
        dedupeKey: `nudge:task_block:${block.id}:${date}:${block.start}`,
      });
    } else {
      const task = taskById.get(block.taskId);
      if (!task) continue;
      const project = task.projectId ? projectById.get(task.projectId) : undefined;
      timelineItems.push({
        source: 'task_block',
        id: block.id,
        targetId: task.id,
        targetType: 'task',
        title: task.title,
        contextLabel: project ? project.title : 'Phiên làm việc',
        start: block.start,
        end: block.end,
        completed: task.isDone || task.status === 'done' || completedSet.has(task.id),
        dedupeKey: `nudge:task_block:${block.id}:${date}:${block.start}`,
      });
    }
  }

  timelineItems.sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));
  return timelineItems;
}

export function buildUpcomingCalendar(snapshot: BriefingSnapshot, period: 'tomorrow' | 'week'): string {
  const tomorrow = period === 'tomorrow';
  const first = shiftCalendarDate(snapshot.now.date, tomorrow ? 1 : 0);
  const last = shiftCalendarDate(first, tomorrow ? 0 : 6);
  const completedCourses = new Set(snapshot.courses.filter((course) => course.status === 'Completed').map(({ id }) => id));
  const deadlines = new Map<string, { title: string; label: string; minute?: number }[]>();
  const addDeadline = (value: string | null | undefined, label: string, title: string, start?: number) => {
    const deadline = parseDeadlineClock(value, snapshot.timeZone);
    if (!deadline || deadline.clock.date < first || deadline.clock.date > last) return;
    const { date, minute } = deadline.clock;
    const entries = deadlines.get(date) ?? [];
    entries.push({ title, label, minute: deadline.hasExplicitTime ? minute : start });
    deadlines.set(date, entries);
  };
  for (const task of snapshot.tasks) {
    if (task.category === 'employment' || task.isDone || task.status === 'done') continue;
    addDeadline(task.plannedSlot?.date ?? task.dueDate, 'Việc', task.title, task.plannedSlot?.start);
  }
  for (const assignment of snapshot.assignments) {
    if (assignment.status === 'Completed' || (assignment.courseId && completedCourses.has(assignment.courseId))) continue;
    addDeadline(assignment.deadline, 'Bài tập', assignment.title);
  }
  for (const exam of snapshot.exams) {
    if (!exam.courseId || !completedCourses.has(exam.courseId)) addDeadline(exam.date, 'Thi', exam.title);
  }
  for (const project of snapshot.projects) {
    if (!/^(?:done|completed|archived)$/i.test(project.status)) addDeadline(project.endDate, 'Dự án', project.title);
  }

  const briefTitle = (title: string) => {
    const chars = Array.from(title.replace(/\s+/gu, ' ').trim());
    return escapeTelegramHtml(chars.length > 62 ? `${chars.slice(0, 61).join('')}…` : chars.join(''));
  };
  const heading = tomorrow ? `Ngày mai · ${formatDateVi(first)}` : `7 ngày tới · ${formatDateVi(first)}–${formatDateVi(last)}`;
  const days: string[] = [];
  for (let date = first; date <= last; date = shiftCalendarDate(date, 1)) {
    const timeline = timelineForDate(snapshot, date).filter((entry) => !entry.completed);
    const timedEventIds = new Set(timeline.filter(({ source }) => source === 'schedule_item').map(({ id }) => id));
    const untimed = snapshot.scheduleItems.filter((item) => item.date === date && !timedEventIds.has(item.id));
    const dayDeadlines = (deadlines.get(date) ?? []).sort((a, b) =>
      (a.minute ?? 1440) - (b.minute ?? 1440) || a.title.localeCompare(b.title, 'vi'));
    const events = [
      ...timeline.map((entry) => `• <code>${formatClockMinute(entry.start)}–${formatClockMinute(entry.end)}</code> ${briefTitle(entry.title)}`),
      ...untimed.map((item) => `• ${briefTitle(item.title)}`),
    ];
    if (!events.length && !dayDeadlines.length) continue;
    const scheduleLimit = tomorrow ? 8 : 3;
    const deadlinesLimit = tomorrow ? 8 : 2;
    days.push([
      `<b>${weekdayLabelVi(date)} · ${formatDateVi(date)}</b>`,
      ...events.slice(0, scheduleLimit),
      ...(events.length > scheduleLimit ? [`… thêm ${events.length - scheduleLimit} lịch`] : []),
      ...dayDeadlines.slice(0, deadlinesLimit).map((entry) =>
        `• ${entry.label === 'Thi' ? 'Thi' : `Hạn ${entry.label.toLocaleLowerCase('vi')}`}${entry.minute === undefined ? '' : ` ${formatClockMinute(entry.minute)}`} · ${briefTitle(entry.title)}`),
      ...(dayDeadlines.length > deadlinesLimit ? [`… thêm ${dayDeadlines.length - deadlinesLimit} mục đến hạn`] : []),
    ].join('\n'));
  }
  return [`🗓 <b>${heading}</b>`, ...(days.length ? days : ['Chưa có lịch hoặc hạn trong khoảng này.'])].join('\n\n');
}

export function evaluateBriefing(snapshot: BriefingSnapshot): BriefingEvaluation {
  const { now, timeZone } = snapshot;
  const completedSet = new Set(snapshot.completedIds ?? []);
  const projectById = new Map(snapshot.projects.map((p) => [p.id, p]));
  const courseById = new Map(snapshot.courses.map((c) => [c.id, c]));
  const taskById = new Map(snapshot.tasks.map((t) => [t.id, t]));
  const assignmentById = new Map(snapshot.assignments.map((a) => [a.id, a]));

  const futureScheduledByWork = new Map<string, number>();
  for (const block of snapshot.taskBlocks) {
    const isFuture = block.date > now.date || (block.date === now.date && block.end > now.minute);
    if (!isFuture) continue;
    const key = `${block.assignment ? 'a' : 't'}:${block.taskId}`;
    futureScheduledByWork.set(key, (futureScheduledByWork.get(key) ?? 0) + Math.max(0, block.end - block.start));
  }

  const todayFreeMinutes = (snapshot.freeSlotsToday ?? [])
    .filter((slot) => slot.date === now.date && slot.end > now.minute)
    .reduce((sum, slot) => sum + Math.max(0, slot.end - Math.max(slot.start, now.minute)), 0);
  const capacity48h = snapshot.availableMinutesWithin48h ?? Math.max(todayFreeMinutes, 120);

  const urgentItems: UrgentBriefingItem[] = [];
  const priorityCandidates: (PrioritySuggestionItem & { score: number })[] = [];

  const isTaskBlocked = (task: Task): boolean => {
    if (!task.projectId || !task.dependencies.length) return false;
    return task.dependencies.some((depId) => {
      const dep = taskById.get(depId);
      return dep && dep.projectId === task.projectId && !(dep.isDone || dep.status === 'done');
    });
  };

  const isAssignmentBlocked = (assignment: BriefingAssignment): boolean => {
    if (!assignment.dependencies?.length) return false;
    return assignment.dependencies.some((depId) => {
      const dep = assignmentById.get(depId);
      return dep && dep.status !== 'Completed';
    });
  };

  for (const task of snapshot.tasks) {
    if (task.category === 'employment') continue;
    const isActuallyDone = task.isDone || task.status === 'done';
    const isCheckedInPreview = completedSet.has(task.id);
    if (isActuallyDone && !isCheckedInPreview) continue;
    if (isTaskBlocked(task)) continue;

    const project = task.projectId ? projectById.get(task.projectId) : undefined;
    const contextLabel = project ? `Dự án ${project.title}` : 'Việc cá nhân';
    const est = durationMinutes(task.estimate);
    const act = durationMinutes(task.actual);
    const remaining = Math.max(0, est > 0 ? Math.max(15, est - act) : 45);
    const scheduled = futureScheduledByWork.get(`t:${task.id}`) ?? 0;
    const unscheduled = Math.max(0, remaining - scheduled);
    const parsedDeadline = parseDeadlineClock(task.dueDate, timeZone);

    let addedToUrgent = false;
    if (parsedDeadline) {
      const minutesUntil = minutesBetweenClocks(now, parsedDeadline.clock);
      let reason: UrgentReason | null = null;
      let severity = 0;

      if (minutesUntil < 0) {
        reason = 'overdue';
        severity = 1000 + Math.min(500, Math.abs(minutesUntil));
      } else if (parsedDeadline.clock.date === now.date) {
        reason = 'due_today';
        severity = 850 - Math.min(200, Math.floor(minutesUntil / 10));
      } else if (minutesUntil <= 2880 && unscheduled > 0 && (minutesUntil <= 360 || unscheduled > capacity48h)) {
        reason = 'slack_risk';
        severity = minutesUntil <= 360 ? 700 : 560;
      }

      if (reason) {
        urgentItems.push({
          itemType: 'task',
          id: task.id,
          title: task.title,
          contextLabel,
          reason,
          deadlineLabel: formatDeadlineBadge(parsedDeadline.clock, parsedDeadline.hasExplicitTime, now.date, minutesUntil),
          minutesUntilDeadline: minutesUntil,
          unscheduledMinutes: unscheduled,
          severity: severity + Math.floor(priorityScore(task.priority) / 10),
          completed: isActuallyDone || isCheckedInPreview,
          canAutoSchedule: !task.fixedSlot,
          dedupeKey: `urgent:${reason}:task:${task.id}:${now.date}`,
        });
        addedToUrgent = true;
      }
    }

    if (!addedToUrgent && !task.fixedSlot && scheduled === 0 && !isActuallyDone) {
      let score = priorityScore(task.priority);
      if (task.status === 'in-progress') score += 90;
      if (task.plannedSlot?.date === now.date) score += 110;
      if (parsedDeadline) {
        const days = Math.ceil(minutesBetweenClocks(now, parsedDeadline.clock) / 1440);
        if (days <= 7) score += Math.max(0, (8 - days) * 20);
      }
      priorityCandidates.push({
        itemType: 'task',
        id: task.id,
        title: task.title,
        contextLabel,
        remainingMinutes: remaining,
        priority: task.priority,
        completed: isCheckedInPreview,
        score,
      });
    }
  }

  for (const assignment of snapshot.assignments) {
    const course = assignment.courseId ? courseById.get(assignment.courseId) : undefined;
    if (course && course.status === 'Completed') continue;
    const isActuallyDone = assignment.status === 'Completed';
    const isCheckedInPreview = completedSet.has(assignment.id);
    if (isActuallyDone && !isCheckedInPreview) continue;
    if (isAssignmentBlocked(assignment)) continue;

    const contextLabel = course ? (course.code || course.name) : 'Bài tập';
    const est = durationMinutes(assignment.estimatedTime ?? '');
    const remaining = est > 0 ? est : 60;
    const scheduled = futureScheduledByWork.get(`a:${assignment.id}`) ?? 0;
    const unscheduled = Math.max(0, remaining - scheduled);
    const parsedDeadline = parseDeadlineClock(assignment.deadline, timeZone);

    let addedToUrgent = false;
    if (parsedDeadline) {
      const minutesUntil = minutesBetweenClocks(now, parsedDeadline.clock);
      let reason: UrgentReason | null = null;
      let severity = 0;

      if (minutesUntil < 0) {
        reason = 'overdue';
        severity = 1000 + Math.min(500, Math.abs(minutesUntil));
      } else if (parsedDeadline.clock.date === now.date) {
        reason = 'due_today';
        severity = 860 - Math.min(200, Math.floor(minutesUntil / 10));
      } else if (minutesUntil <= 2880 && unscheduled > 0 && (minutesUntil <= 360 || unscheduled > capacity48h)) {
        reason = 'slack_risk';
        severity = minutesUntil <= 360 ? 710 : 570;
      }

      if (reason) {
        urgentItems.push({
          itemType: 'assignment',
          id: assignment.id,
          title: assignment.title,
          contextLabel,
          reason,
          deadlineLabel: formatDeadlineBadge(parsedDeadline.clock, parsedDeadline.hasExplicitTime, now.date, minutesUntil),
          minutesUntilDeadline: minutesUntil,
          unscheduledMinutes: unscheduled,
          severity: severity + Math.floor(priorityScore(assignment.priority) / 10),
          completed: isActuallyDone || isCheckedInPreview,
          canAutoSchedule: true,
          dedupeKey: `urgent:${reason}:assignment:${assignment.id}:${now.date}`,
        });
        addedToUrgent = true;
      }
    }

    if (!addedToUrgent && scheduled === 0 && !isActuallyDone) {
      let score = priorityScore(assignment.priority);
      if (assignment.status === 'In Progress') score += 90;
      if (parsedDeadline) {
        const days = Math.ceil(minutesBetweenClocks(now, parsedDeadline.clock) / 1440);
        if (days <= 7) score += Math.max(0, (8 - days) * 20);
      }
      priorityCandidates.push({
        itemType: 'assignment',
        id: assignment.id,
        title: assignment.title,
        contextLabel,
        remainingMinutes: remaining,
        priority: assignment.priority,
        completed: isCheckedInPreview,
        score,
      });
    }
  }

  const tomorrow = shiftCalendarDate(now.date, 1);
  for (const exam of snapshot.exams) {
    const course = exam.courseId ? courseById.get(exam.courseId) : undefined;
    if (course && course.status === 'Completed') continue;
    const parsedExam = parseDeadlineClock(exam.date, timeZone);
    if (!parsedExam) continue;
    if (parsedExam.clock.date !== now.date && parsedExam.clock.date !== tomorrow) continue;
    const minutesUntil = minutesBetweenClocks(now, parsedExam.clock);
    if (minutesUntil < 0) continue;
    const isToday = parsedExam.clock.date === now.date;
    const reason: UrgentReason = isToday ? 'due_today' : 'exam_soon';
    urgentItems.push({
      itemType: 'exam',
      id: exam.id,
      title: `${exam.type}: ${exam.title}`,
      contextLabel: course ? (course.code || course.name) : 'Kỳ thi',
      reason,
      deadlineLabel: formatDeadlineBadge(parsedExam.clock, parsedExam.hasExplicitTime, now.date, minutesUntil),
      minutesUntilDeadline: minutesUntil,
      unscheduledMinutes: 0,
      severity: isToday ? 890 : 620,
      completed: completedSet.has(exam.id),
      canAutoSchedule: false,
      dedupeKey: `urgent:${reason}:exam:${exam.id}:${now.date}`,
    });
  }

  urgentItems.sort((a, b) => b.severity - a.severity || a.minutesUntilDeadline - b.minutesUntilDeadline || a.id.localeCompare(b.id));

  const timelineItems = timelineForDate(snapshot, now.date);

  priorityCandidates.sort((a, b) => b.score - a.score || a.remainingMinutes - b.remainingMinutes || a.id.localeCompare(b.id));
  const freeSlots = [...(snapshot.freeSlotsToday ?? [])]
    .filter((slot) => slot.date === now.date && slot.end > now.minute)
    .sort((a, b) => a.start - b.start);

  const priorityQueue: PrioritySuggestionItem[] = priorityCandidates.slice(0, 3).map((candidate, index) => {
    const slot = freeSlots[index] ?? freeSlots.find((s) => s.end - Math.max(s.start, now.minute) >= 30);
    return {
      itemType: candidate.itemType,
      id: candidate.id,
      title: candidate.title,
      contextLabel: candidate.contextLabel,
      remainingMinutes: candidate.remainingMinutes,
      priority: candidate.priority,
      completed: candidate.completed,
      ...(slot ? { suggestedSlot: { date: slot.date, start: Math.max(slot.start, now.minute), end: slot.end } } : {}),
    };
  });

  const unfinishedBlocksToday = timelineItems.filter(
    (entry) => (entry.source === 'task_block' || entry.source === 'fixed_task') && !entry.completed,
  );
  const tomorrowHotItems = urgentItems.filter((item) => !item.completed && item.minutesUntilDeadline <= 2880);

  return {
    urgentItems,
    timelineItems,
    priorityQueue,
    unfinishedBlocksToday,
    tomorrowHotItems,
  };
}

function formatUrgentLine(item: UrgentBriefingItem): string {
  const safeTitle = escapeTelegramHtml(item.title);
  const safeContext = escapeTelegramHtml(item.contextLabel);
  const prefix = item.completed ? '☑' : item.reason === 'overdue' ? '🔴' : item.reason === 'due_today' || item.reason === 'exam_soon' ? '🟠' : '🟡';
  const titleMarkup = item.completed ? `<s>${safeTitle}</s>` : `<b>${safeTitle}</b>`;
  const workNote = !item.completed && item.unscheduledMinutes > 0 ? ` · còn <code>${formatDurationVi(item.unscheduledMinutes)}</code> chưa xếp` : '';
  return `${prefix} ${titleMarkup} <i>(${safeContext})</i>\n   └ <code>${escapeTelegramHtml(item.deadlineLabel)}</code>${workNote}`;
}

function formatTimelineLine(entry: TimelineEntry): string {
  const safeTitle = escapeTelegramHtml(entry.title);
  const safeContext = escapeTelegramHtml(entry.contextLabel);
  const timeRange = `<code>${formatClockMinute(entry.start)}–${formatClockMinute(entry.end)}</code>`;
  const titleMarkup = entry.completed ? `<s>${safeTitle}</s>` : safeTitle;
  const rest = entry.restMinutes ? ` · nghỉ sau buổi ${formatDurationVi(entry.restMinutes)}` : '';
  return `• ${timeRange}  ${titleMarkup} <i>(${safeContext}${rest})</i>`;
}

function openWebAction(snapshot: BriefingSnapshot, id: string, label = '🌐 Mở LifeOS'): BriefingAction[] {
  if (!snapshot.webAppUrl) return [];
  return [{ id, label, kind: 'open_web', payload: {}, url: snapshot.webAppUrl }];
}

function makeDoneAction(item: { itemType: 'task' | 'assignment' | 'exam'; id: string; title: string; completed: boolean }, index: number): BriefingAction | null {
  if (item.completed || item.itemType === 'exam') return null;
  const shortTitle = item.title.length > 22 ? `${item.title.slice(0, 21)}…` : item.title;
  return {
    id: `done_${index}`,
    label: `✅ Xong: ${shortTitle}`,
    kind: item.itemType === 'assignment' ? 'done_assignment' : 'done_task',
    targetId: item.id,
    payload: { itemType: item.itemType, targetId: item.id },
  };
}

export function buildMorningBriefing(snapshot: BriefingSnapshot): RenderedTelegramBriefing {
  const evalResult = evaluateBriefing(snapshot);
  const { now } = snapshot;
  const lines: string[] = [
    `☀️ <b>LIFEOS · ${weekdayLabelVi(now.date).toUpperCase()}, ${formatDateVi(now.date)}</b>`,
    '',
  ];

  const activeUrgent = evalResult.urgentItems;
  if (activeUrgent.length) {
    lines.push(`🚨 <b>KHẨN CẤP &amp; SẮP ĐẾN HẠN (${activeUrgent.length})</b>`);
    for (const item of activeUrgent.slice(0, 3)) lines.push(formatUrgentLine(item));
    if (activeUrgent.length > 3) lines.push(`<i>…và +${activeUrgent.length - 3} mục khẩn cấp khác</i>`);
    lines.push('');
  } else {
    lines.push('🟢 <b>KHÔNG CÓ HẠN KHẨN CẤP HÔM NAY</b>', '');
  }

  lines.push(`🗓 <b>LỊCH TRÌNH HÔM NAY (${evalResult.timelineItems.length})</b>`);
  if (evalResult.timelineItems.length) {
    for (const entry of evalResult.timelineItems.slice(0, 6)) lines.push(formatTimelineLine(entry));
    if (evalResult.timelineItems.length > 6) lines.push(`<i>…và +${evalResult.timelineItems.length - 6} mốc lịch khác</i>`);
  } else {
    lines.push('<i>Hôm nay chưa có lịch cố định hay phiên học nào.</i>');
  }

  if (evalResult.priorityQueue.length) {
    lines.push('', `🎯 <b>ƯU TIÊN TIẾP THEO (${evalResult.priorityQueue.length})</b>`);
    for (const item of evalResult.priorityQueue) {
      const slotText = item.suggestedSlot
        ? ` → gợi ý <code>${formatClockMinute(item.suggestedSlot.start)}–${formatClockMinute(Math.min(item.suggestedSlot.end, item.suggestedSlot.start + Math.min(90, item.remainingMinutes)))}</code>`
        : '';
      const safeTitle = escapeTelegramHtml(item.title);
      lines.push(`• ${item.completed ? `<s>${safeTitle}</s>` : `<b>${safeTitle}</b>`} <i>(${escapeTelegramHtml(item.contextLabel)})</i> · <code>${formatDurationVi(item.remainingMinutes)}</code>${slotText}`);
    }
  }

  const actions: BriefingAction[] = [];
  for (const [idx, item] of activeUrgent.slice(0, 2).entries()) {
    const done = makeDoneAction(item, idx);
    if (done) actions.push(done);
  }
  const schedulableIds = [
    ...activeUrgent.filter((i) => !i.completed && i.canAutoSchedule && i.unscheduledMinutes > 0).map((i) => i.id),
    ...evalResult.priorityQueue.filter((i) => !i.completed).map((i) => i.id),
  ];
  if (schedulableIds.length) {
    actions.push({
      id: 'auto_schedule',
      label: '🗓 Xếp lịch vào giờ trống',
      kind: 'auto_schedule',
      payload: { taskIds: [...new Set(schedulableIds)].slice(0, 6) },
    });
  }
  actions.push(...openWebAction(snapshot, 'open_web'));

  return {
    kind: 'morning',
    title: 'Bản tin mở ngày',
    html: lines.join('\n'),
    urgentCount: activeUrgent.filter((i) => !i.completed).length,
    timelineCount: evalResult.timelineItems.length,
    priorityCount: evalResult.priorityQueue.length,
    shouldNotifyAuto: true,
    dedupeKey: `morning:${now.date}`,
    actions,
  };
}

export function buildUrgentAlert(snapshot: BriefingSnapshot): RenderedTelegramBriefing {
  const evalResult = evaluateBriefing(snapshot);
  const { now } = snapshot;
  const critical = evalResult.urgentItems.filter(
    (item) => item.completed || item.reason === 'overdue' || item.reason === 'due_today' || item.reason === 'slack_risk' || item.reason === 'exam_soon',
  );
  const autoTriggerable = evalResult.urgentItems.some(
    (item) => !item.completed && (item.reason === 'overdue' || item.minutesUntilDeadline <= 360 || item.reason === 'slack_risk'),
  );

  const lines: string[] = [
    `🚨 <b>CẢNH BÁO KHẨN CẤP · ${formatDateVi(now.date)}</b>`,
    '',
  ];
  if (critical.length) {
    for (const item of critical.slice(0, 4)) lines.push(formatUrgentLine(item));
    if (critical.length > 4) lines.push(`<i>…và +${critical.length - 4} đầu việc khác cần xử lý</i>`);
  } else {
    lines.push('🟢 <i>Tuyệt vời! Hiện không còn đầu việc quá hạn hay nguy cơ trễ hạn.</i>');
  }

  const actions: BriefingAction[] = [];
  for (const [idx, item] of critical.slice(0, 2).entries()) {
    const done = makeDoneAction(item, idx);
    if (done) actions.push(done);
  }
  const firstSchedulable = critical.find((item) => !item.completed && item.canAutoSchedule && item.unscheduledMinutes > 0);
  if (firstSchedulable) {
    actions.push({
      id: 'auto_schedule_urgent',
      label: '🗓 Tự xếp giờ xử lý ngay',
      kind: 'auto_schedule',
      payload: { taskIds: [firstSchedulable.id] },
    });
  }
  if (critical.some((i) => !i.completed)) {
    actions.push({
      id: 'snooze_urgent',
      label: '💤 Hoãn nhắc hôm nay',
      kind: 'snooze_urgent',
      payload: { date: now.date },
    });
  }
  actions.push(...openWebAction(snapshot, 'open_web'));

  const primary = critical[0];
  return {
    kind: 'urgent',
    title: 'Cảnh báo khẩn cấp',
    html: lines.join('\n'),
    urgentCount: critical.filter((i) => !i.completed).length,
    timelineCount: evalResult.timelineItems.length,
    priorityCount: 0,
    shouldNotifyAuto: autoTriggerable,
    dedupeKey: primary ? primary.dedupeKey : `urgent:none:${now.date}`,
    actions,
  };
}

export const DEFAULT_NUDGE_LEAD_MINUTES = 30;

export function findDueNudgeEntries(
  timelineItems: TimelineEntry[],
  nowMinute: number,
  leadMinutes = DEFAULT_NUDGE_LEAD_MINUTES,
): TimelineEntry[] {
  return timelineItems.filter((entry) => {
    if (entry.completed) return false;
    const minutesLeft = entry.start - nowMinute;
    return minutesLeft >= 0 && minutesLeft <= leadMinutes;
  });
}

export function buildPreSessionNudge(snapshot: BriefingSnapshot, targetEntry?: TimelineEntry): RenderedTelegramBriefing {
  const evalResult = evaluateBriefing(snapshot);
  const { now } = snapshot;
  const candidate = targetEntry
    ?? evalResult.timelineItems.find((entry) => !entry.completed && entry.start >= now.minute)
    ?? evalResult.timelineItems[0];

  const lines: string[] = [
    `🔔 <b>NHẮC TRƯỚC LỊCH · ${formatDateVi(now.date)}</b>`,
    '',
  ];
  const actions: BriefingAction[] = [];

  if (candidate) {
    const minutesBefore = candidate.start - now.minute;
    const timingText = minutesBefore > 0 ? `Bắt đầu sau <b>${minutesBefore} phút</b>` : 'Đã tới giờ bắt đầu';
    lines.push(
      `⏱ ${timingText} (<code>${formatClockMinute(candidate.start)}–${formatClockMinute(candidate.end)}</code>)`,
      `📌 <b>${escapeTelegramHtml(candidate.title)}</b> <i>(${escapeTelegramHtml(candidate.contextLabel)})</i>`,
    );
    if (candidate.restMinutes) {
      lines.push(`☕ Nghỉ sau buổi: <code>${formatDurationVi(candidate.restMinutes)}</code>`);
    }
    if (candidate.targetId && candidate.targetType && !candidate.completed) {
      const done = makeDoneAction({ itemType: candidate.targetType, id: candidate.targetId, title: candidate.title, completed: candidate.completed }, 0);
      if (done) actions.push(done);
    }
  } else {
    lines.push('🟢 <i>Hôm nay không còn công việc hay phiên học sắp tới lịch.</i>');
  }
  actions.push(...openWebAction(snapshot, 'open_web'));

  return {
    kind: 'nudge',
    title: 'Nhắc trước lịch',
    html: lines.join('\n'),
    urgentCount: 0,
    timelineCount: candidate ? 1 : 0,
    priorityCount: 0,
    shouldNotifyAuto: Boolean(candidate),
    dedupeKey: candidate ? candidate.dedupeKey : `nudge:none:${now.date}`,
    actions,
  };
}

export function buildEveningWrapUp(snapshot: BriefingSnapshot): RenderedTelegramBriefing {
  const evalResult = evaluateBriefing(snapshot);
  const { now } = snapshot;
  const unfinished = evalResult.unfinishedBlocksToday;
  const tomorrowHot = evalResult.tomorrowHotItems;

  const lines: string[] = [
    `🌙 <b>TỔNG KẾT BUỔI TỐI · ${formatDateVi(now.date)}</b>`,
    '',
  ];

  if (unfinished.length) {
    lines.push(`📌 <b>PHIÊN HÔM NAY CHƯA ĐÁNH DẤU XONG (${unfinished.length})</b>`);
    for (const entry of unfinished.slice(0, 3)) lines.push(formatTimelineLine(entry));
    if (unfinished.length > 3) lines.push(`<i>…và +${unfinished.length - 3} phiên khác</i>`);
    lines.push('');
  } else {
    lines.push('✅ <b>Các phiên đã xếp hôm nay đều ổn định.</b>', '');
  }

  if (tomorrowHot.length) {
    lines.push(`⏳ <b>CẦN CHÚ Ý TRONG 48 GIỜ TỚI (${tomorrowHot.length})</b>`);
    for (const item of tomorrowHot.slice(0, 3)) lines.push(formatUrgentLine(item));
    if (tomorrowHot.length > 3) lines.push(`<i>…và +${tomorrowHot.length - 3} đầu việc khác</i>`);
  } else {
    lines.push('🟢 <i>Ngày mai chưa có hạn gấp — ngủ ngon nhé!</i>');
  }

  const actions: BriefingAction[] = [];
  const firstUnfinished = unfinished.find((entry) => entry.targetId && entry.targetType);
  if (firstUnfinished?.targetId && firstUnfinished.targetType) {
    const done = makeDoneAction(
      { itemType: firstUnfinished.targetType, id: firstUnfinished.targetId, title: firstUnfinished.title, completed: firstUnfinished.completed },
      0,
    );
    if (done) actions.push(done);
  }
  const rescheduleIds = unfinished
    .filter((entry) => entry.source === 'task_block' && entry.targetId)
    .map((entry) => entry.id);
  if (rescheduleIds.length) {
    actions.push({
      id: 'reschedule_tomorrow',
      label: '⏭ Xếp lại phiên chưa xong từ ngày mai',
      kind: 'reschedule_tomorrow',
      payload: { blockIds: rescheduleIds.slice(0, 5), from: shiftCalendarDate(now.date, 1) },
    });
  }
  actions.push(...openWebAction(snapshot, 'open_web'));

  return {
    kind: 'evening',
    title: 'Tổng kết buổi tối',
    html: lines.join('\n'),
    urgentCount: tomorrowHot.length,
    timelineCount: unfinished.length,
    priorityCount: 0,
    shouldNotifyAuto: unfinished.length > 0 || tomorrowHot.length > 0,
    dedupeKey: `evening:${now.date}`,
    actions,
  };
}

export function buildBriefingForKind(
  snapshot: BriefingSnapshot,
  kind: TelegramScenarioKind,
  targetEntry?: TimelineEntry,
): RenderedTelegramBriefing {
  switch (kind) {
    case 'morning':
      return buildMorningBriefing(snapshot);
    case 'urgent':
      return buildUrgentAlert(snapshot);
    case 'nudge':
      return buildPreSessionNudge(snapshot, targetEntry);
    case 'evening':
      return buildEveningWrapUp(snapshot);
  }
}
