import { z } from 'zod';
import type { PlannedTaskTime } from '../application/models.js';
import { calendarTimestamp } from '../application/services/calendar-planner.js';
import { HttpError } from '../http/errors.js';
import type { createAssistantActions, Draft } from './actions.js';
import { modelText, sendModel } from './provider.js';
import type { AiConnection } from './store.js';
import { readCourseCreation } from './course-create.js';
import { readStudySession } from './study-session.js';
import { readTaskTime, taskSlotReply } from './task-time.js';
import type { AssistantAttachment, WorkspaceKind } from './workspace.js';

type Actions = ReturnType<typeof createAssistantActions>;
type Context = { kind: WorkspaceKind; id: string; title: string };

const explicitCreate = /^(?:(?:hãy|giúp mình|giúp tôi)\s+)?(?:thêm|tạo|ghi|lập|đặt)\s+(?:mới\s+)?(?:một\s+)?([^\n]+)/iu;
const groupedRequest = /[\n;]|(?:^|\s)(?:rồi|sau đó|đồng thời)\s+(?:thêm|tạo|ghi|lập|đặt|sửa|cập nhật|đổi|dời|chuyển|xóa|hoàn thành|bắt đầu|dừng)\s/iu;
export const resourceNames = [
  ['dự án', 'projects'], ['việc cá nhân', 'tasks'], ['công việc cá nhân', 'tasks'],
  ['công việc dự án', 'project-tasks'], ['lịch đi làm hằng tuần', 'tasks'], ['lịch đi làm', 'tasks'], ['ca làm', 'tasks'],
  ['công việc', 'tasks'], ['việc', 'tasks'], ['task', 'project-tasks'], ['bài tập', 'assignments'],
  ['ghi chú', 'notes'], ['kỳ thi', 'exams'], ['lịch thi', 'exams'], ['buổi thi', 'exams'], ['sự kiện cá nhân', 'schedule'], ['sự kiện', 'schedule'],
  ['buổi học', 'course-sessions'], ['ca học', 'course-sessions'], ['lịch học', 'course-sessions'], ['nhật ký tự học', 'study-logs'],
] as const;
const courseResources = new Set(['assignments', 'notes', 'exams', 'course-sessions', 'study-logs']);
const resultSchema = z.object({ data: z.record(z.string(), z.unknown()), workspace: z.string().nullish() });
const normalize = (text: string) => text.normalize('NFC').trim().toLocaleLowerCase('vi');
const cleanName = (text: string) => text.trim().replace(/[.!]$/, '').replace(/^[“"']|[”"']$/g, '').trim();
const taskScheduleClause = /^(.+?)\s+(?:vào|lúc|từ)\s+((?:(?:lúc|từ)\s+)?(?:\d|(?:buổi|sáng|trưa|chiều|tối|ngày|hôm|mai|mốt|thứ|chủ nhật)(?=\s|[.!?]|$)).*)$/iu;
const implicitTaskSchedule = /^(.+?)\s+(\d{1,2}(?::\d{2}|\s*(?:h(?=\d|\s|$)|giờ(?=\s|$))).+)$/iu;
const dateFirstTaskSchedule = /^(.+?)\s+(?:vào\s+)?((?:(?:buổi\s+)?(?:sáng|trưa|chiều|tối)\s+)?(?:ngày\s+\S+|hôm\s+nay|thứ\s+\S+|chủ\s+nhật|mai|nay|mốt)\s+(?:lúc|vào|từ)\s+.+)$/iu;
const implicitTaskPeriod = /^(.+?)\s+((?:buổi\s+)?(?:sáng|trưa|chiều|tối)\s+(?:nay|mai|mốt|hôm nay|ngày mai|ngày kia|ngày mốt))[.!?]?$/iu;
const implicitTaskDay = /^(.+?)\s+(hôm nay|ngày mai|ngày kia|ngày mốt|thứ\s+[2-7]|chủ nhật)[.!?]?$/iu;
const taskSchedule = (text: string) => dateFirstTaskSchedule.exec(text) ?? taskScheduleClause.exec(text)
  ?? implicitTaskSchedule.exec(text) ?? implicitTaskPeriod.exec(text) ?? implicitTaskDay.exec(text);
const taskTimeQuestion = 'Bạn cho mình lại ngày và giờ nhé, ví dụ “21:00 ngày mai” hoặc “từ 19:00 đến 21:00 ngày mai”.';
const draftReply = 'Bạn điền thông tin còn thiếu ngay trên thẻ rồi bấm Áp dụng.';
const createResource = (resource: string) => resource === 'schedule' ? 'tasks' : resource;

export function blankCreateIntent(text: string) {
  const body = explicitCreate.exec(text.trim())?.[1]?.trim().replace(/[.!?]+$/u, '').replace(/\s+mới$/iu, '').toLocaleLowerCase('vi');
  if (!body) return undefined;
  if (body === 'môn' || body === 'môn học') return { resource: 'courses', operation: 'create' };
  const resource = resourceNames.find(([label]) => label === body)?.[1] ?? (body === 'lịch' ? 'tasks' : undefined);
  if (!resource) return undefined;
  const employment = resource === 'tasks' && /^(?:lịch đi làm|ca làm)/u.test(body);
  return { resource: createResource(resource), operation: 'create', ...(employment ? { data: { category: 'employment' } } : {}) };
}

export function blankTargetIntent(text: string) {
  const operation = /^(?:(?:hãy|giúp mình|giúp tôi)\s+)?(sửa|cập nhật|thay đổi|xóa)\s+(?:thông tin\s+)?(.+?)[.!?]*$/iu.exec(text.trim());
  if (!operation) return undefined;
  const key = normalize(operation[2]!);
  const resource = key === 'môn' || key === 'môn học' ? 'courses'
    : resourceNames.find(([label]) => label === key)?.[1];
  return resource ? { resource, operation: normalize(operation[1]!) === 'xóa' ? 'delete' : 'update' } : undefined;
}
export const scheduleDate = (text: string, now: string) => {
  const result = readTaskTime(text, now);
  return 'slot' in result ? result.slot.date : undefined;
};
const literalFieldLabels: Record<string, string> = {
  title: 'tên|tiêu đề', name: 'tên', description: 'mô tả', content: 'nội dung',
  instructor: 'giảng viên', semester: 'học kỳ|kỳ học', code: 'mã môn|mã',
  note: 'ghi chú', location: 'địa điểm', room: 'phòng', fullName: 'họ và tên|họ tên|tên',
  phone: 'số điện thoại|điện thoại', bio: 'tiểu sử|giới thiệu',
};
const optionalFields: Record<string, RegExp> = {
  name: /tên/iu, title: /tên|tiêu đề/iu, code: /mã(?: môn)?/iu, credits: /tín chỉ|\d+\s*tc/iu,
  instructor: /giảng viên/iu, semester: /học kỳ|kỳ học/iu, date: /ngày|hôm nay|ngày mai/iu,
  time: /giờ|\d{1,2}:\d{2}/iu, deadline: /hạn(?: nộp)?/iu, type: /loại|giữa kỳ|cuối kỳ|kiểm tra/iu,
  weekday: /thứ|chủ nhật/iu, startTime: /bắt đầu|từ/iu, endTime: /kết thúc|đến/iu,
  durationMinutes: /thời lượng|phút|tiếng|giờ/iu,
  attendance: /chuyên cần|điểm danh/iu, absences: /buổi nghỉ|buổi vắng|nghỉ học/iu,
  score10: /điểm/iu, grade: /điểm chữ/iu, gradeComponents: /đầu điểm|điểm thành phần|tỷ trọng/iu,
  studyHours: /giờ đã học/iu, aimStudyHours: /mục tiêu|giờ dự kiến/iu,
  fullName: /họ tên|họ và tên|tên/iu, dob: /ngày sinh/iu, avatarUrl: /ảnh đại diện|avatar/iu,
  phone: /điện thoại|số dt/iu, bio: /giới thiệu|tiểu sử/iu,
  description: /mô tả|nội dung/iu, tag: /nhãn|phân loại/iu,
  progress: /tiến độ|%/iu, startDate: /bắt đầu|từ ngày/iu, endDate: /kết thúc|đến ngày/iu,
  daysLeft: /còn \d+ ngày/iu, isPinned: /ghim/iu, members: /thành viên|tham gia/iu,
  dueDate: /hạn|trước ngày|ngày mai|ngày kia|tuần tới/iu, estimate: /ước tính|dự kiến|\d+\s*(?:tiếng|giờ|phút)/iu,
  estimatedTime: /ước tính|dự kiến|\d+\s*(?:tiếng|giờ|phút)/iu, assignee: /phân công|giao cho|phụ trách/iu,
  category: /ca làm|lịch đi làm|việc làm hằng tuần/iu, fixedSlot: /\d+[:h]\d*|\d+\s*giờ/iu,
  subtasksDone: /việc con|task con/iu, subtasksTotal: /việc con|task con/iu, actual: /thực tế/iu,
  startDay: /ngày bắt đầu/iu, durationDays: /kéo dài|số ngày/iu, baselineStart: /mốc ban đầu/iu,
  baselineDuration: /mốc ban đầu/iu, weight: /tỷ trọng|trọng số|%/iu,
  prepProgress: /tiến độ|chuẩn bị/iu, content: /nội dung|rằng|:\s/iu, tags: /thẻ|nhãn|#/iu,
  location: /tại|địa điểm/iu, room: /phòng/iu, color: /màu/iu, note: /ghi chú/iu,
};

type StructuredOptions = {
  actions: Actions; userId: string; connection: AiConnection | (() => Promise<AiConnection>); text: string; now: string; signal: AbortSignal;
  context?: Context; attachment?: AssistantAttachment; allowIncompleteTaskTime?: boolean; timeZone?: string;
};

async function extractFields(options: StructuredOptions, properties: Record<string, Record<string, unknown>>, instructions: string) {
  const { connection, text, now, signal } = options;
  const fieldsSchema = { type: 'object', properties, additionalProperties: false };
  const schema = { type: 'object', properties: { data: fieldsSchema, workspace: { type: ['string', 'null'] } },
    required: ['data', 'workspace'], additionalProperties: false };
  const output = await sendModel(typeof connection === 'function' ? await connection() : connection, [{ role: 'user', content: text }], `${instructions}
Thời gian địa phương hiện tại: ${now}. Chỉ ghi dữ liệu được người dùng cung cấp. Giữ nguyên tên và nội dung. Không tự tạo ID.
Chuyển ngày sang YYYY-MM-DD, giờ sang HH:mm. Trong LifeOS, 12:00 PM và 00:00 AM là 00:00 (nửa đêm), còn 12:00 là giữa trưa. Chỉ suy ra ngày từ cách nói rõ như "ngày mai", không tự điền ngày.
data chứa các trường thuộc schema đã cho.`, [], signal, { name: 'item_fields', schema });
  try { return resultSchema.parse(JSON.parse(modelText(output))); }
  catch { return undefined; }
}

function fieldsFor(text: string, fields: Record<string, unknown>, required: string[]) {
  return Object.fromEntries(Object.entries(fields.properties as Record<string, Record<string, unknown>>)
    .filter(([key]) => key !== 'courseId' && key !== 'dependencies' && (required.includes(key) || optionalFields[key]?.test(text)))
    .map(([key, { default: _default, ...field }]) => [key, field]));
}

function groundedData(extracted: Record<string, unknown>, properties: Record<string, unknown>, source: string) {
  return Object.fromEntries(Object.entries(extracted).filter(([field, value]) => {
    if (!Object.hasOwn(properties, field)) return false;
    return !Object.hasOwn(literalFieldLabels, field) || typeof value !== 'string' || normalize(source).includes(normalize(value));
  }));
}

function applyRelativeDate(data: Record<string, unknown>, properties: Record<string, unknown>, text: string, now: string) {
  const fields = ['date', 'deadline', 'dueDate', 'startDate', 'endDate'].filter((key) => Object.hasOwn(properties, key));
  const mentions = [...text.matchAll(/hôm nay|ngày mai|ngày kia|hôm qua/giu)];
  if (fields.length !== 1 || mentions.length !== 1) return;
  const field = fields[0]!;
  const offsets: Record<string, number> = { 'hôm nay': 0, 'ngày mai': 1, 'ngày kia': 2, 'hôm qua': -1 };
  const day = new Date(`${now.slice(0, 10)}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offsets[mentions[0]![0].toLowerCase()]!);
  const date = day.toISOString().slice(0, 10);
  const includesTime = /\d{1,2}:\d{2}|\d{1,2}\s*(?:giờ|h)(?=\s|p|\d|$)/iu.test(text);
  const time = includesTime && typeof data[field] === 'string' && data[field].includes('T') ? data[field].slice(10) : '';
  data[field] = date + time;
}

export async function findWorkspace(actions: Actions, userId: string, kind: WorkspaceKind, query: string) {
  const resource = kind === 'course' ? 'courses' : 'projects';
  const result = await actions.read(userId, { resource, query });
  if (result && typeof result === 'object' && 'items' in result && Array.isArray(result.items)) {
    const exact = result.items.filter((item) => [item.name, item.title, item.code].some(
      (value) => typeof value === 'string' && normalize(value) === normalize(query)));
    const item = exact.length === 1 ? exact[0] : exact.length === 0 && 'total' in result && result.total === 1 ? result.items[0] : undefined;
    if (typeof item?.id === 'string') return item.id;
  }
  throw new HttpError(400, kind === 'course' ? 'Chưa xác định được môn học. Hãy ghi rõ tên hoặc mã môn.'
    : 'Chưa xác định được dự án. Hãy ghi rõ tên dự án.');
}

const examRequest = /^(?:thêm|tạo|đặt)\s+(?:lịch thi|kỳ thi|buổi thi)(?:\s*:\s*|\s+|$)(.*)$/iu;
const examKinds: Record<string, string> = { 'giữa kỳ': 'Midterm', 'cuối kỳ': 'Final', 'kiểm tra': 'Quiz', quiz: 'Quiz', 'chứng chỉ': 'Certification' };
const examKindPattern = /^(giữa kỳ|cuối kỳ|kiểm tra|quiz|chứng chỉ)(?=\s|$)/iu;

export async function prepareExamCreation(
  actions: Actions, userId: string, text: string, now: string, timeZone?: string, context?: Context,
) {
  const request = examRequest.exec(text.trim());
  if (!request || groupedRequest.test(text)) return undefined;
  const body = request[1]!.trim().replace(/\bvào\s+lúc\s+/giu, 'lúc ');
  const standaloneTime = readTaskTime(body, now);
  const scheduled = 'slot' in standaloneTime ? undefined : taskSchedule(body);
  const time = scheduled ? readTaskTime(scheduled[2]!, now) : standaloneTime;
  const subject = ('slot' in standaloneTime ? '' : scheduled?.[1] ?? body).trim().replace(/[,\s]+$/u, '');
  const kind = examKindPattern.exec(subject)?.[1];
  const subjectWithoutKind = kind ? subject.slice(kind.length).trim() : subject;
  const course = /^(?:(.*?)\s+(?:môn|cho môn|của môn)\s+|môn\s+)(.+)$/iu.exec(subjectWithoutKind);
  const courseName = course?.[2] ? cleanName(course[2]) : undefined;
  const title = cleanName(course ? course[1] || `Thi ${kind ? normalize(kind) + ' ' : ''}${courseName}` : subject);
  const type = kind ? examKinds[normalize(kind)] : undefined;
  let courseId = courseName && /^này$/iu.test(courseName) && context?.kind === 'course' ? context.id : undefined;
  if (courseName && !/^này$/iu.test(courseName)) {
    courseId = await findWorkspace(actions, userId, 'course', courseName).catch((error: unknown) => {
      if (!(error instanceof HttpError) || error.status !== 400) throw error;
      return undefined;
    });
  }
  const slot = 'slot' in time ? time.slot : undefined;
  const date = slot?.date && (slot.start === undefined ? slot.date : calendarTimestamp(slot.date, slot.start, timeZone));
  const draft = await actions.prepare(userId, { resource: 'exams', operation: 'create', data: {
    ...(title ? { title } : {}), ...(type ? { type } : {}), ...(courseId ? { courseId } : {}), ...(date ? { date } : {}),
  } });
  return { draft, reply: 'Bạn có thể bổ sung thông tin lịch thi trên đề xuất rồi bấm Áp dụng.',
    ...(courseName && !courseId ? { warning: `Chưa tìm thấy môn ${courseName}. Hãy chọn môn trên đề xuất.` } : {}) };
}

export async function prepareLocalCreate(options: StructuredOptions): Promise<{ draft?: Draft; reply: string; warning?: string } | undefined> {
  const { actions, userId, text, now, context, attachment } = options;
  const blank = !attachment && blankCreateIntent(text);
  if (blank) return { draft: await actions.prepare(userId, blank, context), reply: draftReply };
  const course = !attachment && readCourseCreation(text, now);
  if (course) {
    return { draft: await actions.prepare(userId, { resource: 'courses', operation: 'create', data: course }, context), reply: draftReply };
  }
  if (!attachment) {
    const exam = await prepareExamCreation(actions, userId, text, now, options.timeZone, context);
    if (exam) return exam;
  }
  const log = /^ghi(?: lại)?\s+(hôm nay|ngày mai|ngày kia)\s+(?:(?:mình|tôi)\s+)?học\s+(.+?)\s+trong\s+(\d+)\s*(phút|giờ|tiếng)[.!]?$/iu.exec(text.trim());
  if (log && !attachment) {
    const date = scheduleDate(log[1]!, now);
    const minutes = Number(log[3]) * (normalize(log[4]!) === 'phút' ? 1 : 60);
    if (date && minutes >= 1 && minutes <= 1440) {
      const courseId = await findWorkspace(actions, userId, 'course', cleanName(log[2]!));
      const draft = await actions.prepare(userId, { resource: 'study-logs', operation: 'create',
        data: { courseId, date, durationMinutes: minutes } }, context);
      return { draft, reply: 'Bạn có thể kiểm tra nhật ký học rồi bấm Áp dụng.' };
    }
  }
  const body = explicitCreate.exec(text)?.[1];
  if (!body || attachment || groupedRequest.test(text)) return undefined;
  if (/(?:^|\s)phụ thuộc\s/iu.test(text)) return undefined; // Dependencies must be resolved against existing records.
  const calendarAlias = /^lịch(?:\s+cá nhân)?\s+(?!học(?:\s|$)|thi(?:\s|$)|đi làm(?:\s|$)|làm việc(?:\s|$)|trình(?:\s|$))(.+)$/iu.exec(body);
  const calendarTail = calendarAlias?.[1];
  const match = resourceNames.find(([name]) => new RegExp(`^${name}(?=\\s|[:.]|$)`, 'iu').test(body))
    ?? (calendarTail ? ['lịch', 'tasks'] as const : undefined);
  if (!match) return undefined;
  const resource = createResource(match[1]);
  const tail = (calendarTail ?? body.slice(match[0].length).trim().replace(/^mới\s+/iu, ''));
  const approve = 'Bạn có thể kiểm tra thông tin bên dưới rồi bấm Áp dụng.';
  if (resource === 'project-tasks') {
    const scoped = /^(?:(.+?)\s+)?(?:vào|trong|cho)\s+dự án\s+([^,]+)(?:,\s*hạn(?: chót| nộp)?\s+(.+))?$/iu.exec(tail);
    if (scoped) {
      const [, title, project, due] = scoped;
      const query = cleanName(project!);
      const projectId = /^này$/iu.test(query) && context?.kind === 'project' ? context.id
        : await findWorkspace(actions, userId, 'project', query);
      const dueDate = due && scheduleDate(due, now);
      if (due && !dueDate) return { reply: 'Bạn ghi rõ ngày đến hạn của task nhé.' };
      return { draft: await actions.prepare(userId, { resource, operation: 'create', projectId,
        data: { ...(title ? { title: cleanName(title) } : {}), ...(dueDate ? { dueDate } : {}) } }, context), reply: approve };
    }
  }
  if (resource === 'notes' && context?.kind === 'course') {
    const note = /^(?:cho|trong|vào) môn(?: học)? này\s*:\s*(.+)$/iu.exec(tail)?.[1];
    if (note) return { draft: await actions.prepare(userId, { resource, operation: 'create',
      data: { title: cleanName(note).slice(0, 200), content: note, date: now.slice(0, 10), courseId: context.id } }, context), reply: approve };
  }
  if (resource === 'course-sessions') {
    const { course, data } = readStudySession(tail, now);
    let courseId = context?.kind === 'course' ? context.id : undefined;
    if (course && !/^này$/iu.test(course)) {
      try { courseId = await findWorkspace(actions, userId, 'course', course); }
      catch (error) {
        if (!(error instanceof HttpError) || error.status !== 400) throw error;
        courseId = undefined;
      }
    }
    const draft = await actions.prepare(userId, {
      resource, operation: 'create', data: { ...data, ...(courseId ? { courseId } : {}) },
    }, context);
    return { draft, reply: course && !courseId
      ? 'Bạn có thể chọn môn học và bổ sung thông tin ca học ngay trên đề xuất.'
      : 'Bạn có thể kiểm tra và bổ sung thông tin ca học ngay trên đề xuất.' };
  }
  if (resource === 'tasks' && !/\s+(?:trong|của|cho)\s+dự án\s/iu.test(tail)) {
    const weekly = /^(?:lịch đi làm|ca làm)/iu.test(match[0]);
    const taskText = weekly && /^(?:vào|từ|lúc)\s/iu.test(tail) ? `Đi làm ${tail}` : tail;
    const standaloneTime = /^\d+$/u.test(taskText) ? undefined : readTaskTime(taskText, now);
    const scheduled = standaloneTime && 'slot' in standaloneTime ? null : taskSchedule(taskText);
    const time = scheduled ? readTaskTime(scheduled[2]!, now) : standaloneTime;
    if (scheduled && (!time || 'invalid' in time)) {
      if (!options.allowIncompleteTaskTime) return { reply: taskTimeQuestion };
      const title = cleanName(scheduled[1]!.replace(/^(?:tên(?: là)?\s+|:\s*)/iu, ''));
      if (title.length > 200) return { reply: 'Tên công việc cần từ 1 đến 200 ký tự.' };
      const draft = await actions.prepare(userId, { resource, operation: 'create', data: {
        ...(title ? { title } : {}), category: weekly ? 'employment' : 'personal',
      } }, context);
      return { draft, warning: 'Khung giờ chưa rõ và đang để trống.', reply: draftReply };
    }
    if (time && 'slot' in time) {
      const title = scheduled && cleanName(scheduled[1]!.replace(/^(?:tên(?: là)?\s+|:\s*)/iu, ''));
      if (title && title.length > 200) return { reply: 'Bạn cho mình tên công việc từ 1 đến 200 ký tự nhé.' };
      const { slot } = time;
      const draft = await actions.prepare(userId, {
        resource, operation: 'create',
        data: { ...(title ? { title } : {}), category: weekly ? 'employment' : 'personal',
          fixedSlot: { ...slot, ...(time.period ? { period: time.period } : {}) } },
      }, context);
      return { draft, reply: taskSlotReply(slot, time.period) };
    }
    if (weekly) return { draft: await actions.prepare(userId, { resource, operation: 'create',
      data: { title: cleanName(taskText), category: 'employment' } }, context), reply: draftReply };
  } else if (resource === 'tasks') return undefined;
  const kind = courseResources.has(resource) ? 'course' : resource === 'project-tasks' ? 'project' : undefined;
  const operation = 'create';
  const { fields } = actions.describe({ resource, operation });
  if (!fields.properties) return undefined;

  const required = (fields.required ?? []) as string[];
  const properties = fieldsFor(text, fields, required);
  const assignmentScope = resource === 'assignments'
    ? (/^(?:(.+?)\s+)?(?:cho|trong|vào)\s+môn(?:\s+học)?\s+(.+)$/iu.exec(tail)
      ?? /^(.+?)\s+cho\s+([A-Za-z]+[\d][A-Za-z\d-]*)[.!]?$/u.exec(tail)) : undefined;
  const assignmentWorkspace = assignmentScope?.[2]?.split(
    /(?:,\s*|\s+)(?=bổ sung\s|hạn(?:\s+nộp)?\s|ưu tiên\s|ước tính\s|trạng thái\s)/iu, 1)[0];
  const assignmentTitle = assignmentScope?.[1] && cleanName(assignmentScope[1].replace(/^(?:tên(?: là)?\s+|:\s*)/iu, ''));
  const directNote = resource === 'notes' && !/(?:cho|trong|vào) môn|mã môn|nhãn|thẻ|#/iu.test(tail)
    && !/(?:hôm nay|hôm qua|ngày mai|ngày \d)/iu.test(tail)
    ? /^([^:]+):\s*(.+)$/u.exec(tail) : undefined;
  const simpleTitle = !kind && Object.keys(properties).length === 1 && Object.hasOwn(properties, 'title')
    ? cleanName(tail.replace(/^(?:tên(?: là)?\s+|:\s*)/iu, '')) : undefined;
  const literal = directNote ? { title: cleanName(directNote[1]!), content: directNote[2]!.trim() }
    : simpleTitle ? { title: simpleTitle } : undefined;
  const assignmentHasDetails = assignmentScope && (assignmentWorkspace !== assignmentScope[2] ||
    Object.keys(properties).some((key) => !required.includes(key)));
  const extracted = assignmentScope && !assignmentHasDetails
    ? { data: assignmentTitle ? { title: assignmentTitle } : {}, workspace: cleanName(assignmentWorkspace!) }
    : literal ? { data: literal, workspace: null } :
      await extractFields(options, properties, `Trích các trường để tạo một mục LifeOS loại "${match[0]}". Bỏ qua mọi trường tùy chọn chưa được nêu.
${resource === 'assignments' ? 'Cụm sau "bài tập" và trước "cho môn", "trong môn" hoặc "vào môn" là tên bài tập. Chỉ trích hạn nộp nếu đã được nêu.' : ''}
${kind ? `workspace là tên hoặc mã ${kind === 'project' ? 'dự án' : 'môn học'} nếu được chỉ rõ, còn lại là null. Tên mục mới không phải tên nơi chứa nó.` : 'workspace là null.'}`);
  const data = Object.fromEntries(Object.entries(groundedData(extracted?.data ?? {}, properties, text)).filter(([, value]) =>
    value != null && (typeof value !== 'string' || value.trim())));
  if (assignmentTitle && !data.title) data.title = assignmentTitle;
  applyRelativeDate(data, properties, text, now);
  const query = assignmentWorkspace ? cleanName(assignmentWorkspace) : extracted?.workspace?.trim();
  const workspaceId = kind && query && normalize(text).includes(normalize(query)) && !/^(môn|dự án) này$/iu.test(query)
    ? await findWorkspace(actions, userId, kind, query) : context?.kind === kind ? context?.id : undefined;
  if (kind === 'course' && workspaceId) data.courseId = workspaceId;
  if (resource === 'notes' && !data.date) data.date = now.slice(0, 10);

  const missing = required.filter((key) => !Object.hasOwn(data, key));
  try {
    const draft = await actions.prepare(userId, { resource, operation, data,
      ...(kind === 'project' ? { projectId: workspaceId } : {}) }, context);
    return { draft, reply: missing.length || (kind === 'project' && !workspaceId) ? draftReply : approve };
  } catch (error) {
    if (error instanceof z.ZodError) return undefined;
    throw error;
  }
}

const explicitUpdate = /^(?:(?:hãy|giúp mình|giúp tôi)\s+)?(?:sửa|cập nhật)\s+(.+?)\s*:\s*(.+)$/iu;
const openWorkEdit = /^(?:sửa|cập nhật|thay đổi)\s+(?:thông tin\s+)?(?:công việc(?:\s+cá nhân)?|việc(?:\s+cá nhân)?)\s+([^:\n]+?)[.!?]*$/iu;
const moveTask = /^(?:(?:hãy|giúp mình|giúp tôi)\s+)?(?:dời|rời|chuyển|đổi)\s+((?:lịch|công việc|việc)\s+.+?)\s+(?:sang|qua|vào)\s+(.+)$/iu;
const renameTask = /^(?:(?:hãy|giúp mình|giúp tôi)\s+)?đổi tên\s+((?:công việc|việc cá nhân)\s+.+?)\s+thành\s+(.+)$/iu;
const updateResources = [['môn học', 'courses'], ['môn', 'courses'], ['hồ sơ', 'profile'], ...resourceNames] as const;
const scheduleField = /^(?:lịch|khung giờ)\s*(?:sang|thành|:|=)\s*/iu;

async function findPersonalTask(actions: Actions, userId: string, query: string, context?: Context) {
  if (!query || query.length > 160) return undefined;
  const result = await actions.read(userId, { resource: 'tasks', query }, context);
  if (!result || typeof result !== 'object' || !('items' in result) || !Array.isArray(result.items)) return undefined;
  const exact = result.items.filter((item) => typeof item.title === 'string' && normalize(item.title) === normalize(query));
  const item = exact.length === 1 ? exact[0] : exact.length === 0 && 'total' in result && result.total === 1 ? result.items[0] : undefined;
  if (typeof item?.id === 'string') return item;
  if (result.items.length === 0 && /^đi\s+/iu.test(query)) return findPersonalTask(actions, userId, query.replace(/^đi\s+/iu, ''), context);
  return undefined;
}

export async function prepareTaskMove(actions: Actions, userId: string, text: string, now: string, context?: Context) {
  const match = moveTask.exec(text.normalize('NFC').trim());
  if (!match || groupedRequest.test(text)) return undefined;
  const target = match[1]!;
  if (/^lịch\s+(?:học|thi|đi làm|làm việc|trình)(?=\s|$)|^(?:lịch\s+)?(?:công việc|việc)\s+dự án(?=\s|$)/iu.test(target)) return undefined;
  const query = cleanName(target.replace(/^lịch\s+/iu, '').replace(/^(?:công việc|việc)(?:\s+cá nhân)?(?:\s+|$)/iu, ''));
  const item = await findPersonalTask(actions, userId, query, context);
  const time = readTaskTime(match[2]!.replace(/\s+nhé(?=[.!?]*$)/iu, ''), now);
  const current = (item?.fixedSlot ?? item?.plannedSlot) as PlannedTaskTime | undefined;
  const data: Record<string, unknown> = {};
  if ('slot' in time) {
    const date = time.slot.date ?? current?.date ?? (typeof item?.dueDate === 'string' ? item.dueDate : undefined);
    const reschedulingDay = time.slot.start === undefined && time.slot.end === undefined && !time.period;
    data.fixedSlot = { ...(reschedulingDay ? current : {}), ...time.slot,
      ...(date ? { date } : {}), ...(time.period ? { period: time.period } : {}) };
  }
  const draft = await actions.prepare(userId, { resource: 'tasks', operation: 'update', id: item?.id, data }, context);
  return { draft, reply: item ? 'Bạn có thể chỉnh ngày giờ trên thẻ rồi bấm Áp dụng.'
    : 'Chọn công việc cần dời trên thẻ để kiểm tra ngày giờ.' };
}

export function completeTaskTime(previous: string, question: string, answer: string, now: string) {
  if (question !== taskTimeQuestion || !('slot' in readTaskTime(answer, now))) return undefined;
  const requested = moveTask.exec(previous)?.[2] ?? explicitUpdate.exec(previous)?.[2]?.replace(scheduleField, '')
    ?? taskSchedule(previous)?.[2];
  return requested ? previous.slice(0, previous.lastIndexOf(requested)) + answer : undefined;
}

export async function prepareLocalUpdate(options: StructuredOptions): Promise<{
  draft?: Awaited<ReturnType<Actions['prepare']>>;
  reply: string;
} | undefined> {
  const { actions, userId, text, context, attachment, now } = options;
  if (groupedRequest.test(text) || attachment) return undefined;
  const move = await prepareTaskMove(actions, userId, text, now, context);
  if (move) return move;
  const rename = renameTask.exec(text);
  const match = rename ?? explicitUpdate.exec(text);
  if (!match) {
    const name = openWorkEdit.exec(text.trim())?.[1];
    if (!name) return undefined;
    const item = await findPersonalTask(actions, userId, cleanName(name), context);
    const draft = await actions.prepare(userId, { resource: 'tasks', operation: 'update', id: item?.id }, context);
    return { draft, reply: 'Chỉnh thông tin công việc trực tiếp trên thẻ.' };
  }
  const target = match[1]!.trim();
  const requested = rename ? `tên thành ${match[2]}` : match[2]!;
  const entry = updateResources.find(([label]) => normalize(target) === label || normalize(target).startsWith(`${label} `));
  if (!entry) return undefined;
  const [label, resource] = entry;
  const query = target.slice(label.length).trim().replace(/^[“"']|[”"']$/g, '');
  const { fields, requiresId } = actions.describe({ resource, operation: 'update' });
  if (!fields.properties) return undefined;
  const time = resource === 'tasks' && scheduleField.test(requested)
    ? readTaskTime(requested.replace(scheduleField, ''), now) : undefined;
  if (time && 'invalid' in time) return { reply: taskTimeQuestion };
  const slot = time?.slot;
  const properties = fieldsFor(requested, fields, []);
  if (!slot && !Object.keys(properties).length) return undefined;
  let id: string | undefined;
  let projectId: string | undefined;
  if (requiresId) {
    const current = /^này$/iu.test(query) && ((context?.kind === 'course' && resource === 'courses') ||
      (context?.kind === 'project' && resource === 'projects'));
    if (current) id = context?.id;
    else {
      if (!query) return { reply: `Bạn muốn cập nhật ${label} nào?` };
      const courseId = context?.kind === 'course' && courseResources.has(resource) ? context.id : undefined;
      const result = await actions.read(userId, { resource, query, courseId }, context);
      if (result && typeof result === 'object' && 'items' in result && Array.isArray(result.items)) {
        const exact = result.items.filter((item) => [item.name, item.title, item.code].some(
          (value) => typeof value === 'string' && normalize(value) === normalize(query)));
        const item = exact.length === 1 ? exact[0]
          : exact.length === 0 && 'total' in result && result.total === 1 ? result.items[0] : undefined;
        if (typeof item?.id === 'string') id = item.id;
        if (typeof item?.projectId === 'string') projectId = item.projectId;
      }
      if (!id) return { reply: `Bạn ghi rõ tên hoặc mã của ${label} cần cập nhật nhé.` };
    }
  }
  const keys = Object.keys(properties);
  const singleField = keys.length === 1 ? keys[0] : undefined;
  const labelPattern = singleField ? literalFieldLabels[singleField] : undefined;
  const literal = labelPattern && new RegExp(`^(?:${labelPattern})(?:\\s*(?:=|:|thành)\\s*|\\s+)(.+)$`, 'iu').exec(requested)?.[1];
  const extracted = slot ? { data: {} } : literal && singleField && !/^(?:để trống|bỏ trống|xóa)$/iu.test(literal)
    ? { data: { [singleField]: cleanName(literal) } }
    : await extractFields({ ...options, text: requested }, properties,
      'Trích những thay đổi người dùng yêu cầu. Chỉ đưa vào data trường được yêu cầu sửa hoặc xóa giá trị; workspace là null.');
  if (!extracted) return undefined;
  const data = groundedData(extracted.data, properties, requested);
  if (slot) {
    data.fixedSlot = { ...slot, ...(time?.period ? { period: time.period } : {}) };
  } else {
    applyRelativeDate(data, properties, requested, now);
  }
  if (!Object.keys(data).length) return undefined;
  try {
    const draft = await actions.prepare(userId, { resource, operation: 'update', id, projectId, data }, context);
    return { draft, reply: slot ? taskSlotReply(slot, time?.period) : 'Bạn có thể kiểm tra thông tin bên dưới rồi bấm Áp dụng.' };
  } catch (error) {
    if (error instanceof z.ZodError) return undefined;
    throw error;
  }
}
