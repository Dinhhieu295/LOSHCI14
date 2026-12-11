import { z } from 'zod';
import { ApplicationError } from '../application/errors.js';
import type { StudyResourceName } from '../application/models.js';
import type { AppServices } from '../application/services/index.js';
import { calendarPlanningHours, calendarSleepTimes } from '../application/services/calendar-planner.js';
import { HttpError } from '../http/errors.js';
import type { TaskBlockInput, TaskCalendarRepository } from '../infrastructure/repositories/task-calendar-repository.js';
import { calendarBlocksSchema, calendarTimeSchema } from '../routes/calendar.js';
import { availabilitySchema, feedbackSchema } from '../routes/planning.js';
import { profilePatch } from '../routes/profile.js';
import { pickPresentKeys, projectPatch, projectSchema, taskPatch, taskSchema } from '../routes/projects.js';
import { newCourseSessionSchema, studySchemas, validateSessionTimes } from '../routes/study.js';
import { parsePersonalTask, personalTaskPatch, personalTaskSchema, plannedTaskTimeFields } from '../routes/tasks.js';
import { editableDraftFields, hasDraftFields, personalDraftFields, type DraftField } from './draft-fields.js';
import { addDocumentSchema, assistantWorkspace, interfaceChangeSchema, noFields, workspaceKinds,
  type AssistantAttachment, type AssistantClientAction, type WorkspaceKind } from './workspace.js';

type Row = Record<string, unknown>;
type Operation = 'create' | 'update' | 'delete' | 'download';
export type CreationInput = { resource: string; operation: 'create'; data: Row; projectId?: string };
export type UpdateInput = { resource: string; operation: 'update'; data: Row; id: string; projectId?: string };
export type Draft = {
  operation: Operation;
  resource: string;
  resourceKey: string;
  target: string;
  details: Row;
  fields?: DraftField[];
  formValues?: Row;
  creation?: CreationInput;
  update?: UpdateInput;
  apply: () => Promise<unknown>;
  revise?: (changes: Row) => Promise<Draft>;
};
type Scope = { userId: string; id?: string; projectId?: string; semester?: string; workspaceId?: string; attachment?: AssistantAttachment };
type WriteAction = {
  schema: z.ZodType<Row>;
  needsId: boolean;
  prepare: (scope: Scope, input: Row) => { details: Row; apply: () => Promise<unknown> };
};
type Resource = { label: string; workspace?: WorkspaceKind; read: (scope: Scope) => Promise<unknown>; writes?: Partial<Record<Operation, WriteAction>> };
const newCourseSessionDraftSchema = newCourseSessionSchema.partial().strict();

function write<T extends Row>(schema: z.ZodType<T>, apply: (scope: Scope, data: T) => Promise<unknown>, needsId = false) {
  return {
    schema, needsId,
    prepare: (scope: Scope, input: Row) => {
      const value = schema.parse(input);
      const details = submittedFields(value, input);
      return { details, apply: () => apply(scope, value) };
    },
  } satisfies WriteAction;
}

function submittedFields<T extends Row>(value: T, input: Row) {
  const details = pickPresentKeys(value, input);
  if (Object.keys(input).some((key) => !Object.hasOwn(details, key))) {
    throw new HttpError(400, 'Có trường dữ liệu không được hỗ trợ cho thao tác này.');
  }
  return details;
}

// Zod provides typed defaults on creation. For patches, retain only explicitly supplied fields.
function patch<T extends Row>(schema: z.ZodType<T>, apply: (scope: Scope, data: Partial<T>) => Promise<unknown>, needsId = true): WriteAction {
  return {
    schema, needsId,
    prepare: (scope, input) => {
      const details = submittedFields(schema.parse(input), input);
      if (!Object.keys(details).length) throw new HttpError(400, 'Cần có ít nhất một trường để sửa.');
      return { details, apply: () => apply(scope, details) };
    },
  };
}

const remove = (apply: (scope: Scope) => Promise<void>) => write(z.strictObject({}), apply, true);
const normalize = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd');
export const normalizeGradeName = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase().replace(/\s+/g, ' ');
const isRow = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);
const rowLabel = (row: Row) => String(row.title ?? row.name ?? row.fullName ?? row.date ?? '');
const clock = (minute: unknown) => typeof minute === 'number'
  ? `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}` : '';
