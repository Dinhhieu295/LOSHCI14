import { useRef, useState, type FormEvent } from 'react';
import { api, type Assignment, type Course, type NoticeHandler } from './api';
import { CalendarDialog } from './CalendarEditors';
import DurationField from './DurationField';
import { durationMinutes } from './taskCalendar';

export const assignmentReminderKey = (assignment: Assignment) =>
  `lifeos:assignment-reminder:${assignment.id}:${assignment.deadline}`;

export default function AssignmentEditor({ assignment, courseId, courses, assignments, onClose, onSaved, onNotice }: {
  assignment?: Assignment;
  courseId?: string;
  courses: Pick<Course, 'id' | 'name'>[];
  assignments: Assignment[];
  onClose: () => void;
  onSaved: (assignment: Assignment) => void;
  onNotice: NoticeHandler;
}) {
  const initialDeadline = assignment?.deadline?.slice(0, 10) ?? '';
  const [title, setTitle] = useState(assignment?.title ?? '');
  const [deadline, setDeadline] = useState(initialDeadline);
  const [estimate, setEstimate] = useState<number | null>(() => durationMinutes(assignment?.estimatedTime ?? '') || null);
  const [selectedCourseId, setSelectedCourseId] = useState(assignment?.courseId ?? '');
  const [dependencies, setDependencies] = useState(assignment?.dependencies ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const candidates = courseId ? assignments.filter((item) => item.courseId === courseId && item.id !== assignment?.id) : [];

  const save = async () => {
    if (pending.current || !title.trim()) return;
    pending.current = true;
    setSaving(true);
    setError('');
    let saved: Assignment;
    try {
      saved = await api<Assignment>(assignment ? `/study/assignments/${assignment.id}` : '/study/assignments', {
        method: assignment ? 'PATCH' : 'POST',
        body: JSON.stringify({
          title: title.trim(),
          deadline: deadline === initialDeadline ? assignment?.deadline ?? null : deadline || null,
          estimatedTime: estimate ? `${estimate}m` : '0h',
          courseId: courseId || selectedCourseId || null,
          ...(courseId ? { dependencies } : {}),
        }),
      });
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Không lưu được bài tập.';
      setError(message);
      onNotice({ message, type: 'error', retry: () => void save(), retryLabel: 'Thử lưu lại' });
      return;
    } finally {
      pending.current = false;
      setSaving(false);
    }
    if (assignment) localStorage.removeItem(assignmentReminderKey(assignment));
    onSaved(saved);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save();
  };

  return <CalendarDialog title={assignment ? 'Chỉnh sửa bài tập' : 'Thêm bài tập'} busy={saving} wide onClose={onClose}>
    <form className="study-editor course-modal-editor" onSubmit={submit}>
      <fieldset className="study-form-grid assignment-form-grid" disabled={saving}>
        <label>Tên bài tập
          <input autoFocus value={title} onChange={(event) => setTitle(event.target.value)}
            required maxLength={200} placeholder="Ví dụ: Nộp báo cáo cuối kỳ" />
        </label>
        <label>Ngày nộp (tùy chọn)
          <input type="date" value={deadline} onChange={(event) => setDeadline(event.target.value)} />
        </label>
        <DurationField label="Thời lượng dự kiến" minutes={estimate} onChange={setEstimate} />
        {!courseId && <label>Môn học
          <select value={selectedCourseId} onChange={(event) => setSelectedCourseId(event.target.value)}>
            <option value="">Chưa gắn môn học</option>
            {courses.map((course) => <option key={course.id} value={course.id}>{course.name}</option>)}
          </select>
        </label>}
      </fieldset>
      {courseId && <details className="project-task-options" open={dependencies.length > 0 || undefined}>
        <summary>Phụ thuộc bài tập cùng môn{dependencies.length ? ` (${dependencies.length})` : ''}</summary>
        {candidates.length ? <div className="project-dependencies">
          {candidates.map((item) => <label key={item.id}>
            <input type="checkbox" checked={dependencies.includes(item.id)} disabled={saving} onChange={(event) => {
              const checked = event.target.checked;
              setDependencies((current) => checked ? [...current, item.id] : current.filter((id) => id !== item.id));
            }} /> {item.title}
          </label>)}
        </div> : <p>Chưa có bài tập khác trong môn này.</p>}
      </details>}
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="study-editor-actions">
        <button className="primary-button" disabled={saving || !title.trim()}>
          {saving ? 'Đang lưu…' : assignment ? 'Lưu thay đổi' : 'Thêm bài tập'}
        </button>
        <button className="soft-button" type="button" onClick={onClose} disabled={saving}>Hủy</button>
      </div>
    </form>
  </CalendarDialog>;
}
