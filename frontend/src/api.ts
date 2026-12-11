export type NoticeType = 'success' | 'error' | 'info' | 'warning';

export const assistantProviders = { openai: 'OpenAI', gemini: 'Google Gemini', groq: 'GroqCloud', ollama: 'Ollama' } as const;
export type AiProvider = keyof typeof assistantProviders;
export type AssistantStatus = { configured: boolean; provider?: AiProvider };
export const supportsAssistantPdf = (provider?: AiProvider) => provider !== 'groq' && provider !== 'ollama';

export interface NoticePayload {
  message: string;
  type?: NoticeType;
  retry?: () => void;
  retryLabel?: string;
}

export type NoticeInput = string | NoticePayload;
export type NoticeHandler = (notice: NoticeInput) => void;

export interface User {
  id: string;
  email: string;
  fullName: string;
  dob: string | null;
  avatarUrl: string | null;
  phone: string | null;
  location: string | null;
  bio: string | null;
}

export interface Project {
  id: string;
  title: string;
  description: string;
  startDate: string | null;
  endDate: string | null;
  tag: string;
  priority: string;
  status: string;
  progress: number;
  daysLeft: number;
  isPinned: boolean;
  members: string[];
  createdAt?: string;
  updatedAt: string;
}

export type TaskCategory = 'employment' | 'personal';
export type PlannedTaskTime = Partial<CalendarTime> & { period?: 'sáng' | 'trưa' | 'chiều' | 'tối' };

