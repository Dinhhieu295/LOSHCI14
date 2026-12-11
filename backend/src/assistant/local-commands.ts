import type { createAssistantActions } from './actions.js';
import type { CalendarTime, PlannedTaskTime } from '../application/models.js';
import { calendarTimestamp } from '../application/services/calendar-planner.js';
import { HttpError } from '../http/errors.js';
import { findWorkspace, resourceNames, scheduleDate } from './local-structured.js';
import { readTaskTime } from './task-time.js';
import type { AssistantAttachment, WorkspaceKind } from './workspace.js';

type Actions = ReturnType<typeof createAssistantActions>;
type Context = { kind: WorkspaceKind; id: string };
type RecordMatch = { id: string; name?: string; title?: string; projectId?: string; code?: string; dependencies?: string[];
  category?: string; fixedSlot?: CalendarTime | null; plannedSlot?: PlannedTaskTime | null };

function itemsFrom(result: unknown): RecordMatch[] {
  if (result && typeof result === 'object' && 'items' in result && Array.isArray(result.items)) return result.items;
  return [];
}

function quotedName(value: string) {
  return value.trim().replace(/^[“"']|[”"']$/g, '');
}

function selectOne(items: RecordMatch[], query: string, label: string) {
  const wanted = quotedName(query).normalize('NFC').toLocaleLowerCase('vi');
  const exact = items.filter((item) => [item.name, item.title, item.code].some((value) =>
    value?.normalize('NFC').toLocaleLowerCase('vi') === wanted));
  const matches = exact.length ? exact : items;
  if (matches.length !== 1) throw new HttpError(400, matches.length > 1
    ? `Có nhiều ${label} trùng tên. Hãy ghi rõ môn hoặc dự án chứa mục cần dùng.`
    : `Hãy ghi rõ tên ${label} cần dùng.`, matches.length > 1 ? 'ASSISTANT_AMBIGUOUS_TARGET' : 'ASSISTANT_TARGET_NOT_FOUND');
  return matches[0]!;
}

const namedResources = [['môn học', 'courses'], ['môn', 'courses'], ...resourceNames] as const;
const completeStatus: Record<string, string> = {
  courses: 'Completed', assignments: 'Completed', projects: 'Completed', tasks: 'done', 'project-tasks': 'done',
};
const namedAction = /^(xóa|hoàn thành|đánh dấu hoàn thành|ghim|bỏ ghim)\s+(.+)$/iu;
const deadlineChange = /^(?:(?:đổi|dời|rời|chuyển|lùi|sửa|cập nhật|thay đổi)\s+(?:hạn(?:\s+(?:chót|nộp))?|deadline)|gia\s+hạn)\s+(?:(?:cho|của)\s+)?(công việc dự án|task dự án|task|bài tập|bài|công việc cá nhân|việc cá nhân|lịch đi làm|ca làm việc|ca làm|việc làm|công việc|việc)\s+(.+?)\s+(?:sang|thành|tới|đến|là)\s+(.+)$/iu;

export async function prepareDeadlineChange(
  actions: Actions, userId: string, text: string, now: string, timeZone?: string, context?: Context,
) {
  const match = deadlineChange.exec(text.trim());
  if (!match) return undefined;
  const [, label, name, when] = match;
  const category = /^(?:lịch đi làm|ca làm(?: việc)?|việc làm)$/iu.test(label!) ? 'employment' : 'personal';
  const resource = /^(?:công việc dự án|task(?: dự án)?)$/iu.test(label!) ? 'project-tasks' :
    /^bài(?: tập)?$/iu.test(label!) ? 'assignments' : 'tasks';
  const qualified = resource === 'assignments' ? /^(.+?)\s+(?:trong|của|cho|môn)\s+(?:môn(?: học)?\s+)?(.+)$/iu.exec(name!)
    : resource === 'project-tasks' ? /^(.+?)\s+(?:trong|của|thuộc)\s+dự án\s+(.+)$/iu.exec(name!) : undefined;
  const query = quotedName(qualified?.[1] ?? name!);
  const time = readTaskTime(when!, now);
  const date = 'slot' in time ? time.slot.date : undefined;
  if (!date || !('slot' in time)) throw new HttpError(400, 'Bạn ghi rõ ngày đến hạn mới nhé.', 'ASSISTANT_TARGET_NOT_FOUND');
  const workspace = qualified ? quotedName(qualified[2]!) : undefined;
  const workspaceKind = resource === 'assignments' ? 'course' : 'project';
  const workspaceId = workspace ? /^này$/iu.test(workspace) && context?.kind === workspaceKind
    ? context.id : await findWorkspace(actions, userId, workspaceKind, workspace) : undefined;
  const items = itemsFrom(await actions.read(userId, {
    resource, query, ...(workspaceId ? (resource === 'assignments' ? { courseId: workspaceId } : { projectId: workspaceId }) : {}),
  }));
  const target = selectOne(resource === 'tasks' ? items.filter((item) =>
    (item.category === 'employment') === (category === 'employment')) : items, query, label!);
  let data: Record<string, unknown>;
  if (resource === 'assignments') {
    data = { deadline: time.slot.start === undefined ? date : calendarTimestamp(date, time.slot.start, timeZone) };
  } else if (resource === 'tasks' && (target.fixedSlot || target.plannedSlot || time.slot.start !== undefined || time.period)) {
    const original = target.fixedSlot ?? target.plannedSlot;
    const start = time.slot.start ?? original?.start;
    const end = time.slot.end ?? (time.slot.start !== undefined && original?.start !== undefined && original.end !== undefined
      ? time.slot.start + original.end - original.start : original?.end);
    data = { fixedSlot: { ...original, date, start, end, ...(time.period ? { period: time.period } : {}) } };
  } else {
    data = { dueDate: date };
  }
  return actions.prepare(userId, { resource, operation: 'update', data, id: target.id,
    ...(resource === 'project-tasks' && target.projectId ? { projectId: target.projectId } : {}),
  }, context);
}

export async function prepareLocalCommand(actions: Actions, userId: string, text: string,
  context?: Context, attachment?: AssistantAttachment, now = '') {
  const command = text.trim().replace(/^(?:hãy|giúp mình|giúp tôi)\s+/iu, '').replace(/[.!]$/, '').trim()
    .replace(/^đánh dấu\s+(.+?)\s+(?:là\s+)?(?:đã xong|đã hoàn thành)$/iu, 'hoàn thành $1');
  const propose = (resource: string, operation: string, data: Record<string, unknown> = {}, id?: string) =>
    actions.prepare(userId, { resource, operation, data, id }, context, attachment);
  const moveProjectTask = /^(?:dời|chuyển)\s+task\s+(.+?)\s+sang\s+(.+)$/iu.exec(command);
  if (now && moveProjectTask) {
    const [, label, day] = moveProjectTask;
    const scoped = /^(.+?)\s+(?:trong|của)\s+dự án\s+(.+)$/iu.exec(label!);
    const query = quotedName(scoped?.[1] ?? label!);
    const projectId = scoped ? await findWorkspace(actions, userId, 'project', quotedName(scoped[2]!))
      : context?.kind === 'project' ? context.id : undefined;
    const dueDate = scheduleDate(day!, now);
    if (!dueDate) throw new HttpError(400, 'Bạn ghi rõ ngày đến hạn mới của task nhé.', 'ASSISTANT_TARGET_NOT_FOUND');
    const target = selectOne(itemsFrom(await actions.read(userId, { resource: 'project-tasks', projectId, query }, context)), query, 'task');
    return actions.prepare(userId, { resource: 'project-tasks', operation: 'update',
      id: target.id, projectId: target.projectId, data: { dueDate } }, context);
  }
  const dependency = /^cho\s+task\s+(.+?)\s+phụ thuộc vào\s+task\s+(.+)$/iu.exec(command);
  if (dependency && context?.kind === 'project') {
    const resolve = async (query: string) => selectOne(itemsFrom(await actions.read(userId, {
      resource: 'project-tasks', projectId: context.id, query,
    }, context)), query, 'task');
    const task = await resolve(dependency[1]!);
    const preceding = await resolve(dependency[2]!);
    return propose('project-tasks', 'update', { dependencies: [...new Set([...(task.dependencies ?? []), preceding.id])] }, task.id);
  }

  const theme = /^(?:bật|chuyển sang|đổi sang) (?:giao diện|chế độ) (tối|sáng)$/iu.exec(command);
  if (theme) return propose('interface', 'update', { action: 'theme', dark: theme[1]!.toLowerCase() === 'tối' });
  const reminder = /^(bật|tắt) (?:tính năng )?nhắc hạn$/iu.exec(command);
  if (reminder) return propose('interface', 'update', { action: 'reminders', enabled: reminder[1]!.toLowerCase() === 'bật' });
  if (/^(?:đổi|thay) mật khẩu$/iu.test(command)) return propose('interface', 'update', { action: 'password' });
  if (/^đăng xuất$/iu.test(command)) return propose('interface', 'update', { action: 'sign-out' });
  if (/^xóa lịch sử (?:chat|trò chuyện)$/iu.test(command)) return propose('interface', 'update', { action: 'clear-chat' });
  const openPage = /^mở (?:trang |mục )?(tổng quan|dự án|học tập|công việc|lịch trình|lịch|cài đặt(?: ai)?|hồ sơ)$/iu.exec(command);
  if (openPage) {
    const pages: Record<string, string> = { 'tổng quan': 'overview', 'dự án': 'projects', 'học tập': 'study', 'công việc': 'work',
      'lịch trình': 'calendar', lịch: 'calendar', 'cài đặt': 'settings', 'cài đặt ai': 'settings', 'hồ sơ': 'profile' };
    return propose('interface', 'update', { action: 'open', page: pages[openPage[1]!.toLowerCase()] });
  }
  const requested = namedAction.exec(command);
  if (requested) {
    const verb = requested[1]!.toLowerCase();
    const tail = requested[2]!;
    const match = namedResources.find(([name]) => tail.toLowerCase().startsWith(`${name} `));
    if (match && !/(?:^|\s)(?:rồi|sau đó|đồng thời)\s/iu.test(tail)) {
      const [label, resource] = match;
      const pins = verb === 'ghim' || verb === 'bỏ ghim';
      const labelText = tail.slice(label.length + 1);
      const qualified = resource === 'project-tasks' ? /^(.+?)\s+(?:trong|của)\s+dự án\s+(.+)$/iu.exec(labelText) : undefined;
      const explicitProject = qualified ? await findWorkspace(actions, userId, 'project', quotedName(qualified[2]!)) : undefined;
      const query = quotedName(qualified?.[1] ?? (pins ? labelText.replace(/\s+lên đầu$/iu, '') : labelText));
      if (verb === 'xóa' || (pins ? resource === 'projects' : completeStatus[resource])) {
        const current = /^này$/iu.test(query) &&
          ((context?.kind === 'course' && resource === 'courses') || (context?.kind === 'project' && resource === 'projects')) ? context : undefined;
        const courseId = context?.kind === 'course' && ['assignments', 'notes', 'exams'].includes(resource) ? context.id : undefined;
        const target = current ?? selectOne(itemsFrom(await actions.read(userId, { resource, query, courseId, projectId: explicitProject }, context)), query, label);
        const projectId = resource === 'project-tasks' && 'projectId' in target ? target.projectId : undefined;
        const data = pins ? { isPinned: verb === 'ghim' } : verb === 'xóa' ? {} : { status: completeStatus[resource] };
        return actions.prepare(userId, { resource, operation: verb === 'xóa' ? 'delete' : 'update', id: target.id, projectId, data }, context);
      }
    }
  }
  if (!context) return undefined;

  const scopeName = context.kind === 'course' ? 'môn học|môn' : 'dự án';
  const here = new RegExp(`(?:\\s+(?:của|trong|vào|cho))?\\s+(?:${scopeName}) này$`, 'iu');
  const scopedCommand = command.replace(here, '').trim();
  const { kind, id: workspaceId } = context;
  const scopedTask = async (label: string) => {
    const query = quotedName(label);
    const items = itemsFrom(await actions.read(userId, kind === 'course'
      ? { resource: 'assignments', courseId: workspaceId, query } : { resource: 'project-tasks', projectId: workspaceId, query }, context));
    return selectOne(items, query, kind === 'course' ? 'bài tập' : 'công việc').id;
  };
  const files = `${context.kind}-files`;
  if (attachment && /^(?:lưu|tải lên) (?:tệp|file|tài liệu)(?: đính kèm)?(?: vào (?:mục )?tài liệu)?$/iu.test(scopedCommand)) {
    return propose(files, 'create');
  }
  const taskFile = /^(?:lưu|tải lên) (?:tệp|file|tài liệu)(?: (?:này|đính kèm))? (?:vào|cho) (?:bài tập|task|công việc) (.+)$/iu.exec(scopedCommand);
  if (attachment && taskFile) return propose(files, 'create', { taskId: await scopedTask(taskFile[1]!) });
  const file = /^(tải xuống|xóa) (?:tệp|file|tài liệu) (.+)$/iu.exec(scopedCommand);
  if (file) {
    const query = quotedName(file[2]!);
    const items = itemsFrom(await actions.read(userId, { resource: files, query }, context));
    const target = selectOne(items, query, 'tài liệu');
    return propose(files, file[1]!.toLowerCase() === 'xóa' ? 'delete' : 'download', {}, target.id);
  }
  const rename = new RegExp(`^đổi tên (?:${scopeName}) này thành (.+)$`, 'iu').exec(command);
  if (rename) {
    const label = quotedName(rename[1]!);
    return context.kind === 'course' ? propose('courses', 'update', { name: label }, context.id)
      : propose('projects', 'update', { title: label }, context.id);
  }
  return undefined;
}
