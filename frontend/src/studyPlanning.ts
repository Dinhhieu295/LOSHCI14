import type { Assignment, AvailabilityWindow, CalendarSleepSchedule, CalendarTime, Course, CourseGradeComponent, CourseSession, Exam, ScheduleItem, SleepHours, SleepTime, StudyPreference } from './api';
import { parseTimeRange, timeLabel } from './clock';

export { parseTimeRange, timeLabel } from './clock';

const gradeScale = [
  { minimum: 9, grade: 'A+', points: 4 },
  { minimum: 8.5, grade: 'A', points: 4 },
  { minimum: 8, grade: 'B+', points: 3.5 },
  { minimum: 7, grade: 'B', points: 3 },
  { minimum: 6.5, grade: 'C+', points: 2.5 },
  { minimum: 5.5, grade: 'C', points: 2 },
  { minimum: 5, grade: 'D+', points: 1.5 },
  { minimum: 4, grade: 'D', points: 1 },
  { minimum: 0, grade: 'F', points: 0 },
];

export function calculateCourseScore(components: CourseGradeComponent[]) {
  if (components.length === 0) return null;
  const totalWeight = components.reduce((sum, { weight }) => sum + weight, 0);
  if (Math.abs(totalWeight - 100) >= 0.000001 || components.some(({ score10, weight }) =>
    !(weight >= 0 && weight <= 100) || (weight > 0 && (score10 == null || !(score10 >= 0 && score10 <= 10))),
  )) return null;
  const weightedSum = components.reduce((sum, { score10, weight }) => sum + (weight > 0 ? (score10 ?? 0) * weight : 0), 0);
  return Math.round(weightedSum + 1e-8) / 100;
}

function courseGradeBand(score: number | null) {
  return score != null && score >= 0 && score <= 10 ? gradeScale.find((band) => score >= band.minimum) : undefined;
}

export function courseLetterGrade(score: number | null) {
  return courseGradeBand(score)?.grade ?? null;
}

export function calculateGpa(courses: Course[]) {
  let credits = 0;
  let weighted = 0;
  for (const course of courses) {
    const points = courseGradeBand(course.score10)?.points;
    if (points === undefined || course.credits == null || course.credits <= 0) continue;
    credits += course.credits;
    weighted += course.credits * points;
  }
  return { value: credits > 0 ? weighted / credits : null, credits };
}

export const weekdays = ['Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy', 'Chủ nhật'];

export const defaultAvailability: AvailabilityWindow[] = weekdays.map((_, index) => ({
  weekday: index + 1, start: '07:00', end: '22:00',
}));
export const allDayAvailability = defaultAvailability.map(({ weekday }) => ({ weekday, start: '00:00', end: '24:00' }));

type Range = [number, number];

function minuteOf(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function sleepBounds(value: SleepTime) {
  if (typeof value !== 'string' && value.mode === 'range') return [minuteOf(value.start), minuteOf(value.end)] as const;
  const minute = minuteOf(typeof value === 'string' ? value : value.time);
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
  const weekday = new Date(date + 'T12:00:00').getDay();
  const hours = (weekday === 0 || weekday === 6) && sleep.weekend ? sleep.weekend : sleep.weekday;
  const awake = calendarAwakeWindow(hours);
  const afterWake = sleep.afterWakeMinutes ?? 0;
  const length = awake.length - afterWake - (sleep.beforeSleepMinutes ?? 0);
  if (length <= 0) return [{ date, start: 0, end: 1440 }];
  const start = (awake.start + afterWake) % 1440;
  const end = start + length;
  if (end > 1440) return [{ date, start: end - 1440, end: start }];
  return [{ date, start: 0, end: start }, { date, start: end, end: 1440 }].filter(({ start, end }) => start < end);
}

export function localDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function localDateTimeParts(value: string) {
  const instant = value.includes('T') ? new Date(value) : undefined;
  return instant && Number.isFinite(instant.getTime())
    ? { date: localDate(instant), time: timeLabel(instant.getHours() * 60 + instant.getMinutes()) }
    : { date: value.slice(0, 10), time: '' };
}

export function dateWithOptionalTime(date: string, time: string) {
  return date && time ? new Date(`${date}T${time}:00`).toISOString() : date;
}

export function dateLabel(date: string) {
  return new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit' });
}

export function compareAssignmentDeadlines(a: Assignment, b: Assignment) {
  return (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999');
}

export interface FreeDay {
  date: string;
  available: boolean;
  slots: Range[];
}

export function getFreeDays(
  now: Date,
  availability: AvailabilityWindow[],
  sessions: CourseSession[],
  schedule: ScheduleItem[],
  { startOn = now, blocked = [] }: { startOn?: Date; blocked?: CalendarTime[] } = {},
): FreeDay[] {
  const today = localDate(now);
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(startOn.getFullYear(), startOn.getMonth(), startOn.getDate() + index, 12);
    const date = localDate(day);
    const weekday = ((day.getDay() + 6) % 7) + 1;
    const windows = availability.filter((entry) => entry.weekday === weekday)
      .map((window) => parseTimeRange(`${window.start} - ${window.end}`))
      .filter((range): range is Range => range !== null).sort(([left], [right]) => left - right);
    if (!windows.length) return { date, available: false, slots: [] };
    if (date < today) return { date, available: true, slots: [] };

    const busy = [
      ...sessions.filter((session) => session.weekday === weekday)
        .map((session) => parseTimeRange(`${session.startTime} - ${session.endTime}`)),
      ...schedule.filter((item) => item.date === date).map((item) => parseTimeRange(item.time)),
      ...blocked.filter((item) => item.date === date).map((item): Range => [item.start, item.end]),
    ].filter((entry): entry is Range => entry !== null).sort(([left], [right]) => left - right);
    const slots: Range[] = [];
    const currentMinute = date === today ? Math.ceil((now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60) / 5) * 5 : 0;
    for (const [start, end] of windows) {
      let cursor = Math.max(start, currentMinute);
      for (const [busyStart, busyEnd] of busy) {
        const gapEnd = Math.min(busyStart, end);
        if (cursor < gapEnd) slots.push([cursor, gapEnd]);
        cursor = Math.max(cursor, busyEnd);
        if (cursor >= end) break;
      }
      if (cursor < end) slots.push([cursor, end]);
    }
    return { date, available: true, slots };
  });
}

