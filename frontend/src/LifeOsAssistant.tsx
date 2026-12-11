import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bot, Paperclip, Send, X } from 'lucide-react';
import { api, assistantProviders, downloadProjectFile, supportsAssistantPdf, uploadWorkspaceFile, type AiProvider, type AssistantStatus } from './api';
import ClockInput from './ClockInput';
import DurationField, { formatDuration } from './DurationField';
import WeeklyScheduleFields, { readWeeklySlots } from './WeeklyScheduleFields';
import { parseClockMinutes } from './clock';
import { dateWithOptionalTime, localDateTimeParts, timeLabel, weekdays } from './studyPlanning';
import { durationMinutes } from './taskCalendar';
import type { CalendarTime } from './api';

type Message = { role: 'user' | 'assistant'; content: string };
export type AssistantScope = { kind: 'course' | 'project'; id: string; title: string };
export type AssistantInterfaceAction =
  | { action: 'theme'; dark: boolean } | { action: 'reminders'; enabled: boolean }
  | { action: 'open'; page: 'overview' | 'projects' | 'study' | 'work' | 'calendar' | 'settings' | 'profile' }
  | { action: 'password' } | { action: 'sign-out' };

type Change = {
  id: string;
  resource: string;
  resourceKey: string;
  target: string;
  operation: 'create' | 'update' | 'delete' | 'download';
  details: Record<string, unknown>;
  editable?: boolean;
  fields?: DraftField[];
  formValues?: Record<string, unknown>;
  editorRevision?: number;
};

type DraftField = {
  key: string;
  kind: 'text' | 'date' | 'number' | 'select';
  required: boolean;
  nullable: boolean;
  options?: string[];
  optionLabels?: Record<string, string>;
  value?: string;
  min?: number;
  max?: number;
  maxLength?: number;
  step?: number;
};

type ClientAction = AssistantInterfaceAction | { action: 'clear-chat' }
  | { action: 'download-file'; kind: AssistantScope['kind']; workspaceId: string; id: string; name: string };

const operations = { create: 'Thêm', update: 'Cập nhật', delete: 'Xóa', download: 'Tải xuống' };
const interfaceLabels: Record<string, string> = {
  theme: 'Đổi giao diện', reminders: 'Đổi cài đặt nhắc hạn', open: 'Mở trang',
  password: 'Mở mục đổi mật khẩu', 'sign-out': 'Đăng xuất', 'clear-chat': 'Xóa lịch sử chat',
};
const hiddenDraftFields = new Set(['priority', 'status', 'prevStatus', 'isDone', 'tag', 'progress']);
const durationTextFields = new Set(['estimate', 'estimatedTime']);
const durationNumberFields = new Set(['durationMinutes', 'commuteMinutes']);

