import { z } from 'zod';
import type { createAssistantActions, Draft } from '../assistant/actions.js';
import { assistantConnection } from '../assistant/connection.js';
import { prepareLocalCreate, resourceNames } from '../assistant/local-structured.js';
import { sendModel, type ModelItem } from '../assistant/provider.js';
import type { AssistantStore } from '../assistant/store.js';
import { escapeTelegramHtml, formatClockMinute, formatDurationVi } from './briefing-builder.js';

type Actions = ReturnType<typeof createAssistantActions>;

const createLead = /^(?:(?:hãy|giúp mình|giúp tôi|mình muốn|tôi muốn)\s+)*(?:thêm|tạo|ghi|lập|đặt)\s+/iu;
const resourceLead = new RegExp(`^(?:môn học|môn|lịch|phiên làm việc|${resourceNames.map(([label]) => label).join('|')})(?=$|[\\s:])`, 'iu');
const moreThanOne = /(?:[\n;]\s*|\s+(?:rồi|sau đó|đồng thời|và)\s+)(?:thêm|tạo|ghi|lập|đặt|sửa|xóa)\s/iu;
const nonCreate = /^(?:sửa|xóa|xoá|dời|chuyển|đổi|cập nhật|liệt kê|xem)(?=\s|$)/iu;
const createInput = z.strictObject({
  resource: z.string(),
  operation: z.literal('create'),
  projectId: z.uuid().optional(),
  courseId: z.uuid().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});
const lookupResources = new Set(['courses', 'projects', 'tasks', 'project-tasks', 'assignments']);

export async function prepareTelegramCreation(
  actions: Actions,
  store: AssistantStore,
  userId: string,
  text: string,
  now: string,
  timeZone: string,
  onModelNeeded?: () => void,
): Promise<{ draft?: Draft; reply?: string; warning?: string }> {
  if (!text || text.length > 1600) return { reply: 'Gõ /add kèm nội dung cần thêm, tối đa 1.600 ký tự.' };
  if (nonCreate.test(text) || moreThanOne.test(text)) {
    return { reply: 'Mỗi lệnh /add dùng để đề xuất thêm một mục. Hãy gửi từng mục riêng.' };
  }
  const request = resourceLead.test(text) ? `Thêm ${text}` : createLead.test(text) ? text : `Thêm công việc ${text}`;
  const signal = AbortSignal.timeout(25_000);
  let selectedConnection: ReturnType<typeof assistantConnection> | undefined;
  const connection = () => {
    if (!selectedConnection) {
      onModelNeeded?.();
      selectedConnection = assistantConnection(userId, store);
    }
    return selectedConnection;
  };
  const local = await prepareLocalCreate({
    actions, userId, text: request, now, timeZone, signal, connection, allowIncompleteTaskTime: true,
  });
  if (local) return local;

  const tools = actions.tools.map((tool) => {
    const resourceSchema = { type: 'string', enum: [
      ...(tool.name === 'read_lifeos' ? lookupResources : actions.textCreates.keys()),
    ] };
    const { properties, ...parameters } = tool.parameters;
    return {
      ...tool,
      parameters: { ...parameters, properties: { ...(properties as Record<string, unknown>), resource: resourceSchema } },
    };
  });
  const input: ModelItem[] = [{ role: 'user', content: request }];
  const catalog = [...actions.textCreates].map(([key, label]) => `${key}: ${label}`).join('\n');
  const instructions = `Cho LifeOS một đề xuất thêm đúng một mục. Giờ hiện tại của người dùng là ${now}.
Danh mục thao tác tạo từ văn bản:
${catalog}
Chỉ dùng operation create. Dùng read_lifeos để tra ID mục đã tồn tại và describe_lifeos_change để tra cấu trúc. Gọi propose_lifeos_change ngay khi biết loại mục. Chỉ lấy thông tin người dùng cung cấp. Để thiếu trường chưa biết. Giữ nguyên tên và nội dung. Lịch cá nhân chưa đủ ngày giờ dùng tasks với fixedSlot một phần. Không tạo đề xuất cho yêu cầu sửa, xóa hay tải tệp.`;
  let validationMessage: string | undefined;
  for (let round = 0; round < 4; round += 1) {
    const output = await sendModel(await connection(), input, instructions, tools, signal);
    const calls = output.filter((item) => item.type === 'function_call');
    input.push(...output);
    if (!calls.length) {
      if (round === 0) input.push({ role: 'user', content: 'Nếu đã biết loại mục, hãy gọi công cụ tạo đề xuất.' });
      else break;
    }
    for (const call of calls) {
      let result: unknown = { error: 'Thao tác không được hỗ trợ.' };
      try {
        const args = JSON.parse(String(call.arguments));
        if (call.name === 'read_lifeos' && lookupResources.has(args?.resource)) {
          result = await actions.read(userId, args);
        } else if (call.name === 'describe_lifeos_change' && actions.textCreates.has(args?.resource) && args.operation === 'create') {
          result = actions.describe(args);
        } else if (call.name === 'propose_lifeos_change') {
          const parsed = createInput.parse(args);
          if (actions.textCreates.has(parsed.resource)) {
            return { draft: await actions.prepare(userId, parsed) };
          }
        }
      } catch (error) {
        if (error instanceof z.ZodError || error instanceof SyntaxError) {
          result = { error: 'Dữ liệu cần đúng cấu trúc mô tả. Bỏ qua các trường chưa biết.' };
        } else {
          validationMessage = error instanceof Error ? error.message : undefined;
          result = { error: 'Không xác nhận được dữ liệu đề xuất. Kiểm tra lại thông tin và phạm vi tài khoản.' };
        }
      }
      input.push({ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(result),
        ...(call.providerId === undefined ? {} : { providerId: call.providerId }) });
    }
  }
  return { reply: validationMessage || 'Mình chưa xác định được mục cần thêm. Gõ /add kèm loại mục và thông tin bạn có.' };
}