export function recommendStudy(
  courses: Course[],
  assignments: Assignment[],
  exams: Exam[],
  days: FreeDay[],
  feedback: Record<string, StudyPreference>,
) {
  const today = days[0]?.date ?? '';
  const lastDay = days[days.length - 1]?.date ?? today;
  const candidates = courses.filter((course) => course.status === 'Active').map((course) => {
    const nextAssignment = assignments.filter((item) => item.deadline && item.courseId === course.id && item.status !== 'Completed')
      .sort(compareAssignmentDeadlines)[0];
    const nextExam = exams.filter((item) => item.courseId === course.id && item.date.slice(0, 10) >= today)
      .sort((a, b) => a.date.localeCompare(b.date))[0];
    const reasons: string[] = [];
    let priority = Math.round((100 - course.progress) / 5);
    const assignmentDate = nextAssignment?.deadline?.slice(0, 10);
    const examDate = nextExam?.date.slice(0, 10);
    const upcomingAssignment = nextAssignment && assignmentDate && assignmentDate <= lastDay;
    const upcomingExam = nextExam && examDate && examDate <= lastDay;
    if (upcomingAssignment) {
      const overdue = assignmentDate < today;
      priority += overdue ? 45 : 30;
      reasons.push(overdue ? 'Có bài tập quá hạn' : `Bài tập đến hạn ${dateLabel(assignmentDate)}`);
    }
    if (upcomingExam) {
      priority += 30 + Math.round((100 - nextExam.prepProgress) / 10);
      reasons.push(`Kỳ thi ${dateLabel(nextExam.date)} · ôn tập ${nextExam.prepProgress}%`);
    }
    if (!reasons.length) reasons.push(`Tiến độ môn ${course.progress}%`);
    const preference = feedback[course.id];
    if (preference) {
      priority += preference === 'more' ? 40 : -40;
      reasons.push(preference === 'more' ? 'Bạn muốn học thêm môn này' : 'Bạn muốn giảm thời lượng môn này');
    }
    const minutes = preference === 'more' ? 100 : preference === 'less' ? 30 : 60;
    const due = [upcomingAssignment ? assignmentDate : undefined, upcomingExam ? examDate : undefined]
      .filter((value): value is string => Boolean(value)).sort()[0];
    return { course, priority, due, reasons, minutes, blocks: [] as { date: string; start: number; end: number }[] };
  }).sort((a, b) => b.priority - a.priority || (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.course.name.localeCompare(b.course.name, 'vi'));

  const remaining = days.flatMap((day) => day.slots.map(([start, end]) => ({ date: day.date, start, end })));
  for (const candidate of candidates) {
    let minutes = candidate.minutes;
    for (const slot of remaining) {
      if (minutes < 25) break;
      if (slot.end - slot.start < 25) continue;
      const length = Math.min(slot.end - slot.start, 90, minutes);
      candidate.blocks.push({ date: slot.date, start: slot.start, end: slot.start + length });
      slot.start += length;
      minutes -= length;
    }
  }
  return candidates;
}
