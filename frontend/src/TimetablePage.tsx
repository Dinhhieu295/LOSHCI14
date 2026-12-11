import { useEffect, useMemo, useRef, useState, type CSSProperties, type Dispatch, type SetStateAction } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Flag, GripVertical, Lightbulb, Plus, SlidersHorizontal } from 'lucide-react';
import {
  api, type Assignment, type AvailabilityWindow, type CalendarBlockUpdate, type CalendarPreferenceSettings, type CalendarSuggestion, type CalendarTaskBlock, type CalendarTaskInput, type CalendarTime, type Course,
  type CourseSession, type Exam, type NoticeHandler, type PlanningSettings, type Project, type ProjectTask, type ScheduleItem,
} from './api';
import { CalendarDialog, PersonalEventEditor, TaskSlotEditor, type PersonalDraft } from './CalendarEditors';
import CalendarAvailability from './CalendarAvailability';
import AssignmentEditor from './AssignmentEditor';
import ProjectTaskEditor from './ProjectTaskEditor';
import { allDayAvailability, calendarSleepTimes, dateLabel, defaultAvailability, getFreeDays, localDate, parseTimeRange, timeLabel, weekdays } from './studyPlanning';
import {
  buildQueue, calendarRestTimes, collectWork, dateOf, datesFrom, durationMinutes, fixedCalendarEntries, fixedTaskTimes, layoutDay, occupiedMinutes, overlaps, plannedBounds, queueSessionMinutes, roundTime,
  shiftDate, startOfWeek, stepMinutes, timedExamEntries, undone, weekdayOf, workCategoryLabels,
  type CalendarEntry, type QueueItem, type WorkItem,
} from './taskCalendar';
import { useCalendarDrag, type DragSource, type DragTarget } from './useCalendarDrag';
import './planning.css';
import './timetable.css';

interface Props {
  courses: Course[];
  sessions: CourseSession[];
  schedule: ScheduleItem[];
  projects: Project[];
  tasksByProject: Record<string, ProjectTask[]>;
  personalTasks: ProjectTask[];
  assignments: Assignment[];
  exams: Exam[];
  setSchedule: Dispatch<SetStateAction<ScheduleItem[]>>;
  planningRevision: number;
  weekDate: string | null;
  onWeekChange: (date: string | null) => void;
  showAvailability: boolean;
  onAvailabilityChange: (value: boolean) => void;
  onEditPreferences: () => void;
  onNotice: NoticeHandler;
  onOpenCourse: (courseId?: string) => void;
  onOpenTask: (projectId: string | null, taskId: string) => void;
  onOpenAssignment: (assignment: Assignment) => void;
  onOpenExam: (exam: Exam) => void;
  onAssignmentUpdated: (assignment: Assignment) => void;
  onTaskUpdated: (task: ProjectTask) => void;
}

type Editor =
  | { kind: 'task'; taskId: string; initial: CalendarTime; block?: CalendarTaskBlock; draftId?: string }
  | { kind: 'work'; taskId: string }
  | { kind: 'personal'; event?: ScheduleItem }
  | { kind: 'deadlines'; date: string };
type DeadlineItem = { id: string; title: string; context: string; completed?: boolean; work?: WorkItem; exam?: Exam };

const pixelsPerHour = 48;
const pixelsPerMinute = pixelsPerHour / 60;
const topMinute = 0;
const bottomMinute = 24 * 60;
const ticks = Array.from({ length: bottomMinute / 60 }, (_, index) => index * 60);
const workRoute = '/calendar/task-blocks';
const queuePreference = 'lifeos_calendar_queue_collapsed';
const periodLabel = (slot: CalendarTime) => `${timeLabel(slot.start)}–${timeLabel(slot.end)}`;
const shortDate = (date: string) => `${date.slice(8)}/${date.slice(5, 7)}`;
const minutesLabel = (minutes: number) => minutes < 60 ? `${minutes} phút` :
  `${Math.floor(minutes / 60)} giờ${minutes % 60 ? ` ${minutes % 60} phút` : ''}`;

function queueStatus({ task, remaining, hasScheduledTime }: QueueItem) {
  if (remaining === null) return 'Chưa có ước tính';
  if (remaining > 0) return `Còn ${minutesLabel(remaining)} chưa xếp`;
  if (!hasScheduledTime) return 'Đã đủ thời lượng';
  return durationMinutes(task.estimate) ? 'Đã xếp đủ giờ' : 'Đã xếp giờ';
}

