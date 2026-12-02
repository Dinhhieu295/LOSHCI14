import type { createAssistantActions } from './actions.js';
import { findWorkspace, scheduleDate } from './local-structured.js';
import type { WorkspaceKind } from './workspace.js';

type Actions = ReturnType<typeof createAssistantActions>;
type Context = { kind: WorkspaceKind; id: string; title: string };
type Item = { title?: string; deadline?: string; dueDate?: string; status?: string; isDone?: boolean };
type Answer = { reply: string; draft?: Awaited<ReturnType<Actions['prepare']>> };

function items(result: unknown): Item[] {
  return result && typeof result === 'object' && 'items' in result && Array.isArray(result.items) ? result.items : [];
}

function addDays(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const day = '(hôm nay|ngày mai|ngày kia)';
const amount = '(một|\\d+)\\s*(phút|giờ|tiếng)';
const freeTime = new RegExp(`^${day}\\s+(?:(?:mình|tôi)\\s+)?rảnh lúc nào để học\\s+${amount}`, 'iu');
const planAssignment = new RegExp(`^xếp(?: giúp (?:mình|tôi))?\\s+${amount}\\s+làm bài(?: tập)?\\s+(.+?)\\s+vào\\s+(?:(sáng|trưa|chiều|tối)\\s+)?${day.replace('ngày mai', 'ngày mai|mai').replace('hôm nay', 'hôm nay|nay')}$`, 'iu');
const periods: Record<string, { start: number; end: number }> = {
  sáng: { start: 0, end: 720 }, trưa: { start: 660, end: 840 },
  chiều: { start: 720, end: 1080 }, tối: { start: 1080, end: 1440 },
};

export async function answerLocalQuery(actions: Actions, userId: string, input: string, now: string, context?: Context): Promise<Answer | undefined> {
  const text = input.trim().replace(/[.!?]+$/u, '');
  const today = now.slice(0, 10);
  const dueTasks = /^các task nào trong dự án\s+(.+?)\s+đến hạn tuần này$/iu.exec(text)?.[1];
  if (dueTasks) {
    const id = await findWorkspace(actions, userId, 'project', dueTasks);
    const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
    const tasks = items(await actions.read(userId, { resource: 'project-tasks', projectId: id, from: addDays(today, -weekday),
      to: addDays(today, 6 - weekday) }, context)).filter((task) => !task.isDone && task.status !== 'done');
    return { reply: tasks.length ? tasks.map((task) => `- ${task.title} · ${task.dueDate}`).join('\n')
      : 'Dự án chưa có task chưa hoàn thành đến hạn tuần này.' };
  }
  if (/(?:chỉ\s+(?:cho mình\s+)?xem|xem|liệt kê)\s+(?:các\s+)?bài tập\s+sắp đến hạn$/iu.test(text)) {
    const assignments = items(await actions.read(userId, { resource: 'assignments', from: today, to: addDays(today, 7),
      ...(context?.kind === 'course' ? { courseId: context.id } : {}) }, context))
      .filter((item) => item.status !== 'Completed').sort((a, b) => (a.deadline ?? '').localeCompare(b.deadline ?? ''));
    return { reply: assignments.length ? `Bài tập chưa hoàn thành trong 7 ngày tới:\n${assignments.map((item) => `- ${item.title} · ${item.deadline?.slice(0, 10)}`).join('\n')}`
      : 'Chưa có bài tập chưa hoàn thành đến hạn trong 7 ngày tới.' };
  }
  const time = freeTime.exec(text);
  const assignment = planAssignment.exec(text);
  if (!time && !assignment) return undefined;
  const value = time?.[2] ?? assignment?.[1];
  const unit = time?.[3] ?? assignment?.[2];
  const duration = (value?.toLowerCase() === 'một' ? 1 : Number(value)) * (unit?.toLowerCase() === 'phút' ? 1 : 60);
  const date = scheduleDate((time?.[1] ?? assignment?.[5])!, now);
  if (!date || !Number.isInteger(duration) || duration < 15 || duration > 1440) {
    return { reply: 'Bạn cho mình ngày và thời lượng từ 15 phút đến 24 giờ nhé.' };
  }
  const label = assignment?.[3];
  let assignmentTitle: string | undefined;
  if (label) {
    const matches = items(await actions.read(userId, { resource: 'assignments', query: label,
      ...(context?.kind === 'course' ? { courseId: context.id } : {}) }, context));
    const exact = matches.filter((item) => item.title?.normalize('NFC').toLocaleLowerCase('vi') === label.normalize('NFC').toLocaleLowerCase('vi'));
    const candidates = exact.length ? exact : matches;
    if (candidates.length !== 1 || !candidates[0]?.title) {
      return { reply: 'Bạn ghi rõ tên bài tập hoặc mở cuộc trò chuyện của môn để mình xác định đúng bài nhé.' };
    }
    assignmentTitle = candidates[0].title;
  }
  const slots = await actions.findFreeSlots(userId, date, duration, periods[assignment?.[4]?.toLowerCase() ?? '']);
  const [slot] = slots;
  if (!slot) return { reply: `Chưa có khoảng rảnh đủ ${duration} phút. Bạn muốn đổi buổi hay đổi ngày?` };
  if (assignmentTitle) {
    const draft = await actions.prepare(userId, { resource: 'tasks', operation: 'create',
      data: { title: `Làm bài ${assignmentTitle}`.slice(0, 200), category: 'personal', fixedSlot: slot } }, context);
    return { draft, reply: 'Mình đã chọn khung giờ rảnh đầu tiên. Bạn có thể đổi giờ trên thẻ rồi bấm Áp dụng để đặt lịch.' };
  }
  return { reply: `Khung giờ rảnh đủ ${duration} phút ngày ${date}:\n${slots.map(({ start, end }) => `- ${clock(start)}–${clock(end)}`).join('\n')}` };
}