const labels: Record<string, string> = {
  title: 'Tên', name: 'Tên môn', code: 'Mã môn', instructor: 'Giảng viên', credits: 'Tín chỉ',
  description: 'Mô tả', content: 'Nội dung', note: 'Ghi chú', date: 'Ngày', dueDate: 'Hạn chót', deadline: 'Hạn nộp',
  startDate: 'Ngày bắt đầu', endDate: 'Ngày kết thúc', fixedSlot: 'Khung giờ', weeklySlots: 'Các buổi hằng tuần',
  start: 'Bắt đầu', end: 'Kết thúc', startTime: 'Bắt đầu', endTime: 'Kết thúc', time: 'Giờ', period: 'Buổi',
  estimate: 'Ước tính', estimatedTime: 'Ước tính', durationMinutes: 'Thời lượng', commuteMinutes: 'Nghỉ sau buổi',
  category: 'Loại công việc', courseId: 'Môn học', projectId: 'Dự án', weekday: 'Thứ', room: 'Phòng',
  location: 'Địa điểm', type: 'Loại', weight: 'Tỷ trọng', schedule: 'Lịch học', blocks: 'Phiên làm việc', taskId: 'Công việc',
  assignee: 'Người phụ trách', tags: 'Thẻ', members: 'Thành viên', color: 'Màu',
};
const isPresent = (value: unknown) => value != null && value !== '';

function formatValue(key: string, value: unknown): string {
  if (Array.isArray(value)) return value.map((entry) => formatValue(key, entry)).join(' · ');
  if (value && typeof value === 'object') {
    return Object.entries(value).filter(([, item]) => isPresent(item))
      .map(([childKey, item]) => `${labels[childKey] ?? childKey} ${formatValue(childKey, item)}`).join(' · ');
  }
  if (typeof value === 'number') {
    if (key === 'start' || key === 'end') return formatClockMinute(value);
    if (key === 'weekday') return value === 7 ? 'Chủ nhật' : `Thứ ${value + 1}`;
    if (key === 'durationMinutes' || key === 'commuteMinutes') return formatDurationVi(value);
  }
  if (key === 'category') return value === 'employment' ? 'Việc làm' : 'Việc cá nhân';
  return String(value);
}

export function renderTelegramProposal(draft: Draft, warning?: string): string {
  const fields = Object.entries(draft.details).filter(([, value]) => isPresent(value));
  const missing = draft.fields?.filter((field) => field.required && !isPresent(field.value ?? draft.details[field.key])).map((field) =>
    labels[field.key] ?? field.key);
  const rows = fields.map(([key, value]) =>
    `• <b>${escapeTelegramHtml(labels[key] ?? key)}</b> ${escapeTelegramHtml(formatValue(key, value))}`);
  return [
    `<b>Đề xuất ${draft.operation === 'create' ? 'thêm' : 'đổi hạn'} ${escapeTelegramHtml(draft.resource.toLocaleLowerCase('vi'))}</b>`,
    ...(draft.target && draft.target !== draft.details.title && draft.target !== draft.details.name
      ? [escapeTelegramHtml(draft.target)] : []),
    ...rows,
    ...(warning ? [`\n${escapeTelegramHtml(warning)}`] : []),
    ...(missing?.length ? [`\n<b>Còn thiếu</b> ${escapeTelegramHtml(missing.join(', '))}`] : []),
    '\nBạn có thể bổ sung thông tin bằng một tin nhắn mới hoặc bấm Xác nhận.',
  ].join('\n');
}