export default function TimetablePage({ courses, sessions, schedule, projects, tasksByProject, personalTasks, assignments, exams, setSchedule, onNotice,
  onOpenCourse, onOpenTask, onOpenAssignment, onOpenExam, onAssignmentUpdated, onTaskUpdated,
  weekDate, onWeekChange, showAvailability, onAvailabilityChange, onEditPreferences, planningRevision }: Props) {
  const [now, setNow] = useState(() => new Date());
  const today = localDate(now);
  const week = useMemo(() => startOfWeek(dateOf(weekDate ?? today)), [weekDate, today]);
  const [fourWeeks, setFourWeeks] = useState(false);
  const [jumpDay, setJumpDay] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<CalendarTaskBlock[] | null>(null);
  const [availability, setAvailability] = useState<AvailabilityWindow[] | null>(null);
  const [preferences, setPreferences] = useState<CalendarPreferenceSettings | null>(null);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [preview, setPreview] = useState<CalendarTaskBlock[] | null>(null);
  const [suggestionDailyMinutes, setSuggestionDailyMinutes] = useState<number>();
  const [dependencyWarning, setDependencyWarning] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  const [queueCollapsed, setQueueCollapsed] = useState(() => localStorage.getItem(queuePreference) === 'true');
  const [busy, setBusy] = useState(false);
  const [operationError, setOperationError] = useState('');
  const pending = useRef(false);
  const draftSequence = useRef(0);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([api<CalendarTaskBlock[]>(workRoute), api<PlanningSettings>('/planning'), api<CalendarPreferenceSettings | null>('/calendar/preferences')])
      .then(([saved, settings, habits]) => {
        if (!active) return;
        setBlocks(saved);
        setAvailability(settings.availability);
        setPreferences(habits);
        setLoadError('');
      }).catch((error) => {
        if (active) setLoadError(error instanceof Error ? error.message : 'Không tải được phiên làm việc.');
      });
    return () => { active = false; };
  }, [attempt, planningRevision]);

  const work = useMemo(() => collectWork(projects, tasksByProject, personalTasks, assignments, courses),
    [projects, tasksByProject, personalTasks, assignments, courses]);
  const tasks = useMemo(() => new Map(work.map((item) => [item.task.id, item])), [work]);
  const activeExams = useMemo(() => exams.filter((exam) =>
    !exam.courseId || courses.some((course) => course.id === exam.courseId && course.status === 'Active')), [exams, courses]);
  const timedExams = useMemo(() => timedExamEntries(activeExams), [activeExams]);
  const deadlines = useMemo(() => {
    const grouped = new Map<string, DeadlineItem[]>();
    for (const item of work) {
      if (!item.task.dueDate || item.task.fixedSlot) continue;
      const day = grouped.get(item.task.dueDate) ?? [];
      day.push({ id: item.task.id, title: item.task.title, context: item.group.title, completed: !undone(item.task), work: item });
      grouped.set(item.task.dueDate, day);
    }
    for (const exam of activeExams) {
      if (exam.date.includes('T')) continue;
      const day = grouped.get(exam.date) ?? [];
      day.push({ id: exam.id, title: exam.title, context: 'Kỳ thi', exam });
      grouped.set(exam.date, day);
    }
    for (const day of grouped.values()) {
      day.sort((a, b) => Number(Boolean(a.completed)) - Number(Boolean(b.completed)) || a.title.localeCompare(b.title, 'vi'));
    }
    return grouped;
  }, [work, activeExams]);
  const days = useMemo(() => datesFrom(week), [week]);
  const fixed = useMemo(() => fixedCalendarEntries(days, courses, sessions, schedule, personalTasks, activeExams),
    [days, courses, sessions, schedule, personalTasks, activeExams]);
  const appointments = useMemo(() => fixedTaskTimes(personalTasks, days), [personalTasks, days]);
  const taskEntries: CalendarEntry[] = (blocks ?? []).filter((block) => days.includes(block.date)).flatMap((block) => {
    const task = tasks.get(block.taskId)?.task;
    return task ? [{ ...block, kind: 'task', title: task.title, done: !undone(task) }] : [];
  });
  const suggestions: CalendarEntry[] = (preview ?? []).map((block) => ({
    ...block, kind: 'suggestion', title: tasks.get(block.taskId)?.task.title ?? '', done: false,
  }));
  const entries = [...fixed, ...taskEntries, ...suggestions.filter((block) => days.includes(block.date))];
  const queue = buildQueue(work, [...(blocks ?? []), ...(preview ?? [])], now);
  const standaloneCategories = (['employment', 'personal'] as const)
    .filter((category) => personalTasks.some((task) => (task.category ?? 'personal') === category));
  const visibleQueue = queue.filter((item) => !projectFilter ||
    (item.assignment ? 'assignments' : item.group.id ?? item.task.category ?? 'personal') === projectFilter);
  const needsTime = visibleQueue.filter((item) => item.remaining !== 0);
  const previewDays = new Map<string, number>();
  for (const block of preview ?? []) {
    previewDays.set(block.date, (previewDays.get(block.date) ?? 0) + block.end - block.start);
  }
  const previewFixed = fixedCalendarEntries([...previewDays.keys()], courses, sessions, schedule, personalTasks, activeExams);
  const booked = [...(blocks ?? []), ...previewFixed];
  let extraMinutes = 0;
  if (suggestionDailyMinutes !== undefined) {
    for (const [date, minutes] of previewDays) {
      const dailyRoom = Math.max(0, suggestionDailyMinutes - occupiedMinutes(booked.filter((item) => item.date === date)));
      extraMinutes += Math.max(0, minutes - dailyRoom);
    }
  }
  const remainingMinutes = preview ? visibleQueue.reduce((total, item) => total + (item.remaining ?? 0), 0) : 0;
  const maxSessionMinutes = preferences?.sessionMinutes ?? 90;
  const suggestionWarning = [
    extraMinutes > 0 && `Vượt tổng thời gian mỗi ngày ${minutesLabel(extraMinutes)}`,
    remainingMinutes > 0 && `Còn ${minutesLabel(remainingMinutes)} chưa xếp được`,
    preview && dependencyWarning,
  ].filter(Boolean).join(' · ');
  const activeIds = new Set(courses.filter((course) => course.status === 'Active').map((course) => course.id));
  const activeSessions = sessions.filter((session) => activeIds.has(session.courseId));
  const restRanges = calendarRestTimes(days, activeSessions, personalTasks);
  const hasDeadlines = days.some((date) => deadlines.has(date));
  const malformed = schedule.filter((entry) => days.includes(entry.date) && !parseTimeRange(entry.time));

  const reportError = (message: string) => {
    setOperationError(message);
    onNotice({ type: 'error', message });
  };
  const run = async (message: string | (() => string) | null, action: () => Promise<void>) => {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setOperationError('');
    try {
      await action();
      if (message) onNotice({ type: 'success', message: typeof message === 'function' ? message() : message });
      return true;
    } catch (error) {
      reportError(error instanceof Error ? error.message : 'Không lưu được thay đổi.');
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const conflictFor = (target: CalendarTime, ignoreId?: string, fixedOnly = false) =>
    [...fixedCalendarEntries([target.date], courses, sessions, schedule, personalTasks, activeExams),
      ...(fixedOnly ? [] : calendarRestTimes([target.date], activeSessions, personalTasks)),
      ...(fixedOnly ? [] : [...(blocks ?? []), ...(preview ?? [])].map((block) => ({
      ...block, title: tasks.get(block.taskId)?.task.title ?? 'phiên làm việc đã xếp',
    })))].find((entry) => entry.id !== ignoreId && overlaps(entry, target))?.title;

  const saveBlocks = async (incoming: CalendarTaskInput[]) => {
    const saved = await api<CalendarTaskBlock[]>(workRoute, { method: 'POST', body: JSON.stringify({ blocks: incoming }) });
    setBlocks((existing) => [...(existing ?? []), ...saved]);
    setPreview(null);
    setDependencyWarning('');
  };
  const saveTaskTime = async (target: CalendarTime, taskId: string, block?: CalendarTaskBlock, draftId?: string) => {
    if (!blocks || pending.current) return false;
    const conflict = block ? undefined : conflictFor(target, draftId);
    if (conflict) {
      reportError(`Trùng giờ với “${conflict}”. Hãy chọn giờ khác.`);
      return false;
    }
    const input = { ...target, taskId, ...(tasks.get(taskId)?.assignment ? { assignment: true as const } : {}) };
    if (preview && !block) {
      if (!draftId && preview.length >= 100) {
        reportError('Lưu bản xem trước trước khi xếp thêm phiên.');
        return false;
      }
      const next = { ...input, id: draftId ?? `draft-${++draftSequence.current}` };
      setPreview((previous) => draftId
        ? (previous ?? []).map((item) => item.id === draftId ? next : item)
        : [...(previous ?? []), next]);
      setOperationError('');
      if (!days.includes(target.date)) onWeekChange(localDate(startOfWeek(dateOf(target.date))));
      return true;
    }
    let trimmed = 0;
    const success = await run(() => !block ? 'Đã thêm phiên làm việc vào lịch.'
      : trimmed ? `Đã lưu phiên và trừ ${minutesLabel(trimmed)} từ các phiên sau.` : 'Đã lưu phiên làm việc.', async () => {
      if (!block) return saveBlocks([input]);
      const { trimmedBlocks = [], removedBlockIds = [], trimmedMinutes = 0, ...saved } =
        await api<CalendarBlockUpdate>(`${workRoute}/${block.id}`, {
          method: 'PATCH', body: JSON.stringify({ ...target, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        });
      trimmed = trimmedMinutes;
      const updated = new Map([saved, ...trimmedBlocks].map((item) => [item.id, item]));
      const removed = new Set(removedBlockIds);
      setBlocks((existing) => existing?.filter((item) => !removed.has(item.id)).map((item) => updated.get(item.id) ?? item) ?? null);
    });
    if (success && !days.includes(target.date)) onWeekChange(localDate(startOfWeek(dateOf(target.date))));
    return success;
  };
  const returnToQueue = async (block: CalendarTaskBlock) => {
    const success = await run('Đã bỏ phiên khỏi lịch. Công việc vẫn còn trong dự án.', async () => {
      await api<void>(`${workRoute}/${block.id}`, { method: 'DELETE' });
      setBlocks((existing) => existing?.filter((item) => item.id !== block.id) ?? null);
    });
    if (success) setEditor(null);
  };
  const returnDraft = (id: string) => {
    setPreview((existing) => {
      const remaining = existing?.filter((item) => item.id !== id);
      return remaining?.length ? remaining : null;
    });
    setOperationError('');
    setEditor(null);
  };

  const onDrop = (source: DragSource, target: DragTarget) => {
    if (target.kind === 'queue') {
      if (source.block) void returnToQueue(source.block);
      if (source.draftId) returnDraft(source.draftId);
      return;
    }
    const start = Math.max(0, Math.round(target.minute / stepMinutes) * stepMinutes);
    const end = start + source.duration;
    if (end > 1440) {
      reportError('Phiên làm việc vượt quá cuối ngày. Hãy chọn giờ sớm hơn.');
      return;
    }
    if (source.block && source.block.date === target.date && source.block.start === start) return;
    void saveTaskTime({ date: target.date, start, end }, source.taskId, source.block, source.draftId);
  };

  const { viewport, handle, drag } = useCalendarDrag(onDrop, topMinute, pixelsPerMinute);

  const toggleQueue = () => {
    const collapsed = !queueCollapsed;
    setQueueCollapsed(collapsed);
    localStorage.setItem(queuePreference, String(collapsed));
  };

  useEffect(() => {
    const element = viewport.current;
    const visible = jumpDay && days.includes(jumpDay) ? jumpDay : today;
    const currentDay = element?.querySelector<HTMLElement>(`[data-calendar-date="${visible}"]`);
    if (element) element.scrollLeft = currentDay ? currentDay.offsetLeft - 50 : 0;
  }, [days, today, jumpDay, fourWeeks, viewport]);

  const suggest = () => {
    if (!blocks || !needsTime.length) return;
    void run(null, async () => {
      const result = await api<CalendarSuggestion>(`${workRoute}/suggest`, {
        method: 'POST', body: JSON.stringify({
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          taskIds: needsTime.slice(0, 500).map((item) => item.task.id),
        }),
      });
      const { blocks: proposed, dailyMinutes, blockedByDependencies } = result;
      const suggestions = proposed.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
      const blocked = blockedByDependencies?.[0];
      const title = blocked && tasks.get(blocked.taskId)?.task.title;
      const prerequisites = blocked?.dependencyIds.flatMap((id) => {
        const name = tasks.get(id)?.task.title;
        return name ? [`“${name}”`] : [];
      });
      const warning = title && prerequisites?.length ? `Chưa xếp được “${title}” sau ${prerequisites.join(', ')}` : '';
      setDependencyWarning(warning);
      const first = suggestions[0];
      if (!first) {
        onNotice({ type: 'info', message: warning ? `${warning}.` : 'Không tìm được phiên phù hợp. Hãy kiểm tra hạn nộp và khung giờ rảnh.' });
        return;
      }
      if (!fourWeeks && !days.includes(first.date)) jumpToDate(first.date);
      setSuggestionDailyMinutes(dailyMinutes);
      setPreview(suggestions.map((block) => ({ ...block, id: `draft-${++draftSequence.current}` })));
    });
  };

  const selectSlot = (item: QueueItem) => {
    const planned = item.task.plannedSlot;
    const date = planned?.date ?? (days.includes(today) ? today : days[0]);
    const bounds = plannedBounds(item.task);
    const duration = Math.min(queueSessionMinutes(item), maxSessionMinutes,
      Math.max(stepMinutes, (bounds.end ?? 1440) - (bounds.start ?? 0)));
    const defaultStart = date === today ? Math.max(420, roundTime(now.getHours() * 60 + now.getMinutes())) : 540;
    const start = Math.min(1440 - duration, Math.max(0, bounds.start ?? Math.min(defaultStart, (bounds.end ?? 1440) - duration)));
    setOperationError('');
    setEditor({ kind: 'task', taskId: item.task.id, initial: { date, start, end: start + duration } });
  };
  const openEntry = (entry: CalendarEntry) => {
    setOperationError('');
    if (entry.kind === 'course') onOpenCourse(entry.courseId);
    if (entry.kind === 'exam') onOpenExam(entry.exam);
    if (entry.kind === 'personal') setEditor({ kind: 'personal', event: entry.event });
    if (entry.kind === 'fixed-task') onOpenTask(null, entry.taskId);
    if (entry.kind === 'task') setEditor({ kind: 'task', taskId: entry.taskId, block: entry, initial: entry });
    if (entry.kind === 'suggestion') setEditor({ kind: 'task', taskId: entry.taskId, draftId: entry.id, initial: entry });
  };
  const savePersonal = async (draft: PersonalDraft, id?: string) => {
    if (await run(id ? 'Đã cập nhật sự kiện.' : 'Đã thêm sự kiện.', async () => {
      const saved = await api<ScheduleItem>(id ? `/study/schedule/${id}` : '/study/schedule', {
        method: id ? 'PATCH' : 'POST', body: JSON.stringify(draft),
      });
      setSchedule((existing) => id ? existing.map((item) => item.id === id ? saved : item) : [...existing, saved]);
      setAttempt((value) => value + 1);
      setPreview(null);
      setDependencyWarning('');
    })) {
      setEditor(null);
      if (!days.includes(draft.date)) onWeekChange(localDate(startOfWeek(dateOf(draft.date))));
    }
  };
  const deletePersonal = async (id: string) => {
    if (await run('Đã xóa sự kiện.', async () => {
      await api<void>(`/study/schedule/${id}`, { method: 'DELETE' });
      setSchedule((existing) => existing.filter((item) => item.id !== id));
    })) setEditor(null);
  };
  const editTask = editor?.kind === 'task' ? tasks.get(editor.taskId) : undefined;
  const editWork = editor?.kind === 'work' ? tasks.get(editor.taskId) : undefined;
  const workProjectId = editWork?.group.id;
  const editableTasks = workProjectId ? tasksByProject[workProjectId] : personalTasks;
  const editableTask = editableTasks?.find((task) => task.id === editWork?.task.id);
  const finishWorkEdit = (message: string, scheduleChanged: boolean) => {
    setEditor(null);
    if (preview && scheduleChanged) {
      setPreview(null);
      setDependencyWarning('');
      onNotice({ type: 'success', message: `${message} Hãy tạo lại lịch gợi ý dựa trên thông tin vừa lưu.` });
    } else onNotice(message);
  };
  const moveWeek = (next: Date | null) => {
    onWeekChange(next ? localDate(startOfWeek(next)) : null);
    setOperationError('');
  };
  const jumpToDate = (date: string) => {
    if (!date || !Number.isFinite(dateOf(date).getTime())) return;
    setJumpDay(date);
    setFourWeeks(false);
    moveWeek(dateOf(date));
  };
  const openDeadline = ({ work: item, exam }: DeadlineItem) => {
    if (exam) onOpenExam(exam);
    else if (item?.assignment) onOpenAssignment(item.assignment);
    else if (item) onOpenTask(item.group.id, item.task.id);
  };
  const saveAvailability = (windows: AvailabilityWindow[]) => run('Đã lưu khung giờ rảnh.', async () => {
    await api<void>('/planning/availability', { method: 'PUT', body: JSON.stringify({ windows }) });
    setAvailability(windows);
  });
  const endDate = localDate(shiftDate(week, fourWeeks ? 27 : 6));

  return (
    <div className="planning-page calendar-page">
      <header className="planning-heading calendar-heading">
        <div><h1>Lịch trình</h1>{!fourWeeks && <p>Lịch học tự cập nhật. Kéo việc từ hàng đợi để xếp giờ.</p>}</div>
        <div className="planning-actions">
          {!fourWeeks && <button type="button" className="soft-button" disabled={busy} onClick={() => {
            setOperationError(''); setEditor({ kind: 'personal' });
          }}><Plus size={16} /> Thêm sự kiện</button>}
          {preview ? <>
            <button disabled={busy} type="button" className="primary-button"
              onClick={() => void run('Đã lưu các phiên được gợi ý.', () => saveBlocks(preview))}>Lưu lịch gợi ý</button>
            <button disabled={busy} type="button" className="soft-button" onClick={() => {
              setPreview(null);
              setOperationError('');
            }}>Bỏ gợi ý</button>
          </> : <button type="button" className="primary-button" disabled={!blocks || !!loadError || busy || !needsTime.length} onClick={suggest}>
            <Lightbulb size={16} /> Gợi ý xếp lịch
          </button>}
        </div>
      </header>

      <div className="calendar-toolbar">
        <div className="planning-actions">
          <button className="soft-button calendar-arrow" type="button" aria-label={fourWeeks ? '4 tuần trước' : 'Tuần trước'}
            onClick={() => { setJumpDay(null); moveWeek(shiftDate(week, fourWeeks ? -28 : -7)); }}><ChevronLeft size={16} /></button>
          <strong aria-live="polite">{shortDate(days[0])} – {shortDate(endDate)}</strong>
          <button className="soft-button calendar-arrow" type="button" aria-label={fourWeeks ? '4 tuần sau' : 'Tuần sau'}
            onClick={() => { setJumpDay(null); moveWeek(shiftDate(week, fourWeeks ? 28 : 7)); }}><ChevronRight size={16} /></button>
          <button className="soft-button" type="button" onClick={() => { setJumpDay(today); moveWeek(null); }}>Hôm nay</button>
        </div>
        <div className="planning-actions calendar-views">
          <label className="calendar-jump">
            <span>Chọn tuần</span>
            <input type="date" aria-label="Chọn ngày để mở tuần" value={jumpDay && days.includes(jumpDay) ? jumpDay : days[0]}
              onChange={(event) => jumpToDate(event.target.value)} />
          </label>
          <button type="button" className="soft-button" aria-pressed={fourWeeks} onClick={() => setFourWeeks((value) => !value)}>
            {fourWeeks ? 'Xem tuần' : 'Xem 4 tuần'}
          </button>
          <details className="calendar-options">
            <summary className="soft-button" aria-label="Tùy chọn lịch"><SlidersHorizontal size={15} /><span>Tùy chọn lịch</span></summary>
            <div className="panel">
              <button className="soft-button" type="button" onClick={() => onOpenCourse()}>Quản lý lịch học</button>
              <button className="soft-button" type="button" onClick={() => { setEditor(null); onAvailabilityChange(true); }}>Khung giờ rảnh</button>
              <button className="soft-button" type="button" disabled={busy || !!preview} onClick={onEditPreferences}>Thói quen xếp lịch</button>
            </div>
          </details>
        </div>
      </div>
      {loadError ? <div className="panel planning-panel">
        <p role="alert">{loadError}</p>
        <button className="soft-button" onClick={() => setAttempt((value) => value + 1)}>Tải lại phiên làm việc</button>
      </div> : !blocks && <p role="status">Đang tải phiên làm việc…</p>}

      {suggestionWarning && <p className="calendar-suggestion-warning" role="status">{suggestionWarning}</p>}
      {operationError && !editor && <p className="form-error calendar-error" role="alert">{operationError}</p>}

      {fourWeeks ? (
        <CalendarWeeks start={week} today={today} deadlines={deadlines} sessions={activeSessions}
          appointments={[...fixedTaskTimes(personalTasks, datesFrom(week, 28)), ...timedExams]} blocks={blocks ?? []}
          suggestions={preview ?? []} onChoose={jumpToDate} />
      ) : <div className="calendar-layout" data-queue-collapsed={queueCollapsed || undefined}>
        <aside data-calendar-queue className={`panel calendar-queue${drag?.block || drag?.draftId ? ' calendar-drop-ready' : ''}`} aria-label="Hàng đợi công việc">
          <div className="calendar-queue-head">
            <h2>Hàng đợi <span>{blocks ? visibleQueue.length : '—'}</span></h2>
            <button type="button" className="soft-button calendar-queue-toggle"
              aria-label={queueCollapsed ? 'Mở hàng đợi' : 'Thu gọn hàng đợi'}
              aria-expanded={!queueCollapsed} aria-controls="calendar-queue-content" onClick={toggleQueue}>
              {queueCollapsed ? 'Mở' : 'Thu gọn'} <ChevronDown size={16} aria-hidden="true" />
            </button>
          </div>
          <div id="calendar-queue-content" className="calendar-queue-content" hidden={queueCollapsed}>
            {(projects.length + standaloneCategories.length + Number(assignments.length > 0) > 1) && <select className="calendar-filter" aria-label="Lọc hàng đợi" value={projectFilter}
              onChange={(event) => setProjectFilter(event.target.value)}>
              <option value="">Tất cả công việc</option>
              {assignments.length > 0 && <option value="assignments">Bài tập</option>}
              {standaloneCategories.map((category) => <option value={category} key={category}>{workCategoryLabels[category]}</option>)}
              {projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
            </select>}
            <p className="calendar-queue-hint">Bấm tên để sửa. Thả phiên vào đây để bỏ giờ đã xếp.</p>
            {blocks && !visibleQueue.length && <p className="calendar-queue-empty">Không có công việc chưa hoàn thành trong mục này.</p>}
            <ul className="calendar-queue-list">
              {blocks && visibleQueue.map((item) => (
                <li key={item.task.id} className="calendar-queue-card">
                  <div><strong><button type="button" className="planning-open" onClick={() => setEditor({ kind: 'work', taskId: item.task.id })}>
                    {item.task.title}
                  </button></strong><p>{item.group.title}</p>
                    <p>{queueStatus(item)}</p>
                    {(item.task.dueDate || item.task.plannedSlot) && <p>{['Dự kiến', item.task.dueDate && dateLabel(item.task.dueDate),
                      item.task.plannedSlot?.period && `buổi ${item.task.plannedSlot.period}`,
                      item.task.plannedSlot?.start !== undefined && `từ ${timeLabel(item.task.plannedSlot.start)}`,
                      item.task.plannedSlot?.end !== undefined && `đến ${timeLabel(item.task.plannedSlot.end)}`].filter(Boolean).join(' · ')}</p>}
                  </div>
                  {item.remaining !== 0 && <div className="calendar-queue-actions">
                    <button className="soft-button" type="button" aria-label={`Xếp giờ cho ${item.task.title}`} disabled={busy || !!loadError}
                      onClick={() => selectSlot(item)}>Xếp giờ</button>
                    <button type="button" className="calendar-grip" aria-label={`Kéo ${item.task.title} vào lịch`} disabled={busy || !!loadError}
                      {...handle({ title: item.task.title, taskId: item.task.id, duration: Math.min(queueSessionMinutes(item), maxSessionMinutes) })}
                      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectSlot(item); } }}>
                      <GripVertical size={18} />
                    </button>
                  </div>}
                </li>
              ))}
            </ul>
          </div>
        </aside>

        <section className={`panel calendar-board${drag ? ' calendar-dragging' : ''}`} aria-label="Lịch theo tuần"
          style={{ '--calendar-hour': `${pixelsPerHour}px` } as CSSProperties}>
          <div className="calendar-legend"><span data-kind="course">Lớp học cố định</span><span data-kind="personal">Cá nhân</span>
            {activeExams.length > 0 && <span data-kind="exam">Kỳ thi</span>}
            {preferences?.sleep && <span data-kind="sleep">Giờ ngủ và khoảng đệm</span>}
            {appointments.length > 0 && <span data-kind="fixed-task">Việc cố định</span>}
            {restRanges.length > 0 && <span data-kind="rest">Giờ nghỉ sau lịch học và ca làm</span>}
            <span data-kind="task">Việc đã xếp giờ</span><span data-kind="deadline">Hạn chót</span>
            {preview?.length ? <span data-kind="suggestion">Gợi ý</span> : null}</div>
          <div className="calendar-viewport" ref={viewport} tabIndex={0} aria-label="Lưới lịch tuần, có thể cuộn ngang">
            <div className="calendar-grid">
              <div className="calendar-time-header" aria-hidden="true"><CalendarDays size={17} /></div>
              {days.map((date) => <div className="calendar-day-header" key={date} data-today={date === today || undefined}>
                <strong>{weekdays[weekdayOf(dateOf(date)) - 1]}</strong><span>{shortDate(date)}</span>
              </div>)}
              {hasDeadlines && <>
                <div className="calendar-deadline-label">Hạn</div>
                {days.map((date) => {
                  const items = deadlines.get(date) ?? [];
                  return <div className="calendar-deadline-cell" key={date} data-deadlines={date}>
                    {items.slice(0, 2).map((item) => (
                      <button type="button" className="calendar-deadline" data-kind={item.exam ? 'exam' : 'deadline'}
                        data-completed={item.completed || undefined} key={item.id}
                        title={`${item.title} · ${item.context}`}
                        aria-label={`${item.exam ? 'Kỳ thi' : 'Hạn'}: ${item.title}`} onClick={() => openDeadline(item)}>
                        <Flag size={12} /><span>{item.title}</span>
                      </button>
                    ))}
                    {items.length > 2 && <button type="button" className="calendar-deadline-more"
                      aria-label={`Xem ${items.length} hạn ngày ${shortDate(date)}`}
                      onClick={() => setEditor({ kind: 'deadlines', date })}>+{items.length - 2} hạn</button>}
                  </div>;
                })}
              </>}
              <div className="calendar-time-rail" aria-hidden="true">
                {ticks.map((minute) => <span key={minute} style={{ top: (minute - topMinute) * pixelsPerMinute }}>{timeLabel(minute)}</span>)}
              </div>
              {days.map((date) => <div className="calendar-date" key={date} data-calendar-date={date}
                aria-label={dateLabel(date)} style={{ height: (bottomMinute - topMinute) * pixelsPerMinute }}>
                {calendarSleepTimes(date, preferences?.sleep).map(({ start, end }) => <div key={start} className="calendar-sleep-range" data-kind="sleep"
                  aria-hidden="true" style={{ top: start * pixelsPerMinute, height: (end - start) * pixelsPerMinute }} />)}
                {restRanges.filter((item) => item.date === date).map((item) => <div key={item.id} className="calendar-rest-range" data-kind="rest" role="img"
                  aria-label={`${item.title} · ${periodLabel(item)}`}
                  style={{ top: item.start * pixelsPerMinute, height: (item.end - item.start) * pixelsPerMinute }} />)}
                {layoutDay(entries.filter((entry) => entry.date === date)).map(({ entry, lane, count }) => {
                  const duration = entry.end - entry.start;
                  const time = entry.kind === 'exam' ? timeLabel(entry.start) : periodLabel(entry);
                  const isWork = entry.kind === 'task' || entry.kind === 'suggestion';
                  const conflicted = (isWork || entry.kind === 'fixed-task') &&
                    (fixed.some((other) => other.id !== entry.id && overlaps(entry, other)) ||
                      (isWork && restRanges.some((other) => overlaps(entry, other))));
                  const timeWithConflict = conflicted ? `${time} · Trùng lịch` : time;
                  const fixedTask = entry.kind === 'fixed-task' ? tasks.get(entry.taskId) : undefined;
                  const category = fixedTask?.task.category === 'employment' ? `${fixedTask.group.title} · Hằng tuần` : fixedTask?.group.title;
                  const detail = entry.kind === 'course' ? entry.location : category;
                  const summary = `${entry.title} · ${time}${category ? ` · ${category}` : ''}${conflicted ? ' · Trùng lịch' : ''}`;
                  const canDrag = isWork && !entry.done && !busy && !loadError;
                  return (
                    <div className="calendar-entry" key={entry.id} data-kind={entry.kind}
                      data-conflict={conflicted || undefined}
                      data-compact={duration < 25 || undefined}
                      data-done={(entry.kind === 'task' || entry.kind === 'fixed-task') && entry.done || undefined}
                      title={entry.kind === 'course' && entry.location ? `${summary} · ${entry.location}` : summary}
                      style={{
                        top: (entry.start - topMinute) * pixelsPerMinute,
                        height: Math.max(11, duration * pixelsPerMinute - 1),
                        left: `calc(${lane * 100 / count}% + 2px)`,
                        width: `calc(${100 / count}% - 4px)`,
                        borderInlineStartColor: entry.kind === 'personal' && /^#[0-9a-f]{6}$/i.test(entry.event.color) ? entry.event.color : undefined,
                      }}>
                      <button type="button" className="calendar-entry-title" aria-label={summary} onClick={() => openEntry(entry)}>
                        {entry.title}
                        {duration >= 35 ? <small>{timeWithConflict}</small> : ` · ${timeWithConflict}`}
                        {duration >= 50 && detail && <small>{detail}</small>}
                      </button>
                      {canDrag && (
                        <button type="button" className="calendar-grip" aria-label={`Kéo phiên ${entry.title}`}
                          {...handle({ title: entry.title, taskId: entry.taskId, block: entry.kind === 'task' ? entry : undefined,
                            draftId: entry.kind === 'suggestion' ? entry.id : undefined, duration })}
                          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openEntry(entry); } }}>
                          <GripVertical size={15} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>)}
            </div>
          </div>
          {malformed.length > 0 && <div className="calendar-legacy">
            <p>Sự kiện cần chỉnh giờ để hiện trên lịch</p>
            {malformed.map((event) => <button className="soft-button" type="button" key={event.id} onClick={() => {
              setOperationError(''); setEditor({ kind: 'personal', event });
            }}>{event.title}</button>)}
          </div>}
        </section>
      </div>}

      {drag && <div className="calendar-drag-preview" aria-hidden="true"
        style={{ left: Math.max(0, Math.min(drag.x + 12, window.innerWidth - 165)), top: Math.max(0, Math.min(drag.y + 8, window.innerHeight - 45)) }}>
        <GripVertical size={16} /> {drag.title}
      </div>}
      {(drag?.block || drag?.draftId) && <div className="calendar-mobile-drop" data-calendar-queue>
        Thả vào đây để trả về hàng đợi
      </div>}
      {editor?.kind === 'task' && editTask && <TaskSlotEditor title={editTask.task.title} initial={editor.initial}
        maxMinutes={maxSessionMinutes} busy={busy} errorMessage={operationError}
        done={!undone(editTask.task)} editing={Boolean(editor.block)} onClose={() => setEditor(null)}
        onEditWork={() => setEditor({ kind: 'work', taskId: editTask.task.id })}
        onReturn={editor.block ? () => void returnToQueue(editor.block!) : editor.draftId ? () => returnDraft(editor.draftId!) : undefined}
        onSave={async (target) => {
          const saved = await saveTaskTime(target, editor.taskId, editor.block, editor.draftId);
          if (saved) setEditor(null);
          return saved;
        }} />}
      {editWork?.assignment && <AssignmentEditor key={editWork.assignment.id} assignment={editWork.assignment}
        courseId={editWork.assignment.courseId ?? undefined} courses={courses} assignments={assignments} onNotice={onNotice}
        onClose={() => setEditor(null)} onSaved={(saved) => {
          const previous = editWork.assignment!;
          onAssignmentUpdated(saved);
          finishWorkEdit('Đã cập nhật bài tập.', saved.deadline !== previous.deadline ||
            durationMinutes(saved.estimatedTime ?? '') !== durationMinutes(previous.estimatedTime ?? '') ||
            saved.courseId !== previous.courseId);
        }} />}
      {editWork && !editWork.assignment && editableTask && <ProjectTaskEditor key={editableTask.id} task={editableTask}
        projectId={workProjectId ?? undefined} tasks={editableTasks} onClose={() => setEditor(null)} onSaved={(saved) => {
          onTaskUpdated(saved);
          finishWorkEdit('Đã cập nhật công việc.', saved.dueDate !== editableTask.dueDate ||
            durationMinutes(saved.estimate) !== durationMinutes(editableTask.estimate) ||
            saved.dependencies.length !== editableTask.dependencies.length ||
            saved.dependencies.some((id) => !editableTask.dependencies.includes(id)));
        }} />}
      {editor?.kind === 'personal' && <PersonalEventEditor initial={editor.event} date={days.includes(today) ? today : days[0]} busy={busy} errorMessage={operationError}
        onClose={() => setEditor(null)} onSave={savePersonal} onDelete={deletePersonal}
        checkConflict={(target, id) => conflictFor(target, id, true)} />}
      {editor?.kind === 'deadlines' && <CalendarDialog title={`Hạn chót và kỳ thi ngày ${shortDate(editor.date)}`} onClose={() => setEditor(null)}>
        <ul className="planning-list">
          {(deadlines.get(editor.date) ?? []).map((item) => <li className="planning-row" key={item.id}>
            <div><button type="button" className="planning-open" onClick={() => openDeadline(item)}>{item.title}</button>
              <p>{item.context}{item.completed && ' · Đã hoàn thành'}</p></div>
          </li>)}
        </ul>
      </CalendarDialog>}
      {showAvailability && blocks && <CalendarDialog title="Khung giờ rảnh" wide busy={busy} onClose={() => onAvailabilityChange(false)}>
        <CalendarAvailability windows={availability ?? (preferences?.sleep ? allDayAvailability : defaultAvailability)}
          saving={busy} onSave={saveAvailability}
          days={getFreeDays(now, availability ?? preferences?.defaultAvailability ?? defaultAvailability, activeSessions, schedule,
            { blocked: [...fixedTaskTimes(personalTasks, datesFrom(now)),
            ...calendarRestTimes(datesFrom(now), activeSessions, personalTasks),
            ...datesFrom(now).flatMap((date) => calendarSleepTimes(date, preferences?.sleep)), ...timedExams, ...blocks] })} />
        {operationError && <p className="form-error" role="alert">{operationError}</p>}
      </CalendarDialog>}
    </div>
  );
}

function CalendarWeeks({ start, today, deadlines, sessions, appointments, blocks, suggestions, onChoose }: {
  start: Date;
  today: string;
  deadlines: Map<string, DeadlineItem[]>;
  sessions: CourseSession[];
  appointments: CalendarTime[];
  blocks: CalendarTaskBlock[];
  suggestions: CalendarTaskBlock[];
  onChoose: (date: string) => void;
}) {
  return <section className="panel planning-panel" aria-label="Tổng quan 4 tuần">
    <h2>Tổng quan 4 tuần</h2>
    <p>Chọn một ngày để xem các phiên làm việc và gợi ý trong tuần đó.</p>
    <div className="calendar-weeks">
      {weekdays.map((day, index) => <span key={day} aria-label={day}>{index === 6 ? 'CN' : `T${index + 2}`}</span>)}
      {Array.from({ length: 28 }, (_, index) => {
        const day = shiftDate(start, index);
        const date = localDate(day);
        const count = deadlines.get(date)?.length ?? 0;
        const classes = sessions.filter((session) => session.weekday === weekdayOf(day)).length;
        const fixedCount = appointments.filter((item) => item.date === date).length;
        const booked = blocks.filter((block) => block.date === date).length;
        const proposed = suggestions.filter((block) => block.date === date).length;
        return <button type="button" key={date} data-week-date={date} data-today={date === today || undefined}
          aria-label={`${dateLabel(date)}, ${count} hạn, ${classes} buổi học, ${fixedCount} việc cố định, ${booked} phiên đã lưu, ${proposed} phiên gợi ý`} onClick={() => onChoose(date)}>
          <strong>{shortDate(date)}</strong>
          {count > 0 && <span className="week-deadline-count" data-kind="deadline">{count} hạn</span>}
          {classes > 0 && <span className="week-class-count" data-kind="course">{classes} lớp</span>}
          {fixedCount > 0 && <span className="week-fixed-count" data-kind="fixed-task">{fixedCount} hẹn</span>}
          {booked > 0 && <span data-kind="task">{booked} phiên</span>}
          {proposed > 0 && <span data-kind="suggestion">{proposed} gợi ý</span>}
        </button>;
      })}
    </div>
  </section>;
}
