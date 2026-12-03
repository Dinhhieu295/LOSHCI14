import { useState, type FormEvent } from 'react';
import { api, type ProjectTask } from './api';
import { CalendarDialog } from './CalendarEditors';
import DurationField from './DurationField';
import { durationMinutes } from './taskCalendar';

function createsCycle(tasks: ProjectTask[], editingId: string, dependencies: string[]) {
  const byId = new Map(tasks.map((task) => [task.id, task.dependencies ?? []]));
  const seen = new Set<string>();
  const pending = [...dependencies];
  while (pending.length) {
    const id = pending.pop()!;
    if (id === editingId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    pending.push(...(byId.get(id) ?? []));
  }
  return false;
}

export default function ProjectTaskEditor({ projectId, task, tasks = [], onClose, onSaved }: {
  projectId?: string;
  task?: ProjectTask;
  tasks?: ProjectTask[];
  onClose: () => void;
  onSaved: (task: ProjectTask) => void;
}) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [dueDate, setDueDate] = useState(task?.dueDate ?? '');
  const [estimate, setEstimate] = useState<number | null>(() => durationMinutes(task?.estimate ?? '') || null);
  const [dependencies, setDependencies] = useState(task?.dependencies ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const candidates = tasks.filter((item) => item.id !== task?.id);
  const label = projectId ? 'task' : 'công việc';

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !title.trim()) return;
    const selected = candidates.filter((item) => dependencies.includes(item.id)).map((item) => item.id);
    if (task && createsCycle(tasks, task.id, selected)) {
      setError('Các task đang phụ thuộc lẫn nhau. Hãy đổi mục phụ thuộc.');
      return;
    }
    const payload = {
      title: title.trim(),
      estimate: estimate ? `${estimate}m` : '0h',
      ...(projectId || dueDate !== (task?.dueDate ?? '') ? { dueDate: dueDate || null } : {}),
      ...(projectId ? { dependencies: selected } : {}),
    };
    setSaving(true);
    setError('');
    let saved: ProjectTask;
    try {
      const path = projectId ? `/projects/${projectId}/tasks` : '/tasks';
      saved = await api<ProjectTask>(`${path}${task ? `/${task.id}` : ''}`, {
        method: task ? 'PATCH' : 'POST', body: JSON.stringify(payload),
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không lưu được task.');
      setSaving(false);
      return;
    }
    onSaved(saved);
  };

  return <CalendarDialog title={`${task ? 'Sửa' : 'Thêm'} ${label}`} busy={saving} wide onClose={onClose}>
    <form className="study-editor course-modal-editor" onSubmit={(event) => void save(event)}>
      <fieldset disabled={saving} className="study-form-grid project-task-fields">
        <label>Tên {label}
          <input value={title} onChange={(event) => setTitle(event.target.value)} autoFocus required maxLength={200} />
        </label>
        <label>{projectId ? 'Ngày nộp (tùy chọn)' : 'Ngày dự kiến (tùy chọn)'}
          <input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
        </label>
        <DurationField label="Thời lượng dự kiến" minutes={estimate} onChange={setEstimate} />
      </fieldset>
      {projectId && <details className="project-task-options" open={dependencies.length > 0 || undefined}>
        <summary>Phụ thuộc task cùng dự án{dependencies.length ? ` (${dependencies.length})` : ''}</summary>
        {candidates.length > 0 && <p>Lịch gợi ý sẽ xếp các task được chọn trước task này.</p>}
        {candidates.length ? <div className="project-dependencies">
          {candidates.map((item) => {
            const checked = dependencies.includes(item.id);
            const blocked = Boolean(task && !checked && createsCycle(tasks, task.id, [...dependencies, item.id]));
            return <label key={item.id}>
              <input type="checkbox" checked={checked} disabled={saving || blocked} onChange={() => {
                setDependencies((current) => checked ? current.filter((id) => id !== item.id) : [...current, item.id]);
              }} /> {item.title}{blocked && ' (tạo vòng lặp)'}
            </label>;
          })}
        </div> : <p>Chưa có task khác trong dự án này.</p>}
      </details>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="study-editor-actions">
        <button className="primary-button" disabled={saving || !title.trim()}>
          {saving ? 'Đang lưu…' : task ? 'Lưu thay đổi' : `Thêm ${label}`}
        </button>
        <button type="button" className="soft-button" onClick={onClose} disabled={saving}>Hủy</button>
      </div>
    </form>
  </CalendarDialog>;
}