function draftTitle(change: Change) {
  if (change.resourceKey === 'interface') return interfaceLabels[String(change.details.action)];
  const { status, isDone, category } = change.details;
  const weekly = change.resourceKey === 'tasks' && (category ?? change.formValues?.category) === 'employment';
  let verb = operations[change.operation];
  if (change.operation === 'update') {
    if (isDone === true || status === 'done' || status === 'Completed') verb = weekly ? 'Tạm dừng' : 'Hoàn thành';
    if (isDone === false || status === 'todo' || status === 'Not Started' || status === 'Active') verb = weekly ? 'Tiếp tục' : 'Mở lại';
  }
  return `${verb} ${change.resource.toLowerCase()}`;
}
const pageLabels: Record<string, string> = {
  overview: 'Tổng quan', projects: 'Dự án', study: 'Học tập', work: 'Công việc',
  calendar: 'Lịch trình', settings: 'Cài đặt', profile: 'Hồ sơ',
};
const labels: Record<string, string> = {
  title: 'Tên', name: 'Tên môn', code: 'Mã môn', instructor: 'Giảng viên', credits: 'Tín chỉ', semester: 'Học kỳ',
  description: 'Mô tả', progress: 'Tiến độ', score10: 'Điểm hệ 10',
  date: 'Ngày', dueDate: 'Hạn chót', deadline: 'Hạn nộp', startDate: 'Ngày bắt đầu', endDate: 'Ngày kết thúc',
  start: 'Giờ bắt đầu', end: 'Giờ kết thúc', startTime: 'Giờ bắt đầu', endTime: 'Giờ kết thúc', weekday: 'Thứ',
  location: 'Địa điểm', room: 'Phòng', fixedSlot: 'Khung giờ', estimate: 'Thời lượng dự kiến',
  category: 'Loại công việc', durationMinutes: 'Thời lượng', commuteMinutes: 'Thời gian nghỉ sau buổi học',
  weeklySlots: 'Các buổi hằng tuần', courseId: 'Môn học', taskId: 'Công việc',
  blocks: 'Phiên làm việc', windows: 'Khung giờ rảnh', preference: 'Phản hồi', fullName: 'Họ tên', dob: 'Ngày sinh',
  avatarUrl: 'Ảnh đại diện', phone: 'Điện thoại', bio: 'Giới thiệu', note: 'Ghi chú', content: 'Nội dung',
  page: 'Trang', dark: 'Giao diện tối', enabled: 'Đã bật',
  gradeComponents: 'Đầu điểm', weight: 'Tỷ trọng (%)', absences: 'Số buổi nghỉ',
  estimatedTime: 'Thời lượng dự kiến', prepProgress: 'Tiến độ ôn tập', tag: 'Nhãn', assignee: 'Người phụ trách',
  targetId: 'Mục cần xử lý', projectId: 'Dự án',
  source: 'Nguồn đối chiếu',
  type: 'Loại', time: 'Khung giờ', color: 'Màu',
};

function fieldValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return 'Để trống';
  if (typeof value === 'boolean') return value ? 'Có' : 'Không';
  if (durationNumberFields.has(key) && typeof value === 'number') return formatDuration(value);
  if ((key === 'start' || key === 'end') && typeof value === 'number') return timeLabel(value);
  if (key === 'endTime' && value === '24:00') return '00:00';
  if (key === 'weekday' && typeof value === 'number') return weekdays[value - 1] ?? String(value);
  if (key === 'category') return value === 'employment' ? 'Việc làm hằng tuần' : 'Việc cá nhân';
  if (key === 'type' && typeof value === 'string') {
    const examTypes: Record<string, string> = { Quiz: 'Kiểm tra', Midterm: 'Giữa kỳ', Final: 'Cuối kỳ', Certification: 'Chứng chỉ' };
    return examTypes[value] ?? value;
  }
  if (key === 'page' && typeof value === 'string') return pageLabels[value] ?? value;
  if (Array.isArray(value)) return value.map((item) => fieldValue(key, item)).join('\n') || 'Trống';
  if (typeof value === 'object') return Object.entries(value).map(([field, item]) => `${labels[field] ?? field} ${fieldValue(field, item)}`).join(' · ');
  return String(value);
}

function previewFields(change: Change) {
  return Object.entries(change.details).flatMap(([key, value]) => {
    if (key === 'action' || hiddenDraftFields.has(key)) return [];
    if (key === 'fixedSlot' && value && typeof value === 'object') {
      const slot = value as Record<string, unknown>;
      return ['date', 'start', 'end'].map((field) => ({ field, value: slot[field] }));
    }
    return [{ field: key, value }];
  });
}

const errorText = (reason: unknown) => reason instanceof Error ? reason.message : 'Thao tác chưa thành công. Bạn hãy thử lại.';

type DraftEditorProps = {
  change: Change;
  disabled: boolean;
  onApply: (data: Record<string, unknown>) => Promise<void>;
  onSkip: () => void;
  onTargetChange?: (id: string) => void;
};

