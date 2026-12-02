import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, FileText, Trash2, Upload } from 'lucide-react';
import { api, downloadProjectFile, uploadWorkspaceFile, type ProjectFile, type ProjectTask } from './api';

const fileLimit = 10 * 1024 * 1024;
const message = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback;
const fileSize = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2
  ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;

type WorkspaceScope = { projectId: string; courseId?: never } | { courseId: string; projectId?: never };

export function ProjectDocuments({ projectId, courseId, tasks, taskId, onOpenTask, onBusy }: WorkspaceScope & {
  tasks: ReadonlyArray<Pick<ProjectTask, 'id' | 'title'>>;
  taskId?: string;
  onOpenTask?: (taskId: string) => void;
  onBusy?: (busy: boolean) => void;
}) {
  const [files, setFiles] = useState<ProjectFile[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const path = courseId ? `/study/courses/${courseId}` : `/projects/${projectId}`;
  const itemLabel = courseId ? 'bài tập' : 'task';

  useEffect(() => {
    const abort = new AbortController();
    api<ProjectFile[]>(`${path}/files`, { signal: abort.signal })
      .then(setFiles).catch((reason: unknown) => {
        if (!abort.signal.aborted) setError(message(reason, 'Không tải được danh sách tài liệu.'));
      });
    return () => abort.abort();
  }, [path, attempt]);

  useEffect(() => {
    const refresh = (event: Event) => {
      const destination = (event as CustomEvent<string>).detail;
      if (!destination || destination === path) setAttempt((value) => value + 1);
    };
    window.addEventListener('lifeos:workspace-files', refresh);
    return () => window.removeEventListener('lifeos:workspace-files', refresh);
  }, [path]);

  const run = async (operation: () => Promise<void>) => {
    if (busy) return;
    setError('');
    setBusy(true);
    onBusy?.(true);
    try {
      await operation();
    } catch (reason) {
      setError(message(reason, 'Thao tác với tài liệu chưa thành công.'));
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  };

  const upload = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (selected.length === 0) return;
    void run(async () => {
      const failures: string[] = [];
      for (const file of selected) {
        try {
          if (file.size === 0 || file.size > fileLimit) throw new Error('Tệp phải có nội dung và tối đa 10 MB.');
          const destination = taskId ? `${path}/${courseId ? 'assignments' : 'tasks'}/${taskId}` : path;
          const result = await uploadWorkspaceFile(destination, file);
          setFiles((current) => [result, ...(current ?? [])]);
        } catch (reason) {
          failures.push(`${file.name} — ${message(reason, 'Tải lên thất bại.')}`);
        }
      }
      setError(failures.join('\n'));
    });
  };

  const remove = (file: ProjectFile) => {
    if (!window.confirm(`Xóa tài liệu “${file.name}”?`)) return;
    void run(async () => {
      await api(`${path}/files/${file.id}`, { method: 'DELETE' });
      setFiles((current) => current?.filter((item) => item.id !== file.id) ?? []);
    });
  };

  const visible = taskId ? files?.filter((file) => file.taskId === taskId) : files;
  const titles = new Map(tasks.map((task) => [task.id, task.title]));
  return <div className="project-documents">
    <div className="project-upload">
      <input type="file" aria-label="Chọn tài liệu" multiple hidden ref={input} onChange={upload} />
      <button className="primary-button" type="button" disabled={busy || !files} onClick={() => input.current?.click()}>
        <Upload size={16} /> Tải tài liệu lên
      </button>
      <small>Tối đa 10 MB mỗi tệp</small>
    </div>
    {busy && <p role="status">Đang xử lý tài liệu…</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {!visible ? error ? <button className="soft-button" type="button" onClick={() => { setError(''); setAttempt((value) => value + 1); }}>Tải lại</button>
      : <p role="status">Đang tải tài liệu…</p>
      : visible.length === 0 ? <p className="project-section-empty">{taskId ? 'Chưa đính kèm tài liệu.' : `Tài liệu từ các ${itemLabel} sẽ xuất hiện ở đây.`}</p>
      : <ul className="project-file-list">
        {visible.map((file) => <li key={file.id}>
          <FileText size={19} />
          <div className="project-file-info">
            <strong>{file.name}</strong>
            <small>{fileSize(file.size)}{!taskId && file.taskId && titles.has(file.taskId) && <> · <button type="button" className="text-button"
              onClick={() => { if (file.taskId) onOpenTask?.(file.taskId); }}>{titles.get(file.taskId)}</button></>}</small>
          </div>
          <button type="button" className="icon-button" disabled={busy} title="Tải xuống" aria-label={`Tải xuống ${file.name}`}
            onClick={() => void run(() => downloadProjectFile(path, file))}><Download size={16} /></button>
          <button type="button" className="icon-button" disabled={busy} title="Xóa tài liệu" aria-label={`Xóa tài liệu ${file.name}`}
            onClick={() => remove(file)}><Trash2 size={16} /></button>
        </li>)}
      </ul>}
  </div>;
}
