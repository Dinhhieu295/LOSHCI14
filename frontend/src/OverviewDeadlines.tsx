import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { ArrowUpRight, CalendarDays, ClipboardList, FolderKanban, GraduationCap } from 'lucide-react';
import type { Assignment, Course, Exam, Project, ProjectTask, TaskCategory } from './api';
import { localDate } from './studyPlanning';
import { collectWork, dateOf, undone } from './taskCalendar';
import './overview-deadlines.css';

export type DeadlineTarget =
  | { kind: 'assignment'; id: string; courseId: string | null }
  | { kind: 'exam'; id: string; courseId: string | null }
  | { kind: 'project'; id: string }
  | { kind: 'task'; id: string; projectId: string | null; category: TaskCategory };

type Deadline = { target: DeadlineTarget; title: string; description: string; deadline: string | null };
type Filter = 'all' | 'study' | 'work';
type Bucket = 'overdue' | 'today' | 'week' | 'later' | 'undated';
type DatedDeadline = Deadline & { date: string | null; time: Date | null; days: number; bucket: Bucket };

const filters = { all: 'Tất cả', study: 'Học tập', work: 'Công việc' } as const;
const buckets = { overdue: 'Quá hạn', today: 'Hôm nay', week: '7 ngày tới', later: 'Sau 7 ngày', undated: 'Chưa đặt ngày' } as const;
const icons = { assignment: ClipboardList, exam: GraduationCap, project: FolderKanban, task: ClipboardList };
const visiblePerGroup = 5;
const dayMs = 86_400_000;
const formatDate = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
const formatTime = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function dateDeadline(entry: Deadline, now: Date, today: string): DatedDeadline | null {
  if (!entry.deadline) return { ...entry, date: null, time: null, days: 0, bucket: 'undated' };
  const time = entry.deadline.length > 10 ? new Date(entry.deadline) : null;
  if (time && Number.isNaN(time.valueOf())) return null;
  const date = time ? localDate(time) : entry.deadline;
  const days = (Date.parse(date) - Date.parse(today)) / dayMs;
  if (!Number.isFinite(days) || (entry.target.kind === 'exam' && days < 0)) return null;
  const overdue = days < 0 || (entry.target.kind === 'assignment' && days === 0 && time !== null && time < now);
  const bucket = overdue ? 'overdue' : days === 0 ? 'today' : days <= 7 ? 'week' : 'later';
  return { ...entry, date, time, days, bucket };
}

function deadlineLabel({ bucket, days }: DatedDeadline) {
  if (bucket === 'overdue') return days < 0 ? `Quá ${-days} ngày` : 'Quá hạn hôm nay';
  if (days === 0) return 'Hôm nay';
  if (days === 1) return 'Ngày mai';
  return `Còn ${days} ngày`;
}