function DataDraftEditor({ change, disabled, onApply, onSkip, onTargetChange }: DraftEditorProps) {
  const fields = change.fields?.filter((field) => !hiddenDraftFields.has(field.key)) ?? [];
  const timedField = (key: string) => (change.resourceKey === 'exams' && key === 'date') ||
    (change.resourceKey === 'assignments' && key === 'deadline');
  const creatingCourse = change.resourceKey === 'courses' && change.operation === 'create';
  const schedule = change.details.schedule as Record<string, unknown> | undefined;
  const [withSchedule, setWithSchedule] = useState(Boolean(schedule));
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const changes: Record<string, unknown> = {};
    for (const field of fields) {
      const raw = String(values.get(field.key) ?? '');
      const value = field.key === 'content' ? raw : raw.trim();
      if (value) changes[field.key] = timedField(field.key) ? dateWithOptionalTime(value, String(values.get(`${field.key}.time`) ?? ''))
        : durationTextFields.has(field.key) ? `${value}m` : field.kind === 'number' ? Number(value) : value;
      else if (Object.hasOwn(change.details, field.key)) changes[field.key] = field.nullable || field.kind !== 'text' ? null : '';
    }
    if (creatingCourse && withSchedule) {
      const number = (key: string) => Number(values.get(`schedule.${key}`));
      const field = (key: string) => String(values.get(`schedule.${key}`) ?? '').trim();
      changes.schedule = {
        ...schedule,
        weekday: number('weekday'), startTime: field('startTime'), endTime: field('endTime'),
        room: field('room'), commuteMinutes: number('commuteMinutes'),
      };
    } else if (creatingCourse && schedule) changes.schedule = null;
    void onApply(changes);
  };
  const context = previewFields(change).filter(({ field }) => (!creatingCourse || field !== 'schedule') &&
    !fields.some(({ key }) => key === field));
  return <form className="assistant-draft-editor" onSubmit={save}>
    <fieldset disabled={disabled}>
      {context.length > 0 && <dl>{context.map(({ field, value }) => <div key={field}>
        <dt>{labels[field] ?? field}</dt><dd>{fieldValue(field, value)}</dd>
      </div>)}</dl>}
      {fields.map((field) => {
        const value = String(field.value ?? change.details[field.key] ?? '');
        if (timedField(field.key)) {
          const { date, time } = localDateTimeParts(value);
          return <div key={field.key} className="planning-form">
            <label className="planning-field">{labels[field.key]}<input type="date" name={field.key}
              defaultValue={date} required={field.required} /></label>
            <label className="planning-field">Giờ tùy chọn<ClockInput name={`${field.key}.time`} defaultValue={time} /></label>
          </div>;
        }
        if (durationTextFields.has(field.key) || durationNumberFields.has(field.key)) {
          return <DurationField key={field.key} name={field.key} label={labels[field.key]}
            minutes={durationTextFields.has(field.key) ? durationMinutes(value) || null : value === '' ? null : Number(value)}
            min={field.min} max={field.max} required={field.required} />;
        }
        const useDatePicker = field.kind === 'date' && value.length <= 10;
        const time = field.key === 'startTime' || field.key === 'endTime';
        const options = field.key === 'weekday' ? weekdays.map((_day, index) => String(index + 1)) : field.options;
        return <label key={field.key}>{labels[field.key] ?? field.key}
          {options ? <select name={field.key} defaultValue={value} required={field.required}
            onChange={onTargetChange && field.key === 'targetId' ? (event) => {
              if (event.target.value) onTargetChange(event.target.value);
            } : undefined}>
            <option value=""></option>
            {options.map((option) => <option key={option} value={option}>
              {field.optionLabels?.[option] ?? (field.key === 'weekday' ? weekdays[Number(option) - 1] : fieldValue(field.key, option))}
            </option>)}
          </select> : time ? <ClockInput name={field.key} defaultValue={value} required={field.required} endOfDay={field.key === 'endTime'} />
            : field.key === 'content' || field.key === 'description' || field.key === 'bio' ? <textarea
            name={field.key} defaultValue={value} required={field.required} maxLength={field.maxLength} rows={3} /> : <input
            name={field.key} defaultValue={value} required={field.required}
            type={field.kind === 'number' ? 'number' : useDatePicker ? 'date' : 'text'} min={field.min} max={field.max}
            step={field.kind === 'number' ? field.step ?? 'any' : undefined} maxLength={field.maxLength} />}
        </label>;
      })}
      {creatingCourse && <>
        <label className="assistant-slot-toggle">
          <input type="checkbox" checked={withSchedule} onChange={(event) => setWithSchedule(event.target.checked)} />
          Lịch học
        </label>
        <fieldset className="assistant-course-schedule" disabled={!withSchedule} hidden={!withSchedule}>
          <label>Thứ<select name="schedule.weekday" required defaultValue={String(schedule?.weekday ?? '')}>
            <option value=""></option>
            {weekdays.map((day, index) => <option key={day} value={index + 1}>{day}</option>)}
          </select></label>
          <label>Giờ bắt đầu<ClockInput name="schedule.startTime" required defaultValue={String(schedule?.startTime ?? '')} /></label>
          <label>Giờ kết thúc<ClockInput name="schedule.endTime" required endOfDay defaultValue={String(schedule?.endTime ?? '')} /></label>
          <label>Phòng<input name="schedule.room" maxLength={80} defaultValue={String(schedule?.room ?? '')} /></label>
          <DurationField label="Thời gian nghỉ sau buổi học" name="schedule.commuteMinutes" min={0} max={1440}
            minutes={typeof schedule?.commuteMinutes === 'number' ? schedule.commuteMinutes : null} />
        </fieldset>
      </>}
      <div className="assistant-actions">
        <button type="submit" className="primary-button">{change.operation === 'delete' ? 'Xác nhận xóa' : 'Áp dụng'}</button>
        <button type="button" className="soft-button" onClick={onSkip}>Bỏ qua</button>
      </div>
    </fieldset>
  </form>;
}

