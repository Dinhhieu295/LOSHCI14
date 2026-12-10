import { useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { Briefcase, CheckCircle2, Circle, ClipboardList, FolderKanban, Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { api, type NoticeHandler, type Project, type ProjectTask, type TaskCategory } from './api';
import ClockInput from './ClockInput';
import DurationField, { formatDuration } from './DurationField';
import WeeklyScheduleFields, { readWeeklySlots } from './WeeklyScheduleFields';
import { parseClockMinutes } from './clock';
import ProjectWorkProgress from './ProjectWorkProgress';
import { dateLabel, localDate, timeLabel, weekdays } from './studyPlanning';
import { dateOf, durationMinutes, undone, weekdayOf, workCategoryLabels } from './taskCalendar';
import './planning.css';

export type WorkView = TaskCategory | 'projects';

type TaskInput = Pick<ProjectTask, 'title' | 'dueDate' | 'estimate' | 'fixedSlot' | 'weeklySlots' | 'plannedSlot' | 'commuteMinutes'> & { category: TaskCategory };

type Props = {
  view: WorkView;
  activeTaskId: string | null;
  personalTasks: ProjectTask[];
  setPersonalTasks: Dispatch<SetStateAction<ProjectTask[]>>;
  projects: Project[];
  tasksByProject: Record<string, ProjectTask[]>;
  onViewChange: (view: WorkView) => void;
  onSelectTask: (id: string | null) => void;
  onOpenProjectTask: (projectId: string, taskId: string) => void;
  onNotice: NoticeHandler;
};

export default function WorkPage({ view, activeTaskId, personalTasks, setPersonalTasks, projects, tasksByProject,
  onViewChange, onSelectTask, onOpenProjectTask, onNotice }: Props) {
  const [creating, setCreating] = useState(false);
  const [typeFilter, setTypeFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const category = view === 'employment' ? 'employment' : 'personal';
  const weekly = category === 'employment';
  const groupTasks = personalTasks.filter((task) => (task.category ?? 'personal') === category);
  const selected = groupTasks.find((task) => task.id === activeTaskId);
  const today = localDate(new Date());
  const rows = groupTasks.filter((task) => weekly || typeFilter === 'all' || Boolean(task.fixedSlot) === (typeFilter === 'fixed'))
    .sort((a, b) => Number(undone(b)) - Number(undone(a)) ||
      (a.fixedSlot?.date ?? a.plannedSlot?.date ?? a.dueDate ?? '9999')
        .localeCompare(b.fixedSlot?.date ?? b.plannedSlot?.date ?? b.dueDate ?? '9999') ||
      a.title.localeCompare(b.title, 'vi'));

  const run = async (message: string, operation: () => Promise<void>) => {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await operation();
      onNotice(message);
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không lưu được thay đổi. Hãy thử lại.');
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const commit = async (input: Partial<TaskInput & Pick<ProjectTask, 'isDone'>>, id?: string) => {
    const saved = await api<ProjectTask>(id ? `/tasks/${id}` : '/tasks', {
      method: id ? 'PATCH' : 'POST', body: JSON.stringify(input),
    });
    setPersonalTasks((items) => id ? items.map((task) => task.id === id ? saved : task) : [...items, saved]);
  };
  const closeEditor = () => {
    setCreating(false);
    onSelectTask(null);
    setError('');
  };
  const changeView = (nextView: WorkView) => {
    setCreating(false);
    setTypeFilter('all');
    setError('');
    onViewChange(nextView);
  };
  const save = async (input: TaskInput) => {
    if (await run(selected ? 'Đã cập nhật công việc.' : 'Đã thêm công việc.', () => commit(input, selected?.id))) {
      setTypeFilter('all');
      if (input.category === category) closeEditor();
      else changeView(input.category);
    }
  };
  const remove = async (task: ProjectTask) => {
    if (!window.confirm(`Xóa công việc “${task.title}” và các phiên đã xếp cho việc này?`)) return;
    if (await run('Đã xóa công việc.', async () => {
      await api<void>(`/tasks/${task.id}`, { method: 'DELETE' });
      setPersonalTasks((items) => items.filter((item) => item.id !== task.id));
    }) && task.id === activeTaskId) closeEditor();
  };

  return (
    <div className="planning-page">
      <header className="planning-heading">
        <h1>Công việc</h1>
        <p>Theo dõi việc làm, việc cá nhân và việc dự án.</p>
      </header>
      <nav className="planning-nav" aria-label="Mục công việc">
        <button type="button" aria-pressed={view === 'employment'} onClick={() => changeView('employment')}>
          <Briefcase size={16} /> {workCategoryLabels.employment}
        </button>
        <button type="button" aria-pressed={view === 'personal'} onClick={() => changeView('personal')}>
          <ClipboardList size={16} /> {workCategoryLabels.personal}
        </button>
        <button type="button" aria-pressed={view === 'projects'} onClick={() => changeView('projects')}>
          <FolderKanban size={16} /> Việc dự án
        </button>
      </nav>
      {view === 'projects' ? (
        <ProjectWorkProgress projects={projects} tasksByProject={tasksByProject} onOpenTask={onOpenProjectTask} today={today} />
      ) : (
        <>
          {(creating || selected) && <PersonalTaskForm key={selected?.id ?? category}
            task={selected} initialCategory={category} busy={busy} onSave={save} onClose={closeEditor} />}
          {error && <p className="form-error" role="alert">{error}</p>}
          <section className="panel planning-panel">
            <div className="planning-section-head">
              <div><h2>{workCategoryLabels[category]}</h2><p>{weekly
                ? `${groupTasks.filter((task) => task.fixedSlot && undone(task)).length} lịch hằng tuần đang hoạt động`
                : `${groupTasks.filter(undone).length} việc chưa hoàn thành`}</p></div>
              {!creating && !selected && <button className="primary-button" onClick={() => { setError(''); setCreating(true); }}>
                <Plus size={16} /> Thêm công việc
              </button>}
            </div>
            {activeTaskId && !selected && !creating && <p role="status">Công việc này đã bị xóa hoặc không còn tồn tại.</p>}
            {groupTasks.length > 0 && !weekly && <div className="planning-form">
              <div className="planning-field">
                <label htmlFor="work-personal-type">Lọc theo cách xếp giờ</label>
                <select id="work-personal-type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
                  <option value="all">Tất cả</option><option value="fixed">Giờ cố định</option><option value="flexible">Linh hoạt</option>
                </select>
              </div>
            </div>}
            {rows.length === 0 ? (
              <p>{groupTasks.length ? 'Không có việc trong bộ lọc này.' : category === 'employment'
                ? 'Thêm lịch đi dạy hoặc ca làm thêm lặp hằng tuần.'
                : 'Thêm một việc như dự sinh nhật hoặc đi du lịch.'}</p>
            ) : <ul className="planning-list">
              {rows.map((task) => {
                const active = undone(task);
                const action = weekly ? (active ? 'Tạm dừng' : 'Tiếp tục') : (active ? 'Hoàn thành' : 'Mở lại');
                const StatusIcon = weekly ? (active ? Pause : Play) : (active ? Circle : CheckCircle2);
                return (
                  <li className="planning-row" key={task.id}>
                    <div>
                      <strong>{task.title}</strong>
                      {task.fixedSlot ? (
                        weekly ? <>
                          <p>{(task.weeklySlots ?? [task.fixedSlot]).map((slot) =>
                            `${weekdays[weekdayOf(dateOf(slot.date)) - 1]} ${timeLabel(slot.start)}–${timeLabel(slot.end)}`).join(' · ')}</p>
                          {!!task.commuteMinutes && <p>Nghỉ {formatDuration(task.commuteMinutes)} sau mỗi buổi</p>}
                        </> : <p>Một lần · {dateLabel(task.fixedSlot.date)} · {timeLabel(task.fixedSlot.start)}–{timeLabel(task.fixedSlot.end)}</p>
                      ) : weekly ? <p>Chưa đặt lịch hằng tuần</p> : <p>{[
                        task.dueDate ? `Dự kiến ${dateLabel(task.dueDate)}` : 'Chưa đặt ngày',
                        task.plannedSlot?.period && `buổi ${task.plannedSlot.period}`,
                        task.plannedSlot?.start !== undefined && `từ ${timeLabel(task.plannedSlot.start)}`,
                        task.plannedSlot?.end !== undefined && `đến ${timeLabel(task.plannedSlot.end)}`,
                      ].filter(Boolean).join(' · ')}</p>}
                      {task.dueDate && task.dueDate < today && active && <p>Quá hạn</p>}
                    </div>
                    <div className="planning-actions">
                      {(!weekly || task.fixedSlot) && <button type="button" className="icon-button" disabled={busy}
                        aria-label={`${action} ${task.title}`} title={action}
                        onClick={() => void run(weekly ? `Đã ${action.toLowerCase()} lịch hằng tuần.` : `Đã ${action.toLowerCase()} công việc.`,
                          () => commit({ isDone: active }, task.id))}>
                        <StatusIcon size={18} />
                      </button>}
                      <button type="button" className="icon-button" disabled={busy} aria-label={`Sửa ${task.title}`}
                        onClick={() => { setCreating(false); setError(''); onSelectTask(task.id); }}><Pencil size={16} /></button>
                      <button type="button" className="icon-button" disabled={busy} aria-label={`Xóa ${task.title}`} onClick={() => void remove(task)}><Trash2 size={16} /></button>
                    </div>
                  </li>
                );
              })}
            </ul>}
          </section>
        </>
      )}
    </div>
  );
}

function PersonalTaskForm({ task, initialCategory, busy, onSave, onClose }: {
  task?: ProjectTask;
  initialCategory: TaskCategory;
  busy: boolean;
  onSave: (input: TaskInput) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [category, setCategory] = useState(task?.category ?? initialCategory);
  const existingSlot = task?.fixedSlot ?? task?.plannedSlot;
  const [kind, setKind] = useState<'flexible' | 'fixed'>(existingSlot ? 'fixed' : 'flexible');
  const [date, setDate] = useState(existingSlot?.date ?? task?.dueDate ?? '');
  const [start, setStart] = useState(existingSlot?.start === undefined ? '' : timeLabel(existingSlot.start));
  const [end, setEnd] = useState(existingSlot?.end === undefined ? '' : timeLabel(existingSlot.end));
  const [commuteMinutes, setCommuteMinutes] = useState(task?.commuteMinutes ?? 0);
  const [length, setLength] = useState<number | null>(durationMinutes(task?.estimate ?? '') || null);
  const [timeError, setTimeError] = useState('');
  const weekly = category === 'employment';
  const withTime = kind === 'fixed';
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!title.trim()) return;
    if (weekly) {
      try {
        const weeklySlots = readWeeklySlots(new FormData(event.currentTarget));
        setTimeError('');
        void onSave({ title: title.trim(), category, weeklySlots, fixedSlot: weeklySlots[0], dueDate: null,
          plannedSlot: null, estimate: `${weeklySlots[0].end - weeklySlots[0].start}m`, commuteMinutes });
      } catch (reason) {
        if (reason instanceof Error) setTimeError(reason.message);
      }
      return;
    }
    const startMinute = parseClockMinutes(start);
    const endMinute = parseClockMinutes(end, true);
    const fixedSlot = withTime && date && startMinute !== undefined && endMinute !== undefined
      ? { date, start: startMinute, end: endMinute } : null;
    if (withTime && ((startMinute !== undefined && startMinute > 1425) ||
        (endMinute !== undefined && endMinute < 15) ||
        (startMinute !== undefined && endMinute !== undefined && endMinute - startMinute < 15))) {
      setTimeError('Giờ kết thúc phải sau giờ bắt đầu ít nhất 15 phút.');
      return;
    }
    const period = task?.plannedSlot?.period;
    const plannedSlot = withTime && !fixedSlot && (date || start || end || period)
      ? { date: date || undefined, start: startMinute, end: endMinute, period } : null;
    setTimeError('');
    void onSave({ title: title.trim(), category, dueDate: fixedSlot || plannedSlot?.date ? null : date || null,
      estimate: fixedSlot ? `${fixedSlot.end - fixedSlot.start}m` : length ? `${length}m` : '0h',
      fixedSlot, plannedSlot, weeklySlots: null });
  };
  return (
    <form className="panel planning-panel" onSubmit={submit}>
      <h2>{task ? 'Sửa công việc' : 'Thêm công việc'}</h2>
      <div className="planning-form">
        <label className="planning-field">Tên công việc
          <input autoFocus required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)}
            placeholder={category === 'employment' ? 'Ví dụ: Đi dạy gia sư' : 'Ví dụ: Dự sinh nhật bạn'} />
        </label>
        <label className="planning-field">Nhóm công việc
          <select aria-label="Nhóm công việc" value={category} onChange={(event) => setCategory(event.target.value === 'employment' ? 'employment' : 'personal')}>
            <option value="employment">{workCategoryLabels.employment}</option><option value="personal">{workCategoryLabels.personal}</option>
          </select>
        </label>
        {!weekly && <div className="planning-field">
          <label htmlFor="personal-task-kind">Cách xếp giờ</label>
          <select id="personal-task-kind" value={kind} onChange={(event) => {
            setKind(event.target.value === 'fixed' ? 'fixed' : 'flexible');
            setTimeError('');
          }}>
            <option value="flexible">Linh hoạt</option><option value="fixed">Giờ cố định</option>
          </select>
        </div>}
      </div>
      {weekly ? <>
        <WeeklyScheduleFields from={date} slots={task?.weeklySlots ?? (task?.fixedSlot ? [task.fixedSlot] : [])}
          start={existingSlot?.start} end={existingSlot?.end} />
        <DurationField label="Thời gian nghỉ sau mỗi buổi làm" min={0} max={1440} minutes={commuteMinutes}
          onChange={(minutes) => setCommuteMinutes(minutes ?? 0)} />
      </> : <div className="planning-form">
        <label className="planning-field">Ngày dự kiến
          <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
        {withTime && <>
          <label className="planning-field">Giờ bắt đầu<ClockInput value={start} onTimeChange={setStart} /></label>
          <label className="planning-field">Giờ kết thúc<ClockInput endOfDay value={end} onTimeChange={setEnd} /></label>
        </>}
      </div>}
      {!weekly && <p>{withTime && date && start && end ? 'Việc sẽ hiện một lần trên Lịch trình vào ngày giờ đã chọn.'
        : 'Việc sẽ vào hàng đợi để bạn chọn giờ sau.'}</p>}
      {timeError && <p className="form-error" role="alert">{timeError}</p>}
      {!weekly && !(withTime && date && start && end) &&
        <DurationField label="Thời lượng dự kiến" minutes={length} onChange={setLength} />}
      <div className="planning-actions">
        <button className="primary-button" disabled={busy || !title.trim()}>{task ? 'Lưu thay đổi' : 'Thêm công việc'}</button>
        <button className="soft-button" type="button" disabled={busy} onClick={onClose}>Hủy</button>
      </div>
    </form>
  );
}