export interface ProjectTask {
  id: string;
  projectId: string | null;
  category: TaskCategory | null;
  fixedSlot: CalendarTime | null;
  weeklySlots?: CalendarTime[] | null;
  commuteMinutes?: number;
  plannedSlot?: PlannedTaskTime | null;
  title: string;
  priority: string;
  subtasksDone: number;
  subtasksTotal: number;
  dueDate: string | null;
  assignee: string;
  status: string;
  isDone: boolean;
  completedAt: string | null;
  estimate: string;
  actual: string;
  startDay: number;
  durationDays: number;
  baselineStart: number;
  baselineDuration: number;
  dependencies: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CourseGradeComponent {
  name: string;
  score10: number | null;
  weight: number;
}

export interface Course {
  id: string;
  name: string;
  code: string;
  semester: string;
  instructor: string;
  credits: number | null;
  progress: number;
  score10: number | null;
  grade: string;
  gradeComponents?: CourseGradeComponent[];
  attendance: number;
  absences?: number | null;
  trackedSeconds?: number;
  color: string;
  status: 'Active' | 'Completed';
}

export interface CourseSession {
  id: string;
  courseId: string;
  weekday: number;
  startTime: string;
  endTime: string;
  commuteMinutes?: number;
  location: string;
  room: string;
  color: string;
}

export interface StudyLog {
  id: string;
  courseId: string | null;
  date: string;
  durationMinutes: number;
  note: string;
}

export interface Assignment {
  id: string;
  title: string;
  deadline: string | null;
  status: 'Not Started' | 'In Progress' | 'Completed' | 'Overdue' | string;
  prevStatus?: 'Not Started' | 'In Progress' | 'Overdue' | null;
  priority: 'High' | 'Medium' | 'Low' | string;
  courseId: string | null;
  estimatedTime?: string;
  dependencies?: string[];
}

export interface Exam {
  id: string;
  title: string;
  courseId: string | null;
  date: string;
  type: 'Quiz' | 'Midterm' | 'Final' | 'Certification';
  weight: number;
  prepProgress: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface StudyNote {
  id: string;
  title: string;
  courseId: string | null;
  content: string;
  date: string;
  tags: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ScheduleItem {
  id: string;
  title: string;
  time: string;
  color: string;
  date: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface StudySummary {
  semester?: string | null;
  activeCourses: number;
  totalStudyHours: number;
  pendingAssignments: number;
  assignments: number;
}

export interface PersonalState {
  streak: number;
  lastLoginDate: string;
}

export interface AvailabilityWindow {
  weekday: number;
  start: string;
  end: string;
}

export type StudyPreference = 'more' | 'less';

export interface PlanningSettings {
  availability: AvailabilityWindow[] | null;
  feedback: { courseId: string; preference: StudyPreference }[];
}

export interface CalendarTime {
  date: string;
  start: number;
  end: number;
}

export type CalendarPeriod = 'morning' | 'afternoon' | 'evening';

export type SleepTime = string
  | { mode: 'fixed' | 'irregular'; time: string }
  | { mode: 'range'; start: string; end: string };

export interface SleepHours {
  bedtime: SleepTime;
  wakeTime: SleepTime;
}

export interface CalendarSleepSchedule {
  weekday: SleepHours;
  weekend?: SleepHours;
  afterWakeMinutes?: number;
  beforeSleepMinutes?: number;
}

export interface FocusWindow {
  start: string;
  end: string;
}

export interface CalendarFocusHours {
  preferred: FocusWindow;
  fallback?: FocusWindow;
}

export interface CalendarPreferences {
  periodOrder: CalendarPeriod[];
  dailyMinutes: number;
  sessionMinutes: number;
  adaptive: boolean;
  sleep?: CalendarSleepSchedule | null;
  breakMinutes?: number;
  focusHours?: CalendarFocusHours | null;
}

export interface CalendarPreferenceSettings extends CalendarPreferences {
  defaultAvailability: AvailabilityWindow[];
}

export interface CalendarSuggestion {
  blocks: CalendarTaskInput[];
  blockedByDependencies: { taskId: string; dependencyIds: string[] }[];
  dailyMinutes: number;
  personalization: (Omit<CalendarPreferences, 'adaptive' | 'sleep'> & { adapted: boolean }) | null;
}

export interface CalendarTaskInput extends CalendarTime {
  taskId: string;
  assignment?: true;
}

export interface CalendarTaskBlock extends CalendarTaskInput {
  id: string;
}

export type CalendarBlockUpdate = CalendarTaskBlock & {
  trimmedBlocks?: CalendarTaskBlock[];
  removedBlockIds?: string[];
  trimmedMinutes?: number;
};

export interface ProjectFile {
  id: string;
  taskId: string | null;
  name: string;
  size: number;
  createdAt: string;
}

export type TelegramScenarioKind = 'morning' | 'urgent' | 'nudge' | 'evening';

export interface TelegramSettings {
  botConfigured: boolean;
  botConnectionIssue: 'missing_token' | 'missing_webhook_secret' | null;
  botUsername: string | null;
  linked: boolean;
  telegramUsername: string | null;
  telegramFirstName: string | null;
  linkedAt: string | null;
  timeZone: string;
  morningEnabled: boolean;
  eveningEnabled: boolean;
  urgentEnabled: boolean;
  nudgeEnabled: boolean;
  morningMinute: number | null;
  eveningMinute: number | null;
  nudgeLeadMinutes: number;
  schedule: {
    morningMinute: number;
    eveningMinute: number;
    quietSummary: string;
  };
}

export interface TelegramLinkCode {
  code: string;
  expiresAt: string;
  botUsername: string | null;
  deepLinkUrl: string | null;
}

export interface TelegramPreviewAction {
  id: string;
  label: string;
  kind: 'done_task' | 'done_assignment' | 'auto_schedule' | 'reschedule_tomorrow' | 'snooze_urgent' | 'open_web';
  url?: string;
}

export interface TelegramPreview {
  kind: TelegramScenarioKind;
  title: string;
  html: string;
  urgentCount: number;
  timelineCount: number;
  priorityCount: number;
  shouldNotifyAuto: boolean;
  actions: TelegramPreviewAction[];
}

const TOKEN_KEY = 'lifeos_token';
const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token: string | null) =>
  token ? localStorage.setItem(TOKEN_KEY, token) : localStorage.removeItem(TOKEN_KEY);

async function apiResponse(path: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(`${API_BASE_URL}/api${path}`, { ...options, headers });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: { message?: string; code?: string } } | null;
    if (response.status === 401 && path !== '/auth/login' && path !== '/auth/register') {
      setToken(null);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('lifeos:unauthorized'));
      }
    }
    throw Object.assign(new Error(payload?.error?.message || 'Không thể kết nối tới máy chủ.'), { code: payload?.error?.code });
  }
  return response;
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await apiResponse(path, options);
  if (response.status === 204) return undefined as T;
  return await response.json().catch(() => null) as T;
}

export const uploadWorkspaceFile = (path: string, file: File) => api<ProjectFile>(`${path}/files?name=${encodeURIComponent(file.name)}`, {
  method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
});

export async function downloadProjectFile(workspacePath: string, file: Pick<ProjectFile, 'id' | 'name'>) {
  const response = await apiResponse(`${workspacePath}/files/${file.id}`);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function signIn(email: string, password: string, mode: 'login' | 'register', fullName?: string) {
  return api<{ user: User; token: string; expiresAt: string }>(`/auth/${mode}`, {
    method: 'POST',
    body: JSON.stringify(mode === 'login' ? { email, password } : { email, password, fullName }),
  });
}

export function changePassword(currentPassword: string, newPassword: string) {
  return api<void>('/profile/password', {
    method: 'PUT',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}