function TaskDraftEditor({ change, disabled, onApply, onSkip }: DraftEditorProps) {
  const details = { ...change.formValues, ...change.details };
  const updating = change.operation === 'update';
  const slot = details.fixedSlot as { date?: string; start?: number; end?: number; period?: string } | null | undefined;
  const proposedDate = Object.hasOwn(change.details, 'fixedSlot') ? slot?.date ?? change.details.dueDate
    : Object.hasOwn(change.details, 'dueDate') ? change.details.dueDate : slot?.date ?? details.dueDate;
  const initialDate = String(proposedDate ?? '');
  const [scheduled, setScheduled] = useState(Boolean(slot) || details.category === 'employment');
  const [category, setCategory] = useState(String(details.category ?? 'personal'));
  const weekly = category === 'employment';
  const proposedWeekly = details.weeklySlots as CalendarTime[] | null | undefined;
  const singleSlot = slot?.date && slot.start !== undefined && slot.end !== undefined
    ? { date: slot.date, start: slot.start, end: slot.end } : undefined;
  // A single-slot proposal can change the first occurrence of an existing weekly schedule.
  const weeklySlots = singleSlot && Object.hasOwn(change.details, 'fixedSlot')
    ? [singleSlot, ...(proposedWeekly?.slice(1) ?? [])] : proposedWeekly ?? (singleSlot ? [singleSlot] : []);
  const [error, setError] = useState('');
  const show = (key: string) => change.operation === 'create' || Object.hasOwn(details, key);
  const apply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const data: Record<string, unknown> = {};
    for (const key of ['title', 'category']) {
      const value = fields.get(key);
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (updating && trimmed === String(details[key] ?? '')) continue;
        if (trimmed || Object.hasOwn(details, key)) data[key] = trimmed || null;
      }
    }
    const length = fields.get('estimate');
    if (typeof length === 'string' && (length ? Number(length) : null) !== (durationMinutes(String(details.estimate ?? '')) || null)) {
      data.estimate = length ? `${length}m` : null;
    }
    const day = String(fields.get('date') ?? '');
    if (weekly) {
      try {
        const next = readWeeklySlots(fields);
        if (!updating || JSON.stringify(next) !== JSON.stringify(weeklySlots) || Object.hasOwn(change.details, 'fixedSlot')) data.weeklySlots = next;
        const rest = Number(fields.get('commuteMinutes') || 0);
        if (rest !== Number(details.commuteMinutes ?? 0)) data.commuteMinutes = rest;
      } catch (reason) {
        if (reason instanceof Error) setError(reason.message);
        return;
      }
    } else if (scheduled) {
      const start = parseClockMinutes(String(fields.get('start') ?? ''));
      const end = parseClockMinutes(String(fields.get('end') ?? ''), true);
      if ((start !== undefined && start > 1425) || (end !== undefined && end < 15) ||
          (start !== undefined && end !== undefined && end - start < 15)) {
        setError('Nhập giờ theo dạng HH:mm. Khung giờ cần dài ít nhất 15 phút.');
        return;
      }
      if (day !== initialDate || start !== slot?.start || end !== slot?.end || (!slot && day)) {
        data.fixedSlot = { date: day || undefined, start, end, period: slot?.period };
      }
    } else {
      if (slot) data.fixedSlot = null;
      if (slot || day !== initialDate) data.dueDate = day || null;
    }
    setError('');
    await onApply(data);
  };
  return <form className="assistant-draft-editor" onSubmit={(event) => void apply(event)}>
    <fieldset disabled={disabled}>
      {show('title') && <label>Tên<input name="title" required maxLength={200} defaultValue={String(details.title ?? '')} /></label>}
      {show('category') && <label>Loại công việc<select name="category" value={category} onChange={(event) => {
        setCategory(event.target.value);
        if (event.target.value === 'employment') setScheduled(true);
      }}>
        <option value="personal">Việc cá nhân</option><option value="employment">Việc làm hằng tuần</option>
      </select></label>}
      {!weekly && show('fixedSlot') && <label className="assistant-slot-toggle">
        <input type="checkbox" checked={scheduled} onChange={(event) => setScheduled(event.target.checked)} /> Đặt khung giờ
      </label>}
      {weekly ? <>
        <WeeklyScheduleFields from={initialDate} slots={weeklySlots} start={slot?.start} end={slot?.end} />
        <DurationField label="Thời gian nghỉ sau mỗi buổi làm" name="commuteMinutes" min={0} max={1440}
          minutes={typeof details.commuteMinutes === 'number' ? details.commuteMinutes : null} />
      </> : <label>Ngày dự kiến<input type="date" name="date" defaultValue={initialDate} /></label>}
      {!weekly && scheduled && <div className="assistant-slot-fields">
        <label>Giờ bắt đầu<ClockInput name="start" defaultValue={slot?.start === undefined ? '' : timeLabel(slot.start)} /></label>
        <label>Giờ kết thúc<ClockInput name="end" endOfDay defaultValue={slot?.end === undefined ? '' : timeLabel(slot.end)} /></label>
      </div>}
      {!weekly && scheduled && slot?.period && <p>Buổi {slot.period}</p>}
      {!weekly && !scheduled && show('estimate') && <DurationField label="Thời lượng dự kiến" name="estimate"
        minutes={durationMinutes(String(details.estimate ?? '')) || null} />}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="assistant-actions">
        <button type="submit" className="primary-button">Áp dụng</button>
        <button type="button" className="soft-button" onClick={onSkip}>Bỏ qua</button>
      </div>
    </fieldset>
  </form>;
}