const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const courseResources = new Set(['assignments', 'exams', 'notes', 'course-sessions', 'study-logs']);
const completionStatuses: Record<string, readonly string[]> = {
  tasks: ['done', 'todo'], 'project-tasks': ['done', 'todo'], assignments: ['Completed', 'Not Started'], courses: ['Completed', 'Active'],
};

export function createAssistantActions(services: AppServices, calendar: TaskCalendarRepository) {
  const calendarHours = async (userId: string) => {
    const [settings, preferences] = await Promise.all([services.planning.get(userId), calendar.preferences(userId)]);
    return { windows: settings.availability ?? calendarPlanningHours(preferences), sleep: preferences?.sleep };
  };
  const freeHours = async (userId: string) => (await calendarHours(userId)).windows;
  async function checkSchedule(userId: string, blocks: TaskBlockInput[], ignoredId?: string) {
    const { windows, sleep } = await calendarHours(userId);
    for (const block of blocks) {
      const weekday = (new Date(`${block.date}T12:00:00Z`).getUTCDay() + 6) % 7 + 1;
      if (!windows.some((window) => window.weekday === weekday &&
        block.start >= minuteOf(window.start) && block.end <= minuteOf(window.end)) ||
        calendarSleepTimes(block.date, sleep).some(({ start, end }) => block.start < end && start < block.end)) {
        throw new HttpError(409, `Phiên ngày ${block.date} ngoài khung giờ rảnh. Hãy chọn giờ khác hoặc hỏi lại người dùng.`, 'ASSISTANT_OUTSIDE_AVAILABILITY');
      }
    }
    await calendar.preview(userId, blocks, ignoredId);
  }
  const studyNames: Record<StudyResourceName, string> = {
    courses: 'Môn học', assignments: 'Bài tập', exams: 'Kỳ thi', notes: 'Ghi chú học tập',
    schedule: 'Sự kiện cá nhân', 'course-sessions': 'Buổi học hằng tuần', 'study-logs': 'Nhật ký tự học',
  };
  const studyResources = Object.fromEntries((Object.keys(studyNames) as StudyResourceName[]).map((name) => [name, {
    label: studyNames[name], read: ({ userId }) => services.study.list(userId, name),
    writes: {
      create: write<Row>(studySchemas[name], ({ userId }, data) => {
        validateSessionTimes(name, data);
        return services.study.create(userId, name, data);
      }),
      update: patch<Row>(studySchemas[name].partial(), ({ userId, id }, data) => {
        validateSessionTimes(name, data);
        return services.study.update(userId, name, id!, data);
      }),
      delete: remove(({ userId, id }) => services.study.delete(userId, name, id!)),
    },
  } satisfies Resource]));

  const workspaceResources = Object.fromEntries(workspaceKinds.flatMap((kind): [string, Resource][] => {
    const workspace = assistantWorkspace(kind);
    const { repository, title } = workspace;
    return [
      [`${kind}-files`, {
        label: `Tài liệu ${title}`, workspace: kind,
        read: ({ userId, workspaceId }) => repository.listFiles(userId, workspaceId!),
        writes: {
          create: write(addDocumentSchema, ({ userId, workspaceId, attachment }, data) =>
            repository.addFile(userId, workspaceId!, data.taskId ?? null, attachment!.name, attachment!.contents)),
          delete: remove(({ userId, workspaceId, id }) => repository.deleteFile(userId, workspaceId!, id!)),
          download: write(noFields, async ({ userId, workspaceId, id }): Promise<AssistantClientAction> => {
            const file = (await repository.listFiles(userId, workspaceId!)).find((item) => item.id === id);
            if (!file) throw new HttpError(404, 'Không tìm thấy tài liệu.');
            return { action: 'download-file', kind, workspaceId: workspaceId!, id: file.id, name: file.name };
          }, true),
        },
      }],
    ];
  }));

  const resources = new Map<string, Resource>(Object.entries({
    ...studyResources,
    ...workspaceResources,
    projects: {
      label: 'Dự án', read: ({ userId }) => services.projects.list(userId),
      writes: {
        create: write(projectSchema, ({ userId }, data) => services.projects.create(userId, data)),
        update: patch(projectPatch, ({ userId, id }, data) => services.projects.update(userId, id!, data)),
        delete: remove(({ userId, id }) => services.projects.delete(userId, id!)),
      },
    },
    'project-tasks': {
      label: 'Công việc dự án', read: async ({ userId, projectId }) => {
        if (projectId) return services.projects.listTasks(userId, projectId);
        const projects = await services.projects.list(userId);
        const results = [];
        for (const project of projects) {
          const tasks = await services.projects.listTasks(userId, project.id);
          results.push(...tasks.map((task) => ({ ...task, projectId: project.id, projectTitle: project.title })));
        }
        return results;
      },
      writes: {
        create: write(taskSchema.omit({ isMilestone: true }), ({ userId, projectId }, data) =>
          services.projects.createTask(userId, projectId!, { ...data, isMilestone: false })),
        update: patch(taskPatch.omit({ isMilestone: true }), ({ userId, projectId, id }, data) =>
          services.projects.updateTask(userId, projectId!, id!, data)),
        delete: remove(({ userId, projectId, id }) => services.projects.deleteTask(userId, projectId!, id!)),
      },
    },
    tasks: {
      label: 'Việc cá nhân và lịch đi làm', read: ({ userId }) => services.projects.listPersonalTasks(userId),
      writes: {
        create: write(personalTaskSchema, ({ userId }, data) => services.projects.createPersonalTask(userId, parsePersonalTask(data))),
        update: patch(personalTaskPatch, ({ userId, id }, data) => services.projects.updatePersonalTask(userId, id!, data)),
        delete: remove(({ userId, id }) => services.projects.deletePersonalTask(userId, id!)),
      },
    },
    'task-blocks': {
      label: 'Phiên làm việc trên lịch trình', read: ({ userId }) => calendar.list(userId),
      writes: {
        create: write(calendarBlocksSchema, ({ userId }, data) => calendar.create(userId, data.blocks)),
        update: write(calendarTimeSchema, ({ userId, id }, data) => calendar.move(userId, id!, data), true),
        delete: remove(({ userId, id }) => calendar.remove(userId, id!)),
      },
    },
    availability: {
      label: 'Khung giờ rảnh', read: ({ userId }) => freeHours(userId),
      writes: { update: write(availabilitySchema, ({ userId }, data) => services.planning.saveAvailability(userId, data.windows)) },
    },
    'study-feedback': {
      label: 'Phản hồi gợi ý học theo môn', read: async ({ userId }) => (await services.planning.get(userId)).feedback,
      writes: { update: write(feedbackSchema, ({ userId, id }, data) => services.planning.saveFeedback(userId, id!, data.preference), true) },
    },
    'study-summary': { label: 'Thống kê học tập', read: ({ userId, semester }) => services.study.summary(userId, semester) },
    interface: {
      label: 'Giao diện và phiên đăng nhập', read: async () => ({}),
      writes: { update: write(interfaceChangeSchema, async (_scope, data): Promise<AssistantClientAction> => data) },
    },
    profile: {
      label: 'Hồ sơ cá nhân', read: async ({ userId }) => {
        const { fullName, dob, avatarUrl, phone, location, bio } = await services.profile.get(userId);
        return { fullName, dob, avatarUrl, phone, location, bio };
      },
      writes: { update: patch(profilePatch, ({ userId }, data) => services.profile.update(userId, data), false) },
    },
  } satisfies Record<string, Resource>));

  const resourceKeys = [...resources.keys()];
  const catalog = [...resources].map(([key, resource]) => `${key}: ${resource.label} (${Object.keys(resource.writes ?? {}).join(', ') || 'đọc'})`).join('\n');
  const textCreates = new Map([...resources]
    .filter(([key, resource]) => resource.writes?.create && !key.endsWith('-files'))
    .map(([key, resource]) => [key, resource.label] as const));
  const args = z.strictObject({ resource: z.enum(resourceKeys), id: z.uuid().optional(), projectId: z.uuid().optional(), courseId: z.uuid().optional() });
  const readArgs = args.extend({ query: z.string().max(160).optional(), semester: z.string().max(40).optional(),
    from: z.iso.date().optional(), to: z.iso.date().optional(), offset: z.number().int().min(0).max(10000).optional() });
  const writeArgs = args.extend({ operation: z.enum(['create', 'update', 'delete', 'download']), data: z.record(z.string(), z.unknown()).optional() });
  const describeArgs = z.strictObject({ resource: z.enum(resourceKeys), operation: writeArgs.shape.operation });

  const tools = [
    { name: 'read_lifeos', description: 'Đọc dữ liệu của người dùng. Có thể tìm theo tên và theo ngày. Đọc courses để tra GPA và course-sessions để biết lịch học.', schema: readArgs },
    { name: 'describe_lifeos_change', description: 'Xem trường dữ liệu và quy tắc của một thao tác trước khi soạn đề xuất.', schema: describeArgs },
    { name: 'propose_lifeos_change', description: 'Tạo đề xuất để người dùng duyệt. Với update hoặc delete, dùng ID từ read_lifeos. Để thêm môn mới, dùng resource courses, operation create và data có name, không cần ID.', schema: writeArgs },
  ].map(({ name, description, schema }) => ({ type: 'function', name, description, strict: false, parameters: z.toJSONSchema(schema) }));

  type Context = { kind: WorkspaceKind; id: string };
  function workspaceIdFor(entry: Resource, args: { projectId?: string; courseId?: string }, context?: Context) {
    if (!entry.workspace) return undefined;
    const id = (entry.workspace === 'project' ? args.projectId : args.courseId) ?? (context?.kind === entry.workspace ? context.id : undefined);
    if (!id) throw new HttpError(400, entry.workspace === 'project' ? 'Hãy chỉ rõ dự án.' : 'Hãy chỉ rõ môn học.');
    return id;
  }

  return {
    catalog, tools, textCreates,
    async findFreeSlots(userId: string, date: string, duration: number, bounds = { start: 0, end: 1440 }) {
      const weekday = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7 + 1;
      const windows = (await freeHours(userId)).filter((window) => window.weekday === weekday)
        .map((window) => ({ date, start: Math.max(bounds.start, minuteOf(window.start)),
          end: Math.min(bounds.end, minuteOf(window.end)) }))
        .filter((window) => window.end - window.start >= duration);
      return calendar.freeSlots(userId, date, windows, duration);
    },
    async prepareGradeImport(userId: string, courseId: string, components: { name: string; weight: number }[]) {
      const getPrevious = async () => {
        const course = (await services.study.list(userId, 'courses')).find((item) => item.id === courseId);
        if (!course) throw new HttpError(404, 'Không tìm thấy môn học.');
        return Array.isArray(course.gradeComponents) ? course.gradeComponents : [];
      };
      const previous = await getPrevious();
      const scores = new Map(previous.filter(isRow).flatMap((row) => typeof row.name === 'string' && typeof row.score10 === 'number'
        ? [[normalizeGradeName(row.name), row.score10] as const] : []));
      const gradeComponents = components.map(({ name, weight }) => ({
        name, weight, score10: scores.get(normalizeGradeName(name)) ?? null,
      }));
      const draft = await this.prepare(userId, { resource: 'courses', operation: 'update', id: courseId, data: { gradeComponents } });
      return { ...draft, apply: async () => {
        if (JSON.stringify(await getPrevious()) !== JSON.stringify(previous)) {
          throw new HttpError(409, 'Bảng điểm đã thay đổi. Hãy nhập lại đầu điểm từ tệp.');
        }
        return draft.apply();
      } };
    },
    async context(userId: string, scope: { kind: 'course' | 'project'; id: string }) {
      const items = scope.kind === 'course' ? await services.study.list(userId, 'courses') : await services.projects.list(userId);
      const item = items.find((row) => row.id === scope.id);
      if (!item) throw new HttpError(404, 'Không tìm thấy môn học hoặc dự án này trong tài khoản.');
      return { ...scope, title: String('name' in item ? item.name : 'title' in item ? item.title : '') };
    },
    async read(userId: string, input: unknown, context?: Context) {
      const { resource, id, projectId, semester, query, from, to, courseId, offset = 0 } = readArgs.parse(input);
      const entry = resources.get(resource)!;
      const workspaceId = workspaceIdFor(entry, { projectId, courseId }, context);
      const selectedProject = projectId ?? (resource === 'project-tasks' && context?.kind === 'project' ? context.id : undefined);
      const result = await entry.read({ userId, id, projectId: selectedProject, semester, workspaceId });
      if (!Array.isArray(result)) return result;
      const matches = result.filter((row): row is Row => {
        if (!isRow(row) || (id && row.id !== id) || (!workspaceId && courseId && row.courseId !== courseId)) return false;
        if (query && !normalize(`${rowLabel(row)} ${row.code ?? ''} ${row.projectTitle ?? ''}`).includes(normalize(query))) return false;
        const date = row.date ?? row.dueDate ?? row.deadline;
        return typeof date !== 'string' ? !from && !to : (!from || date.slice(0, 10) >= from) && (!to || date.slice(0, 10) <= to);
      });
      const items = matches.slice(offset, offset + 25).map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key,
        typeof value === 'string' && value.length > (id ? 4000 : 500) ? `${value.slice(0, id ? 4000 : 500)}…` : value,
      ])));
      return { items, total: matches.length, nextOffset: offset + items.length < matches.length ? offset + items.length : null };
    },
    describe(input: unknown) {
      const { resource, operation } = describeArgs.parse(input);
      const action = resources.get(resource)!.writes?.[operation];
      if (!action) throw new HttpError(400, 'Thao tác này không có trong LifeOS.');
      const workspace = resources.get(resource)!.workspace;
      const fields = z.toJSONSchema(action.schema, { io: 'input' });
      if (fields.properties) {
        for (const key of ['priority', 'status', 'prevStatus', 'isDone']) delete fields.properties[key];
        if (resource === 'projects') delete fields.properties.tag;
        if (resource === 'courses' && operation === 'create') delete fields.properties.progress;
      }
      return { requiresId: action.needsId, requiresProjectId: resource === 'project-tasks' || workspace === 'project',
        ...(workspace === 'course' ? { requiresCourseId: true } : {}), fields };
    },
    async prepare(userId: string, input: unknown, context?: Context, attachment?: AssistantAttachment): Promise<Draft> {
      const args = writeArgs.parse(input);
      const { resource, operation, id } = args;
      const data = { ...args.data };
      delete data.priority;
      delete data.prevStatus;
      if (operation !== 'update' || typeof data.status !== 'string' || !completionStatuses[resource]?.includes(data.status)) {
        delete data.status;
      }
      if (operation !== 'update') delete data.isDone;
      const creatingCourse = resource === 'courses' && operation === 'create';
      const schedule = creatingCourse && data.schedule != null ? newCourseSessionDraftSchema.parse(data.schedule) : undefined;
      if (creatingCourse) {
        delete data.schedule;
        delete data.semester;
        delete data.progress;
      }
      if (resource === 'course-sessions') {
        delete data.periodStart;
        delete data.periodEnd;
      }
      if (resource === 'projects') {
        delete data.tag;
        if (operation === 'create') delete data.progress;
      }
      const projectId = args.projectId ?? (resource === 'project-tasks' && context?.kind === 'project' ? context.id : undefined);
      if (operation === 'create' && context?.kind === 'course' && courseResources.has(resource) && !Object.hasOwn(data, 'courseId')) {
        data.courseId = context.id;
      }
      const entry = resources.get(resource)!;
      const action = entry.writes?.[operation];
      const creatingProjectTask = resource === 'project-tasks' && operation === 'create';
      if (action?.needsId && !id && hasDraftFields(resource) && (operation === 'update' || operation === 'delete')) {
        const selectedCourse = args.courseId ?? (context?.kind === 'course' && courseResources.has(resource) ? context.id : undefined);
        const rows = await entry.read({ userId, projectId });
        const choices = Array.isArray(rows) ? rows.filter(isRow)
          .filter((row) => typeof row.id === 'string' && (!selectedCourse || row.courseId === selectedCourse)) : [];
        const fields: DraftField[] = [{
          key: 'targetId', kind: 'select', required: true, nullable: false,
          options: choices.map((row) => String(row.id)),
          optionLabels: Object.fromEntries(choices.map((row) => [String(row.id),
            [row.projectTitle, rowLabel(row), row.code].filter(Boolean).join(' · ')])),
        }, ...(operation === 'update' && resource !== 'tasks' ? editableDraftFields(resource, action.schema, false, data) : [])];
        return {
          operation, resource: entry.label, resourceKey: resource, target: '', details: data, fields,
          revise: async (changes) => {
            if (Object.keys(changes).some((key) => !fields.some((field) => field.key === key))) {
              throw new HttpError(400, 'Có trường không thể chỉnh trong đề xuất này.');
            }
            const { targetId, ...values } = changes;
            const chosen = choices.find((row) => row.id === targetId);
            if (!chosen) throw new HttpError(400, 'Chọn mục cần xử lý trên thẻ.', 'ASSISTANT_MISSING_REQUIRED');
            const revised = { ...data, ...values };
            for (const field of fields) {
              if (revised[field.key] === null && !field.nullable) delete revised[field.key];
            }
            const targetProject = projectId ?? (resource === 'project-tasks' && typeof chosen.projectId === 'string' ? chosen.projectId : undefined);
            return this.prepare(userId, { ...args, id: chosen.id, projectId: targetProject, data: revised }, context, attachment);
          },
          apply: async () => { throw new HttpError(400, 'Chọn mục trên thẻ trước khi xác nhận.', 'ASSISTANT_MISSING_REQUIRED'); },
        };
      }
      if (!action || (action.needsId && !id) || (resource === 'project-tasks' && !projectId && !creatingProjectTask)) {
        throw new HttpError(400, 'Thiếu dữ liệu cần thiết hoặc thao tác này không có trong LifeOS.');
      }
      const workspaceId = workspaceIdFor(entry, args, context);
      const addingFile = resource.endsWith('-files') && operation === 'create';
      if (addingFile && !attachment) throw new HttpError(400, 'Hãy đính kèm tệp bạn muốn lưu.');
      const scope = { userId, id, projectId, workspaceId, attachment: addingFile ? attachment : undefined };
      const editableTask = resource === 'tasks' && (operation === 'create' || operation === 'update');
      const taskSlot = editableTask && data.fixedSlot != null ? plannedTaskTimeFields.parse(data.fixedSlot) : undefined;
      const fullSlot = taskSlot?.date && taskSlot.start !== undefined && taskSlot.end !== undefined
        ? { date: taskSlot.date, start: taskSlot.start, end: taskSlot.end } : undefined;
      if (taskSlot?.start !== undefined && taskSlot.end !== undefined && taskSlot.end - taskSlot.start < 15) {
        throw new HttpError(400, 'Khung giờ cần dài ít nhất 15 phút.');
      }
      const actionData = fullSlot ? { ...data, fixedSlot: fullSlot, estimate: `${fullSlot.end - fullSlot.start}m` }
        : taskSlot || (editableTask && data.fixedSlot === null)
          ? { ...data, fixedSlot: null, plannedSlot: taskSlot && Object.keys(taskSlot).length ? taskSlot : null } : data;
      const creatingSession = resource === 'course-sessions' && operation === 'create';
      const blankTaskUpdate = editableTask && operation === 'update' && !Object.keys(actionData).length;
      const partial = (blankTaskUpdate || (operation === 'create' && hasDraftFields(resource))) && action.schema instanceof z.ZodObject
        ? action.schema.partial() : undefined;
      const { details, apply }: ReturnType<WriteAction['prepare']> = partial
        ? {
          details: submittedFields(partial.parse(actionData), actionData),
          apply: () => {
            if (blankTaskUpdate) {
              throw new HttpError(400, 'Chỉnh ít nhất một thông tin công việc trên thẻ.', 'ASSISTANT_MISSING_REQUIRED');
            }
            if (!action.schema.safeParse(actionData).success || (creatingProjectTask && !projectId)) {
              throw new HttpError(400, 'Điền các ô bắt buộc trên thẻ trước khi áp dụng.', 'ASSISTANT_MISSING_REQUIRED');
            }
            return action.prepare(scope, actionData).apply();
          },
        }
        : action.prepare(scope, actionData);
      if (resource === 'course-sessions') validateSessionTimes(resource, details);
      if (schedule) validateSessionTimes('course-sessions', schedule);
      if (resource === 'courses' && (typeof details.name === 'string' || typeof details.code === 'string')) {
        await services.study.assertCourseIdentityAvailable(userId, {
          name: typeof details.name === 'string' ? details.name : undefined,
          code: typeof details.code === 'string' ? details.code : undefined,
        }, operation === 'update' ? id : undefined);
      }
      let preview: Row = schedule ? { ...details, schedule } : details;
      if (editableTask && Object.hasOwn(details, 'plannedSlot')) {
        const { plannedSlot, ...rest } = details;
        preview = { ...rest, fixedSlot: plannedSlot ?? rest.fixedSlot };
      }
      let target = rowLabel(details);
      let original: Row | undefined;
      let validateSchedule: (() => Promise<void>) | undefined;
      if (action.needsId) {
        const rows = await (resource === 'study-feedback' ? resources.get('courses')! : entry).read(scope);
        original = Array.isArray(rows) ? rows.find((row) => isRow(row) && row.id === id) as Row | undefined : undefined;
        if (!original) throw new HttpError(404, 'Không tìm thấy mục này trong tài khoản.');
        target = rowLabel(original);
      }
      const formValues = editableTask && operation === 'update' && original ? {
        ...Object.fromEntries([...personalDraftFields].filter((key) => Object.hasOwn(original!, key))
          .map((key) => [key, original![key]])),
        fixedSlot: original.fixedSlot ?? original.plannedSlot ?? null,
      } : undefined;
      if (editableTask) {
        const category = details.category ?? original?.category;
        const slot = Object.hasOwn(details, 'fixedSlot') ? details.fixedSlot : original?.fixedSlot;
        const weeklySlots = Object.hasOwn(details, 'weeklySlots') ? details.weeklySlots : original?.weeklySlots;
        if (category === 'employment' && !slot && !weeklySlots && operation !== 'create') {
          throw new ApplicationError('WEEKLY_TIME_REQUIRED', 'Chọn ngày bắt đầu và khung giờ cho lịch hằng tuần.');
        }
      }
      if (resource === 'project-tasks' && projectId) {
        const project = await services.projects.get(userId, projectId);
        target = [project.title, target].filter(Boolean).join(' / ');
      }
      if (entry.workspace && workspaceId) {
        const workspaceTitle = entry.workspace === 'project'
          ? (await services.projects.get(userId, workspaceId)).title
          : (await services.study.list(userId, 'courses')).find((course) => course.id === workspaceId)?.name;
        if (!workspaceTitle) throw new HttpError(404, 'Không tìm thấy mục trong tài khoản.');
        if (typeof details.taskId === 'string') {
          const items = entry.workspace === 'project' ? await services.projects.listTasks(userId, workspaceId)
            : (await services.study.list(userId, 'assignments')).filter((item) => item.courseId === workspaceId);
          const task = items.find((item) => item.id === details.taskId);
          if (!task) throw new HttpError(404, 'Không tìm thấy công việc trong mục này.');
          preview = { ...preview, taskId: task.title };
        }
        if (addingFile) target = attachment!.name;
        target = [workspaceTitle, target].filter(Boolean).join(' / ');
      }
      const choosingCourse = creatingSession || (operation === 'create' && courseResources.has(resource) && (resource === 'exams' || !details.courseId));
      const courses = choosingCourse || typeof details.courseId === 'string' ||
        (resource === 'course-sessions' && typeof original?.courseId === 'string')
        ? await services.study.list(userId, 'courses') : [];
      if (typeof details.courseId === 'string' || (resource === 'course-sessions' && typeof original?.courseId === 'string')) {
        const courseId = details.courseId ?? original?.courseId;
        const course = courses.find((row) => row.id === courseId);
        if (creatingSession && !course) throw new HttpError(400, 'Môn học không thuộc tài khoản này.');
        if (course && details.courseId) preview = { ...preview, courseId: course.name ?? course.id };
        if (resource === 'course-sessions') {
          const session = original ?? details;
          const sessionCourse = courses.find((row) => row.id === session.courseId);
          const day = typeof session.weekday === 'number' ? session.weekday : undefined;
          const time = [session.startTime, session.endTime].filter(Boolean).join('–');
          target = [sessionCourse?.name ?? 'Buổi học', day && (day === 7 ? 'Chủ nhật' : `Thứ ${day + 1}`), time]
            .filter(Boolean).join(' · ');
        }
      }
      if (resource === 'task-blocks') {
        if (operation === 'create') {
          const { blocks } = calendarBlocksSchema.parse(details);
          validateSchedule = () => checkSchedule(userId, blocks);
        } else if (operation === 'update' && original) {
          const block: TaskBlockInput = {
            ...calendarTimeSchema.parse(details), taskId: String(original.taskId), ...(original.assignment ? { assignment: true } : {}),
          };
          validateSchedule = () => checkSchedule(userId, [block], id);
        }
        await validateSchedule?.();
        const [tasks, projectTasks, assignments] = await Promise.all([
          services.projects.listPersonalTasks(userId), resources.get('project-tasks')!.read({ userId }),
          original?.assignment || (Array.isArray(details.blocks) && details.blocks.some((block) => block.assignment))
            ? services.study.list(userId, 'assignments') : [],
        ]);
        const names = new Map([...tasks, ...assignments, ...(Array.isArray(projectTasks) ? projectTasks.filter(isRow) : [])]
          .map((task) => [task.id, task.title]));
        if (original) {
          target = `${names.get(original.taskId) ?? 'Phiên làm việc'} · ${original.date} · ${clock(original.start)}–${clock(original.end)}`;
        }
        if (Array.isArray(details.blocks)) preview = { ...preview, blocks: details.blocks.map((block: Row) => {
          const title = names.get(block.taskId);
          if (!title) throw new HttpError(404, 'Không tìm thấy công việc cần xếp giờ trong tài khoản.');
          return { ...block, taskId: title };
        }) };
      }
      const fields = operation === 'create' || operation === 'update'
        ? editableDraftFields(resource, action.schema, operation === 'update', details) : [];
      if (choosingCourse) fields.unshift({
        key: 'courseId', kind: 'select', required: creatingSession, nullable: !creatingSession,
        options: courses.map(({ id }) => id),
        optionLabels: Object.fromEntries(courses.map(({ id, name, code }) => [id, [name, code].filter(Boolean).join(' · ')])),
        value: typeof details.courseId === 'string' ? details.courseId : undefined,
      });
      if (creatingProjectTask) {
        const projects = await services.projects.list(userId);
        fields.unshift({ key: 'projectId', kind: 'select', required: true, nullable: false,
          options: projects.map((project) => project.id),
          optionLabels: Object.fromEntries(projects.map((project) => [project.id, project.title])),
          value: projectId,
        });
      }
      const revise = editableTask || fields.length
        ? async (changes: Row) => {
          const allowed = editableTask ? personalDraftFields : new Set(fields.map((field) => field.key));
          if (Object.keys(changes).some((key) => !allowed.has(key) && !(creatingCourse && key === 'schedule'))) {
            throw new HttpError(400, 'Có trường không thể chỉnh trong đề xuất này.');
          }
          const revised: Row = { ...data, ...(schedule ? { schedule } : {}), ...changes };
          const revisedProject = creatingProjectTask && typeof revised.projectId === 'string' ? revised.projectId : args.projectId;
          if (creatingProjectTask) delete revised.projectId;
          if (editableTask) {
            if (revised.estimate === null) delete revised.estimate;
            if ((Object.hasOwn(changes, 'fixedSlot') || Object.hasOwn(changes, 'weeklySlots')) && !Object.hasOwn(changes, 'dueDate')) delete revised.dueDate;
            if (Array.isArray(changes.weeklySlots)) delete revised.fixedSlot;
          }
          for (const field of fields) {
            if (revised[field.key] === null && !field.nullable && !field.required) delete revised[field.key];
          }
          return this.prepare(userId, { ...args, projectId: revisedProject, data: revised }, context, attachment);
        }
        : undefined;
      const category = details.category ?? original?.category;
      const label = editableTask ? (category === 'employment' ? 'Lịch đi làm' : 'Việc cá nhân') : entry.label;
      const creation: CreationInput | undefined = operation === 'create' && !addingFile ? {
        resource, operation, data: { ...data, ...(schedule ? { schedule } : {}) }, ...(projectId ? { projectId } : {}),
      } : undefined;
      const update: UpdateInput | undefined = operation === 'update' && id ? {
        resource, operation, id, data, ...(projectId ? { projectId } : {}),
      } : undefined;
      return { operation, resource: label, resourceKey: resource, target, details: preview, fields, formValues, creation, update, revise, apply: async () => {
        await validateSchedule?.();
        if (editableTask && category === 'employment' && operation === 'create' && !details.fixedSlot && !details.weeklySlots) {
          throw new HttpError(400, 'Chọn ngày và khung giờ cho lịch đi làm.', 'ASSISTANT_MISSING_REQUIRED');
        }
        if (schedule) {
          const parsed = newCourseSessionSchema.safeParse(schedule);
          if (!parsed.success || !studySchemas.courses.safeParse(data).success) {
            throw new HttpError(400, 'Điền thứ và khung giờ cho lịch học.', 'ASSISTANT_MISSING_REQUIRED');
          }
          return services.study.createCourseWithSession(userId, studySchemas.courses.parse(data), parsed.data);
        }
        return apply();
      } };
    },
  };
}