export default function OverviewDeadlines({ projects, tasksByProject, personalTasks, courses, assignments, exams, loading, getLink }: {
  projects: Project[];
  tasksByProject: Record<string, ProjectTask[]>;
  personalTasks: ProjectTask[];
  courses: Course[];
  assignments: Assignment[];
  exams: Exam[];
  loading: boolean;
  getLink: (target: DeadlineTarget) => Pick<ComponentProps<'a'>, 'href' | 'onClick'>;
}) {
  const [now, setNow] = useState(() => new Date());
  const [filter, setFilter] = useState<Filter>('all');
  const [expanded, setExpanded] = useState<Partial<Record<Bucket, boolean>>>({});

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const today = localDate(now);
  const entries = useMemo(() => {
    const courseNames = new Map(courses.map(({ id, name }) => [id, name]));
    const studyDescription = (kind: string, courseId: string | null) =>
      [kind, courseId ? courseNames.get(courseId) : undefined].filter(Boolean).join(' · ');
    return [
      ...assignments.flatMap((item): Deadline[] => item.deadline && item.status !== 'Completed' ? [{
        target: { kind: 'assignment', id: item.id, courseId: item.courseId }, title: item.title,
        description: studyDescription('Bài tập', item.courseId), deadline: item.deadline,
      }] : []),
      ...exams.map((item): Deadline => ({
        target: { kind: 'exam', id: item.id, courseId: item.courseId }, title: item.title,
        description: studyDescription('Kỳ thi', item.courseId), deadline: item.date,
      })),
      ...projects.flatMap((project): Deadline[] => project.endDate && project.status.toLowerCase() !== 'completed' ? [{
        target: { kind: 'project', id: project.id }, title: project.title,
        description: 'Hạn dự án', deadline: project.endDate,
      }] : []),
      ...collectWork(projects, tasksByProject, personalTasks).flatMap(({ task, group }): Deadline[] => undone(task) && task.category !== 'employment' ? [{
        target: { kind: 'task', id: task.id, projectId: group.id, category: task.category ?? 'personal' }, title: task.title,
        description: group.id ? `Công việc dự án · ${group.title}` : group.title, deadline: task.dueDate,
      }] : []),
    ];
  }, [projects, tasksByProject, personalTasks, courses, assignments, exams]);

  const grouped: Record<Bucket, DatedDeadline[]> = { overdue: [], today: [], week: [], later: [], undated: [] };
  for (const entry of entries) {
    const isStudy = entry.target.kind === 'assignment' || entry.target.kind === 'exam';
    if (filter !== 'all' && (filter === 'study') !== isStudy) continue;
    const dated = dateDeadline(entry, now, today);
    if (dated) grouped[dated.bucket].push(dated);
  }
  const groups = (Object.keys(buckets) as Bucket[]).filter((bucket) => grouped[bucket].length > 0);

  return <section className="panel overview-deadlines" aria-labelledby="overview-deadlines-title" aria-busy={loading}>
    <div className="overview-deadlines-header">
      <h2 id="overview-deadlines-title">Hạn chót và lịch thi</h2>
      <div className="overview-deadlines-filters" role="group" aria-label="Lọc hạn chót">
        {(Object.keys(filters) as Filter[]).map((key) => <button key={key} type="button" aria-pressed={filter === key}
          onClick={() => { setFilter(key); setExpanded({}); }}>{filters[key]}</button>)}
      </div>
    </div>

    {groups.length ? <div className="overview-deadline-groups">
      {groups.map((bucket) => {
        const ordered = grouped[bucket].sort((a, b) => {
          const chronological = (a.date ?? '').localeCompare(b.date ?? '') ||
            (a.time?.valueOf() ?? Number.MAX_SAFE_INTEGER) - (b.time?.valueOf() ?? Number.MAX_SAFE_INTEGER);
          return (bucket === 'overdue' ? -chronological : chronological) || a.title.localeCompare(b.title, 'vi');
        });
        return <section key={bucket} className="overview-deadline-group" data-bucket={bucket} aria-label={buckets[bucket]}>
          <h3>{buckets[bucket]} <span aria-label={`${ordered.length} mục`}>{ordered.length}</span></h3>
          <ul>
            {(expanded[bucket] ? ordered : ordered.slice(0, visiblePerGroup)).map((item) => {
              const Icon = icons[item.target.kind];
              return <li key={`${item.target.kind}:${item.target.id}`}>
                <a className="overview-deadline-row" {...getLink(item.target)}>
                  <span className="overview-deadline-icon"><Icon size={17} aria-hidden="true" /></span>
                  <span className="overview-deadline-copy"><strong>{item.title}</strong><small>{item.description}</small></span>
                  <span className="overview-deadline-date">{item.date && <>
                    <strong>{deadlineLabel(item)}</strong>
                    <time dateTime={item.deadline ?? undefined}>{formatDate.format(dateOf(item.date))}{item.time && ` · ${formatTime.format(item.time)}`}</time>
                  </>}</span>
                  <ArrowUpRight className="overview-deadline-arrow" size={15} aria-hidden="true" />
                </a>
              </li>;
            })}
          </ul>
          {ordered.length > visiblePerGroup && <button className="text-button overview-deadline-more" type="button"
            aria-expanded={Boolean(expanded[bucket])} onClick={() => setExpanded((previous) => ({ ...previous, [bucket]: !previous[bucket] }))}>
            {expanded[bucket] ? 'Thu gọn' : `Xem thêm ${ordered.length - visiblePerGroup} mục`}
          </button>}
        </section>;
      })}
    </div> : <p className="overview-deadlines-empty"><CalendarDays size={19} aria-hidden="true" />
      {loading ? 'Đang tải hạn chót…' : 'Chưa có hạn chót hoặc lịch thi trong mục này.'}
    </p>}
  </section>;
}