function filePayload(file: File) {
  return new Promise<{ name: string; mimeType: string; data: string }>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, mimeType: file.type, data: String(reader.result).split(',')[1] ?? '' });
    reader.onerror = () => reject(new Error('Không đọc được tệp.'));
    reader.readAsDataURL(file);
  });
}

export default function LifeOsAssistant({ scope, onSettings, onApplied, onInterfaceAction }: {
  scope?: AssistantScope;
  onSettings: () => void;
  onApplied: (resource: string) => void;
  onInterfaceAction: (action: AssistantInterfaceAction) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const draftFiles = useRef(new Map<string, File>());
  const [configured, setConfigured] = useState<boolean>();
  const [provider, setProvider] = useState<AiProvider>('openai');
  const [messages, setMessages] = useState<Message[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingChat, setLoadingChat] = useState(false);
  const [activeChange, setActiveChange] = useState<string>();
  const [error, setError] = useState('');
  const [attachment, setAttachment] = useState<File>();
  const [sentFile, setSentFile] = useState<File>();
  const [savedFile, setSavedFile] = useState<File>();
  const [savingFile, setSavingFile] = useState(false);
  const workspacePath = scope?.kind === 'course' ? `/study/courses/${scope.id}` : scope ? `/projects/${scope.id}` : undefined;
  const selectedFile = attachment ?? sentFile;
  const canAnalyze = (file: File) => file.size <= 6 * 1024 * 1024 && (['image/png', 'image/jpeg'].includes(file.type)
    || (file.type === 'application/pdf' && supportsAssistantPdf(provider)));
  const historyPath = '/assistant/history';

  useEffect(() => {
    if (dialog.current?.open) end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages, changes, busy, error]);

  const open = () => {
    dialog.current?.showModal();
    setError('');
    setLoadingChat(true);
    void Promise.all([api<AssistantStatus>('/assistant/status'), api<{ messages: Message[] }>(historyPath)])
      .then(([{ configured, provider }, history]) => {
        setConfigured(configured);
        setProvider(provider ?? 'openai');
        setMessages(history.messages);
      })
      .catch((reason: unknown) => setError(errorText(reason)))
      .finally(() => setLoadingChat(false));
  };

  const goToSettings = () => {
    dialog.current?.close();
    onSettings();
  };

  async function clearHistory() {
    if (!window.confirm('Xóa lịch sử cuộc trò chuyện này?')) return;
    setLoadingChat(true);
    setError('');
    try {
      await api(historyPath, { method: 'DELETE' });
      setMessages([]);
      setSentFile(undefined);
    } catch (reason) {
      setError(errorText(reason));
    } finally { setLoadingChat(false); }
  }

  function selectFile(file: File | undefined) {
    if (!file) return;
    if (file.size === 0 || file.size > 10 * 1024 * 1024 || file.name.length > 255) {
      setError('Chọn tệp có nội dung và tối đa 10 MB.');
      return;
    }
    setError('');
    setAttachment(file);
  }

  async function saveToWorkspace(file: File) {
    if (!workspacePath || savingFile) return;
    setSavingFile(true);
    setError('');
    try {
      await uploadWorkspaceFile(workspacePath, file);
      setSavedFile(file);
      window.dispatchEvent(new CustomEvent('lifeos:workspace-files', { detail: workspacePath }));
    } catch (reason) {
      setError(errorText(reason));
    } finally { setSavingFile(false); }
  }

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const content = question.trim() || (attachment ? 'Lưu tệp đính kèm vào Tài liệu.' : '');
    if (!content || !configured || loadingChat || busy || activeChange) return;
    const next = [...messages, { role: 'user', content } satisfies Message];
    const display = attachment ? [...messages, { role: 'user', content: `[${attachment.name}]\n${content}` } satisfies Message] : next;
    setMessages(display);
    setQuestion('');
    setError('');
    setBusy(true);
    try {
      const result = await api<{ reply: string; changes: Change[]; dismissedChanges?: string[] }>('/assistant/chat', { method: 'POST', body: JSON.stringify({
        messages: next.slice(-12).map((message) => ({ ...message, content: message.content.slice(0, 4000) })),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        scope: scope ? { kind: scope.kind, id: scope.id } : undefined,
        file: attachment ? await filePayload(attachment) : undefined,
      }) });
      setMessages(result.changes.length ? display : [...display, { role: 'assistant', content: result.reply }]);
      if (attachment) {
        for (const change of result.changes) {
          if (change.operation === 'create' && change.resourceKey.endsWith('-files')) draftFiles.current.set(change.id, attachment);
        }
        setSentFile(attachment);
        setAttachment(undefined);
      }
      const dismissed = new Set(result.dismissedChanges);
      for (const id of dismissed) draftFiles.current.delete(id);
      setChanges((previous) => {
        const next = new Map(previous.filter((item) => !dismissed.has(item.id)).map((item) => [item.id, item]));
        for (const item of result.changes) {
          const existing = next.get(item.id);
          next.set(item.id, existing ? { ...item, editorRevision: (existing.editorRevision ?? 0) + 1 } : item);
        }
        return [...next.values()];
      });
    } catch (reason) {
      setError(errorText(reason));
      setMessages(messages);
      setQuestion(content);
    } finally {
      setBusy(false);
    }
  };

  const resolve = async (change: Change, apply: boolean, edits?: Record<string, unknown>) => {
    if (activeChange || busy) return;
    setActiveChange(change.id);
    setError('');
    let current = change;
    const summary = () => {
      return [draftTitle(current), current.target].filter(Boolean).join(' · ');
    };
    let revising = Boolean(edits);
    let retainDraft = false;
    try {
      const route = `/assistant/changes/${change.id}`;
      if (edits) {
        const revised = await api<Change>(route, { method: 'PATCH', body: JSON.stringify(edits) });
        current = revised;
        setChanges((previous) => previous.map((item) => item.id === revised.id ? revised : item));
        revising = false;
      }
      const action = await api<ClientAction | undefined>(apply ? `${route}/apply` : route, { method: apply ? 'POST' : 'DELETE' });
      if (action?.action === 'download-file') {
        const path = action.kind === 'course' ? `/study/courses/${action.workspaceId}` : `/projects/${action.workspaceId}`;
        await downloadProjectFile(path, action);
      } else if (action?.action === 'clear-chat') {
        await api(historyPath, { method: 'DELETE' });
        setMessages([]);
        setChanges([]);
        setSentFile(undefined);
        return;
      } else if (action) {
        if (['open', 'password', 'sign-out'].includes(action.action)) dialog.current?.close();
        onInterfaceAction(action);
      }
      setMessages((previous) => [...previous, { role: 'assistant', content: `${apply ? 'Đã thực hiện' : 'Đã bỏ đề xuất'} “${summary()}”.` }]);
      if (apply && !action) {
        if (change.resourceKey.endsWith('-files')) {
          window.dispatchEvent(new Event('lifeos:workspace-files'));
          const saved = draftFiles.current.get(change.id);
          if (saved) setSavedFile(saved);
        }
        onApplied(change.resourceKey);
      }
    } catch (reason) {
      const code = reason instanceof Error && 'code' in reason ? String(reason.code) : '';
      retainDraft = change.editable === true && code !== 'ASSISTANT_DRAFT_NOT_FOUND' &&
        (revising || ['CALENDAR_CONFLICT', 'WEEKLY_TIME_REQUIRED', 'ASSISTANT_DRAFT_BUSY', 'ASSISTANT_MISSING_REQUIRED'].includes(code));
      setError(`${summary()}. ${errorText(reason)}`);
    } finally {
      if (!retainDraft) {
        draftFiles.current.delete(change.id);
        setChanges((previous) => previous.filter((item) => item.id !== change.id));
      }
      setActiveChange(undefined);
    }
  };

  const selectTaskForEdit = async (change: Change, targetId: string) => {
    if (activeChange || busy) return;
    setActiveChange(change.id);
    setError('');
    try {
      const selected = await api<Change>(`/assistant/changes/${change.id}`, {
        method: 'PATCH', body: JSON.stringify({ targetId }),
      });
      setChanges((previous) => previous.map((item) => item.id === selected.id ? selected : item));
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setActiveChange(undefined);
    }
  };

  return <>
    <button type="button" className="assistant-launch" aria-label="Mở trợ lý LifeOS" title="Trợ lý LifeOS" onClick={open}>
      <Bot size={20} /><span>Trợ lý</span>
    </button>
    <dialog className="lifeos-assistant" ref={dialog} aria-labelledby="assistant-title">
      <div className="assistant-layout">
        <header className="assistant-header">
          <div>
            <h2 id="assistant-title"><Bot size={22} /> Trợ lý LifeOS</h2>
            <p className="assistant-context">Chat chung</p>
          </div>
          <button type="button" className="icon-button" aria-label="Đóng trợ lý" onClick={() => dialog.current?.close()}><X size={19} /></button>
        </header>
        <div className="assistant-scroll">
          {loadingChat && <p role="status">Đang tải cuộc trò chuyện…</p>}
          {!loadingChat && configured === false && <div className="assistant-welcome">
            <p>Chọn kết nối AI để bắt đầu.</p>
            <button type="button" className="soft-button" onClick={goToSettings}>Mở Cài đặt AI</button>
          </div>}
          <div role="log" aria-label="Cuộc trò chuyện">
            {messages.map((message, index) => <p key={index} className="assistant-message" data-role={message.role}>{message.content}</p>)}
          </div>
          {changes.map((change) => {
            const Editor = change.resourceKey === 'tasks' && !change.fields?.some((field) => field.key === 'targetId')
              ? TaskDraftEditor : DataDraftEditor;
            return <section key={change.id} className="assistant-draft" aria-label="Đề xuất thay đổi">
            <h3>{draftTitle(change)}</h3>
            {change.target && change.target !== change.details.title && change.target !== change.details.name && <p>{change.target}</p>}
            {change.editable ? <Editor key={change.editorRevision ?? 0} change={change} disabled={busy || Boolean(activeChange)}
              onApply={(data) => resolve(change, true, data)} onSkip={() => void resolve(change, false)}
              onTargetChange={change.resourceKey === 'tasks' && change.operation === 'update' && change.fields?.some((field) => field.key === 'targetId')
                ? (targetId) => void selectTaskForEdit(change, targetId) : undefined} /> : <>
            {previewFields(change).length > 0 && <dl>{previewFields(change).map(({ field, value }) => <div key={field}>
              <dt>{labels[field] ?? field}</dt><dd>{change.resourceKey === 'tasks' && value == null ? '' : fieldValue(field, value)}</dd>
            </div>)}</dl>}
            <div className="assistant-actions">
              <button type="button" className="primary-button" disabled={busy || Boolean(activeChange)} onClick={() => void resolve(change, true)}>
                {change.operation === 'delete' ? 'Xác nhận xóa' : 'Áp dụng'}
              </button>
              <button type="button" className="soft-button" disabled={busy || Boolean(activeChange)} onClick={() => void resolve(change, false)}>Bỏ qua</button>
            </div>
            </>}
          </section>; })}
          {(busy || activeChange) && <p role="status">{busy ? 'Trợ lý đang xử lý…' : 'Đang lưu…'}</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div ref={end} />
        </div>
        {configured && !loadingChat && <form className="assistant-compose" onSubmit={(event) => void send(event)}>
          <label htmlFor="assistant-question" className="assistant-label">Yêu cầu của bạn</label>
          <div>
            <textarea id="assistant-question" value={question} rows={2} maxLength={4000} onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault(); event.currentTarget.form?.requestSubmit();
              } }} />
            <input ref={fileInput} type="file" hidden aria-label="Chọn tệp cho trợ lý"
              onChange={(event) => { selectFile(event.target.files?.[0]); event.target.value = ''; }} />
            <button className="icon-button" type="button" disabled={busy || Boolean(activeChange)} aria-label="Đính kèm tệp"
              onClick={() => fileInput.current?.click()}><Paperclip size={17} /></button>
            <button className="primary-button" type="submit" disabled={busy || Boolean(activeChange) || (!question.trim() && !attachment)}
              aria-label="Gửi yêu cầu"><Send size={17} /></button>
          </div>
          {selectedFile && <div className="assistant-attachment">
            <span>{selectedFile.name}</span>
            {!canAnalyze(selectedFile) && <small>Chỉ lưu tệp</small>}
            {workspacePath && <button type="button" className="text-button" disabled={savingFile || selectedFile === savedFile}
              onClick={() => void saveToWorkspace(selectedFile)}>
              {selectedFile === savedFile ? 'Đã lưu vào Tài liệu' : 'Lưu vào Tài liệu'}
            </button>}
            {attachment && <button type="button" className="icon-button" title="Gỡ tệp đính kèm" aria-label="Gỡ tệp đính kèm"
              disabled={busy || savingFile} onClick={() => setAttachment(undefined)}><X size={14} /></button>}
          </div>}
          {messages.length > 0 && !busy && !activeChange && !changes.length && (
            <button type="button" className="text-button assistant-clear-history" onClick={() => void clearHistory()}>Xóa lịch sử chat</button>
          )}
          <small>Yêu cầu và dữ liệu cần thiết để xử lý sẽ được gửi tới {assistantProviders[provider]}.</small>
        </form>}
      </div>
    </dialog>
  </>;
}
