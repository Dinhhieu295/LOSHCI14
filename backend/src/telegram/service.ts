import { randomBytes, randomUUID } from 'node:crypto';
import { createAssistantActions, type Draft } from '../assistant/actions.js';
import { prepareDeadlineChange } from '../assistant/local-commands.js';
import { AssistantStore } from '../assistant/store.js';
import type { AppServices } from '../application/services/index.js';
import { ApplicationError } from '../application/errors.js';
import type { AvailabilityWindow } from '../application/models.js';
import {
  calendarClock,
  calendarPlanningHours,
  calendarWeekday,
  clockMinutes,
  shiftCalendarDate,
} from '../application/services/calendar-planner.js';
import { config } from '../config.js';
import { db } from '../database/index.js';
import type { Database } from '../database/types.js';
import { HttpError } from '../http/errors.js';
import type { TaskCalendarRepository } from '../infrastructure/repositories/task-calendar-repository.js';
import type { Selectable } from 'kysely';
import {
  buildBriefingForKind,
  buildUpcomingCalendar,
  computeNotificationSchedule,
  DEFAULT_NUDGE_LEAD_MINUTES,
  escapeTelegramHtml,
  formatClockMinute,
  evaluateBriefing,
  findDueNudgeEntries,
  isQuietMinute,
  type BriefingAction,
  type BriefingSnapshot,
  type RenderedTelegramBriefing,
  type TelegramScenarioKind,
} from './briefing-builder.js';
import {
  TelegramBotClient,
  type TelegramCallbackQuery,
  type TelegramInlineButton,
  type TelegramMessage,
  type TelegramUpdate,
} from './client.js';
import { prepareTelegramCreation, renderTelegramProposal } from './create-proposal.js';

const LINK_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LINK_CODE_TTL_MS = 10 * 60 * 1000;
const ACTION_TOKEN_TTL_MS = 48 * 60 * 60 * 1000;
const CREATION_TTL_MS = 15 * 60 * 1000;
const CREATION_PENDING = 'Đề xuất đang được xử lý.';
const SCHEDULER_INTERVAL_MS = 60 * 1000;
const DEFAULT_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const HELP_COMMAND = { command: 'help', description: 'Xem hướng dẫn sử dụng' };
const START_COMMAND = { command: 'start', description: 'Mở bot hoặc liên kết với LifeOS' };
const BRIEFING_COMMANDS = [
  { command: 'today', description: 'Xem lịch và việc cần làm hôm nay' },
  { command: 'tomorrow', description: 'Xem lịch và hạn ngày mai' },
  { command: 'week', description: 'Xem lịch và hạn trong 7 ngày tới' },
  { command: 'urgent', description: 'Xem các việc có hạn gấp' },
  { command: 'evening', description: 'Xem tổng kết cuối ngày' },
] as const;
const ADD_COMMAND = { command: 'add', description: 'Đề xuất thêm một mục vào LifeOS' };
const DEADLINE_COMMAND = { command: 'deadline', description: 'Đề xuất đổi hạn công việc hoặc bài tập' };
const DEADLINE_RESOURCES = new Set(['tasks', 'project-tasks', 'assignments']);
const DEFAULT_NOTIFICATION_FLAGS = {
  morning_enabled: true,
  evening_enabled: true,
  urgent_enabled: true,
  nudge_enabled: true,
};

type TelegramSettingsRow = Selectable<Database['telegram_settings']>;
type TelegramActionToken = Selectable<Database['telegram_action_tokens']>;
type CalendarCommand = typeof BRIEFING_COMMANDS[number]['command'];
type LinkedTelegramUser = Pick<TelegramSettingsRow, 'user_id' | 'time_zone'>;
type BotConnectionIssue = 'missing_token' | 'missing_webhook_secret' | null;

function calendarCommand(value: string | undefined): value is CalendarCommand {
  return BRIEFING_COMMANDS.some(({ command }) => command === value);
}

function messageCommand(text: string) {
  return /^\/([a-z]+)(?:@\w+)?(?:\s|$)/i.exec(text)?.[1]?.toLowerCase();
}

export interface TelegramSettingsResponse {
  botConfigured: boolean;
  botConnectionIssue: BotConnectionIssue;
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
  schedule: ReturnType<typeof computeNotificationSchedule>;
}

export interface TelegramLinkCodeResponse {
  code: string;
  expiresAt: string;
  botUsername: string | null;
  deepLinkUrl: string | null;
}

export interface TelegramSettingsPatch {
  timeZone?: string;
  morningEnabled?: boolean;
  eveningEnabled?: boolean;
  urgentEnabled?: boolean;
  nudgeEnabled?: boolean;
  morningMinute?: number | null;
  eveningMinute?: number | null;
  nudgeLeadMinutes?: number;
}

function notificationSchedule(
  date: string,
  sleep: Parameters<typeof computeNotificationSchedule>[1],
  settings?: Pick<TelegramSettingsRow, 'morning_minute' | 'evening_minute'>,
) {
  const schedule = computeNotificationSchedule(date, sleep);
  return {
    ...schedule,
    morningMinute: settings?.morning_minute ?? schedule.morningMinute,
    eveningMinute: settings?.evening_minute ?? schedule.eveningMinute,
  };
}

function generateLinkCode(): string {
  const bytes = randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out += LINK_CODE_ALPHABET[bytes[i]! % LINK_CODE_ALPHABET.length];
  }
  return out;
}

function generateActionTokenId(): string {
  return randomBytes(8).toString('hex');
}

function minuteInWindow(nowMinute: number, targetMinute: number, windowSizeMinutes = 15): boolean {
  return (nowMinute - targetMinute + 1440) % 1440 < windowSizeMinutes;
}

function publicWebUrl(): string | undefined {
  const raw = config.PUBLIC_APP_URL ?? config.CORS_ORIGIN.split(',')[0]?.trim();
  return raw || undefined;
}

function isTelegramButtonSafeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1';
  } catch {
    return false;
  }
}

export class TelegramNotificationService {
  private readonly client: TelegramBotClient | null;
  private readonly assistantActions: ReturnType<typeof createAssistantActions>;
  private readonly assistantStore = new AssistantStore(config.ASSISTANT_SETTINGS_KEY);
  private resolvedBotUsername: string | null = config.TELEGRAM_BOT_USERNAME ?? null;
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private tickInProgress = false;
  private pollingController: AbortController | null = null;
  private pollingPromise: Promise<void> | null = null;

  constructor(
    private readonly services: AppServices,
    private readonly calendar: TaskCalendarRepository,
    client?: TelegramBotClient | null,
  ) {
    this.assistantActions = createAssistantActions(services, calendar);
    this.client = client !== undefined
      ? client
      : config.TELEGRAM_BOT_TOKEN
        ? new TelegramBotClient(config.TELEGRAM_BOT_TOKEN)
        : null;
  }

  private async resolveBotUsername(): Promise<string | null> {
    if (this.resolvedBotUsername) return this.resolvedBotUsername;
    if (!this.client) return null;
    try {
      const me = await this.client.getMe();
      if (me.username) this.resolvedBotUsername = me.username;
    } catch {
      // Non-fatal: web UI still works with manual /start <code> instructions.
    }
    return this.resolvedBotUsername;
  }

  private botConnectionIssue(): BotConnectionIssue {
    if (!this.client) return 'missing_token';
    if (config.NODE_ENV === 'production' && !config.TELEGRAM_POLLING && !config.TELEGRAM_WEBHOOK_SECRET) {
      return 'missing_webhook_secret';
    }
    return null;
  }

  async getSettings(userId: string): Promise<TelegramSettingsResponse> {
    const botConnectionIssue = this.botConnectionIssue();
    const [row, calendarPrefs, botUsername] = await Promise.all([
      db.selectFrom('telegram_settings').selectAll().where('user_id', '=', userId).executeTakeFirst(),
      this.calendar.preferences(userId),
      botConnectionIssue ? null : this.resolveBotUsername(),
    ]);
    const timeZone = row?.time_zone ?? DEFAULT_TIME_ZONE;
    const linked = Boolean(row?.chat_id);
    const preferences = row ?? DEFAULT_NOTIFICATION_FLAGS;
    const now = calendarClock(timeZone);
    return {
      botConfigured: Boolean(this.client),
      botConnectionIssue,
      botUsername,
      linked,
      telegramUsername: row?.telegram_username ?? null,
      telegramFirstName: row?.telegram_first_name ?? null,
      linkedAt: row?.linked_at ?? null,
      timeZone,
      morningEnabled: preferences.morning_enabled,
      eveningEnabled: preferences.evening_enabled,
      urgentEnabled: preferences.urgent_enabled,
      nudgeEnabled: preferences.nudge_enabled,
      morningMinute: row?.morning_minute ?? null,
      eveningMinute: row?.evening_minute ?? null,
      nudgeLeadMinutes: row?.nudge_lead_minutes ?? DEFAULT_NUDGE_LEAD_MINUTES,
      schedule: notificationSchedule(now.date, calendarPrefs?.sleep, row),
    };
  }

  async updateSettings(userId: string, patch: TelegramSettingsPatch): Promise<TelegramSettingsResponse> {
    if (patch.timeZone !== undefined) {
      calendarClock(patch.timeZone);
    }
    const changes = {
      ...(patch.timeZone !== undefined ? { time_zone: patch.timeZone } : {}),
      ...(patch.morningEnabled !== undefined ? { morning_enabled: patch.morningEnabled } : {}),
      ...(patch.eveningEnabled !== undefined ? { evening_enabled: patch.eveningEnabled } : {}),
      ...(patch.urgentEnabled !== undefined ? { urgent_enabled: patch.urgentEnabled } : {}),
      ...(patch.nudgeEnabled !== undefined ? { nudge_enabled: patch.nudgeEnabled } : {}),
      ...(patch.morningMinute !== undefined ? { morning_minute: patch.morningMinute } : {}),
      ...(patch.eveningMinute !== undefined ? { evening_minute: patch.eveningMinute } : {}),
      ...(patch.nudgeLeadMinutes !== undefined ? { nudge_lead_minutes: patch.nudgeLeadMinutes } : {}),
      updated_at: new Date().toISOString(),
    };
    await db.insertInto('telegram_settings')
      .values({ user_id: userId, time_zone: DEFAULT_TIME_ZONE, ...DEFAULT_NOTIFICATION_FLAGS, ...changes })
      .onConflict((conflict) => conflict.column('user_id').doUpdateSet(changes))
      .execute();

    return this.getSettings(userId);
  }

  async createLinkCode(userId: string): Promise<TelegramLinkCodeResponse> {
    if (!this.client) {
      throw new ApplicationError('TELEGRAM_NOT_CONFIGURED', 'Máy chủ chưa cấu hình bot Telegram.');
    }
    if (this.botConnectionIssue() === 'missing_webhook_secret') {
      throw new ApplicationError('TELEGRAM_NOT_CONFIGURED', 'Máy chủ chưa cấu hình webhook Telegram.');
    }
    if (config.NODE_ENV === 'production' && !config.TELEGRAM_POLLING) {
      const webhook = await this.client.getWebhookInfo();
      if (!webhook.url) {
        throw new ApplicationError('TELEGRAM_NOT_CONFIGURED', 'Bot chưa đăng ký webhook để nhận yêu cầu kết nối.');
      }
    }
    const code = generateLinkCode();
    const now = Date.now();
    const createdAt = new Date(now).toISOString();
    const expiresAt = new Date(now + LINK_CODE_TTL_MS).toISOString();

    await db.transaction().execute(async (trx) => {
      await trx.deleteFrom('telegram_link_codes').where('user_id', '=', userId).execute();
      await trx.insertInto('telegram_link_codes').values({
        code,
        user_id: userId,
        expires_at: expiresAt,
        created_at: createdAt,
      }).execute();
    });

    const botUsername = await this.resolveBotUsername();
    return {
      code,
      expiresAt,
      botUsername,
      deepLinkUrl: botUsername ? `https://t.me/${botUsername}?start=${code}` : null,
    };
  }

  async unlink(userId: string): Promise<TelegramSettingsResponse> {
    const nowIso = new Date().toISOString();
    await db.transaction().execute(async (trx) => {
      await trx.updateTable('telegram_settings')
        .set({
          chat_id: null,
          telegram_user_id: null,
          telegram_username: null,
          telegram_first_name: null,
          linked_at: null,
          updated_at: nowIso,
        })
        .where('user_id', '=', userId)
        .execute();
      await trx.deleteFrom('telegram_action_tokens').where('user_id', '=', userId).execute();
      await trx.deleteFrom('telegram_link_codes').where('user_id', '=', userId).execute();
    });
    return this.getSettings(userId);
  }

  private async loadSnapshot(userId: string, timeZone: string, completedIds: string[] = [], includeFreeSlots = true): Promise<BriefingSnapshot> {
    const now = calendarClock(timeZone);
    const [
      projects,
      personalTasks,
      coursesRaw,
      assignmentsRaw,
      examsRaw,
      sessionsRaw,
      scheduleRaw,
      taskBlocks,
      calendarPrefs,
      availabilityRow,
    ] = await Promise.all([
      this.services.projects.list(userId),
      this.services.projects.listPersonalTasks(userId),
      this.services.study.list(userId, 'courses'),
      this.services.study.list(userId, 'assignments'),
      this.services.study.list(userId, 'exams'),
      this.services.study.list(userId, 'course-sessions'),
      this.services.study.list(userId, 'schedule'),
      this.calendar.list(userId),
      this.calendar.preferences(userId),
      includeFreeSlots ? db.selectFrom('study_availability').select('windows_json').where('user_id', '=', userId).executeTakeFirst() : undefined,
    ]);

    const projectTasks = await Promise.all(
      projects.map((project) => this.services.projects.listTasks(userId, project.id)),
    );

    const planningWindows: AvailabilityWindow[] = availabilityRow
      ? JSON.parse(availabilityRow.windows_json)
      : calendarPlanningHours(calendarPrefs);
    const todayWeekday = calendarWeekday(now.date);
    const todayWindows = planningWindows
      .filter((w) => w.weekday === todayWeekday)
      .map((w) => ({
        date: now.date,
        start: Math.max(clockMinutes(w.start), now.minute),
        end: clockMinutes(w.end),
      }))
      .filter((w) => w.start + 15 <= w.end);

    const freeSlotsToday = includeFreeSlots && todayWindows.length
      ? await this.calendar.freeSlots(userId, now.date, todayWindows, 45)
      : [];

    return {
      now,
      timeZone,
      projects: projects.map((p) => ({ id: p.id, title: p.title, status: p.status, endDate: p.endDate })),
      tasks: [...personalTasks, ...projectTasks.flat()],
      courses: coursesRaw.map((c) => ({
        id: c.id,
        name: String(c.name ?? ''),
        code: typeof c.code === 'string' ? c.code : undefined,
        status: String(c.status ?? 'Active'),
      })),
      assignments: assignmentsRaw.map((a) => ({
        id: a.id,
        title: String(a.title ?? ''),
        courseId: typeof a.courseId === 'string' ? a.courseId : null,
        priority: String(a.priority ?? 'Medium'),
        deadline: typeof a.deadline === 'string' ? a.deadline : null,
        status: String(a.status ?? 'Not Started'),
        estimatedTime: typeof a.estimatedTime === 'string' ? a.estimatedTime : undefined,
        dependencies: Array.isArray(a.dependencies) ? a.dependencies.map(String) : undefined,
      })),
      exams: examsRaw.map((e) => ({
        id: e.id,
        title: String(e.title ?? ''),
        courseId: typeof e.courseId === 'string' ? e.courseId : null,
        date: String(e.date ?? ''),
        type: String(e.type ?? 'Exam'),
        weight: Number(e.weight ?? 0),
        prepProgress: Number(e.prepProgress ?? 0),
      })),
      courseSessions: sessionsRaw.map((s) => ({
        id: s.id,
        courseId: String(s.courseId ?? ''),
        weekday: Number(s.weekday ?? 1),
        startTime: String(s.startTime ?? '08:00'),
        endTime: String(s.endTime ?? '09:00'),
        restMinutes: s.commuteMinutes !== undefined ? Number(s.commuteMinutes) : 0,
        location: typeof s.location === 'string' ? s.location : undefined,
        room: typeof s.room === 'string' ? s.room : undefined,
      })),
      scheduleItems: scheduleRaw.map((s) => ({
        id: s.id,
        title: String(s.title ?? ''),
        time: String(s.time ?? ''),
        date: String(s.date ?? ''),
      })),
      taskBlocks,
      sleep: calendarPrefs?.sleep ?? null,
      freeSlotsToday,
      completedIds,
      webAppUrl: publicWebUrl(),
    };
  }

  async preview(userId: string, kind: TelegramScenarioKind = 'morning'): Promise<RenderedTelegramBriefing> {
    const settings = await db.selectFrom('telegram_settings').select('time_zone').where('user_id', '=', userId).executeTakeFirst();
    const timeZone = settings?.time_zone ?? 'Asia/Ho_Chi_Minh';
    const snapshot = await this.loadSnapshot(userId, timeZone);
    return buildBriefingForKind(snapshot, kind);
  }

  async sendTest(userId: string, kind: TelegramScenarioKind = 'morning'): Promise<{ sent: boolean; briefing: RenderedTelegramBriefing }> {
    if (!this.client) {
      throw new ApplicationError('TELEGRAM_NOT_CONFIGURED', 'Máy chủ chưa cấu hình TELEGRAM_BOT_TOKEN.');
    }
    const row = await db.selectFrom('telegram_settings').selectAll().where('user_id', '=', userId).executeTakeFirst();
    if (!row?.chat_id) {
      throw new ApplicationError('TELEGRAM_NOT_LINKED', 'Tài khoản chưa liên kết với Telegram.');
    }
    const snapshot = await this.loadSnapshot(userId, row.time_zone);
    const briefing = buildBriefingForKind(snapshot, kind);
    await this.dispatchBriefingToChat(userId, row.chat_id, briefing, { completedIds: [] });
    return { sent: true, briefing };
  }

  private async buildInlineKeyboard(
    userId: string,
    chatId: string,
    actions: BriefingAction[],
    sourceKind: TelegramScenarioKind,
    completedIds: string[],
  ): Promise<TelegramInlineButton[][]> {
    const rows: TelegramInlineButton[][] = [];
    const expiresAt = new Date(Date.now() + ACTION_TOKEN_TTL_MS).toISOString();
    const createdAt = new Date().toISOString();
    const tokenRows: {
      id: string;
      user_id: string;
      chat_id: string;
      action_kind: string;
      target_id: string | null;
      payload_json: string;
      applied_result: string | null;
      expires_at: string;
      created_at: string;
    }[] = [];

    for (const action of actions) {
      if (action.kind === 'open_web') {
        if (action.url && isTelegramButtonSafeUrl(action.url)) {
          rows.push([{ text: action.label, url: action.url }]);
        }
        continue;
      }
      const tokenId = generateActionTokenId();
      tokenRows.push({
        id: tokenId,
        user_id: userId,
        chat_id: chatId,
        action_kind: action.kind,
        target_id: action.targetId ?? null,
        payload_json: JSON.stringify({
          ...action.payload,
          sourceKind,
          completedIds,
        }),
        applied_result: null,
        expires_at: expiresAt,
        created_at: createdAt,
      });
      rows.push([{ text: action.label, callback_data: `act:${tokenId}` }]);
    }

    if (tokenRows.length) {
      await db.insertInto('telegram_action_tokens').values(tokenRows).execute();
    }
    return rows;
  }

  private async dispatchBriefingToChat(
    userId: string,
    chatId: string,
    briefing: RenderedTelegramBriefing,
    options: { completedIds: string[]; disableNotification?: boolean },
  ) {
    if (!this.client) return;
    const inlineKeyboard = await this.buildInlineKeyboard(
      userId,
      chatId,
      briefing.actions,
      briefing.kind,
      options.completedIds,
    );
    await this.client.sendMessage({
      chatId,
      text: briefing.html,
      inlineKeyboard,
      disableNotification: options.disableNotification,
    });
  }

  async handleUpdate(update: TelegramUpdate): Promise<{ handled: boolean; duplicate?: boolean }> {
    const updateKey = String(update.update_id);
    const inserted = await db.insertInto('telegram_processed_updates')
      .values({ update_id: updateKey, processed_at: new Date().toISOString() })
      .onConflict((conflict) => conflict.column('update_id').doNothing())
      .returning('update_id')
      .executeTakeFirst();

    if (!inserted) {
      return { handled: true, duplicate: true };
    }

    try {
      if (update.message) {
        await this.handleMessage(update.message);
        return { handled: true };
      }
      if (update.callback_query) {
        await this.handleCallbackQuery(update.callback_query);
        return { handled: true };
      }
    } catch (error) {
      // Read commands can be delivered again if even their error message failed to send.
      const command = messageCommand(update.message?.text?.trim() ?? '');
      const callbackData = update.callback_query?.data ?? '';
      if (calendarCommand(command) || (callbackData.startsWith('retry:') && calendarCommand(callbackData.slice(6)))) {
        await db.deleteFrom('telegram_processed_updates').where('update_id', '=', updateKey).execute();
      }
      throw error;
    }

    return { handled: false };
  }

  private async sendHelp(chatId: string, linked: boolean) {
    if (!this.client) return;
    const webUrl = publicWebUrl();
    const inlineKeyboard = !linked && webUrl && isTelegramButtonSafeUrl(webUrl)
      ? [[{ text: 'Mở cài đặt LifeOS', url: new URL('/settings', webUrl).href }]]
      : undefined;
    const connection = linked
      ? '✅ Đã liên kết với LifeOS.'
      : '🔗 Vào Cài đặt → Thông báo Telegram → Kết nối, rồi mở bot từ LifeOS hoặc gửi <code>/start MÃ_LIÊN_KẾT</code>.';

    await this.client.sendMessage({
      chatId,
      text: [
        '📘 <b>Hướng dẫn LifeOS Bot</b>',
        connection,
        '',
        `• <code>/${HELP_COMMAND.command}</code> — ${HELP_COMMAND.description}`,
        ...(linked ? [] : ['<b>Sau khi liên kết</b>']),
        ...BRIEFING_COMMANDS.map(({ command, description }) => `• <code>/${command}</code> — ${description}`),
        `• <code>/${ADD_COMMAND.command}</code> — ${ADD_COMMAND.description}`,
        `• <code>/${DEADLINE_COMMAND.command}</code> — ${DEADLINE_COMMAND.description}`,
        ...(linked ? ['• <code>/unlink</code> — Ngắt kết nối Telegram'] : []),
      ].join('\n'),
      inlineKeyboard,
    });
  }

  private async handleMessage(message: TelegramMessage) {
    if (!this.client || message.chat.type !== 'private') return;
    const chatId = String(message.chat.id);
    const rawText = (message.text ?? '').trim();
    if (!rawText) return;

    const startMatch = /^\/start(?:@\w+)?(?:\s+([A-Za-z0-9]{6,16}))?$/i.exec(rawText);
    const bareCodeMatch = /^([A-Za-z0-9]{8})$/.exec(rawText);

    if (startMatch?.[1] || bareCodeMatch?.[1]) {
      const code = (startMatch?.[1] ?? bareCodeMatch?.[1] ?? '').toUpperCase();
      await this.completeLinkFromBot(code, message);
      return;
    }

    const command = messageCommand(rawText);
    const linked = await db.selectFrom('telegram_settings').select(['user_id', 'time_zone'])
      .where('chat_id', '=', chatId).executeTakeFirst();

    if (startMatch || command === 'help') {
      await this.sendHelp(chatId, Boolean(linked));
      return;
    }

    if (!linked) {
      await this.client.sendMessage({
        chatId,
        text: '🔗 Tài khoản chưa liên kết với LifeOS. Gõ <code>/help</code> để xem cách kết nối.',
      });
      return;
    }

    if (command === 'unlink') {
      await this.unlink(linked.user_id);
      await this.client.sendMessage({
        chatId,
        text: '🔓 Đã hủy liên kết LifeOS khỏi cuộc trò chuyện Telegram này.',
      });
      return;
    }

    if (calendarCommand(command)) {
      await this.sendRequestedCalendar(chatId, linked, command);
      return;
    }
    if (command === 'add') {
      await this.proposeCreation(chatId, linked, rawText.replace(/^\/add(?:@\w+)?(?:\s+|$)/i, '').trim());
      return;
    }
    if (command === 'deadline' || /^(?:(?:đổi|dời|rời|chuyển|lùi|sửa|cập nhật|thay đổi)\s+(?:hạn|deadline)|gia\s+hạn)(?=\s|$)/iu.test(rawText)) {
      const text = rawText.replace(/^\/deadline(?:@\w+)?(?:\s+|$)/i, '').trim();
      await this.proposeDeadline(chatId, linked, text);
      return;
    }

    await this.client.sendMessage({
      chatId,
      text: 'Gõ <code>/help</code> để xem các lệnh LifeOS.',
    });
  }

  private async sendRequestedCalendar(chatId: string, linked: LinkedTelegramUser, command: CalendarCommand) {
    if (!this.client) return;
    try {
      if (command === 'tomorrow' || command === 'week') {
        const snapshot = await this.loadSnapshot(linked.user_id, linked.time_zone, [], false);
        const webUrl = publicWebUrl();
        const inlineKeyboard = webUrl && isTelegramButtonSafeUrl(webUrl)
          ? [[{ text: 'Mở lịch trình LifeOS', url: new URL('/calendar', webUrl).href }]]
          : undefined;
        await this.client.sendMessage({ chatId, text: buildUpcomingCalendar(snapshot, command), inlineKeyboard });
        return;
      }
      const kind: TelegramScenarioKind = command === 'today' ? 'morning' : command;
      const snapshot = await this.loadSnapshot(linked.user_id, linked.time_zone);
      await this.dispatchBriefingToChat(linked.user_id, chatId, buildBriefingForKind(snapshot, kind), { completedIds: [] });
    } catch (error) {
      const code = error instanceof ApplicationError || error instanceof HttpError ? error.code : undefined;
      console.warn('Telegram calendar command failed:', command, code ?? (error instanceof Error ? error.name : 'Unknown error'));
      await this.client.sendMessage({
        chatId,
        text: `Chưa lấy hoặc gửi được dữ liệu cho <code>/${command}</code>. Bạn có thể thử lại.`,
        inlineKeyboard: [[{ text: 'Thử lại', callback_data: `retry:${command}` }]],
      });
    }
  }

  private async proposeCreation(chatId: string, linked: LinkedTelegramUser, text: string) {
    const client = this.client;
    if (!client) return;
    const now = calendarClock(linked.time_zone);
    const clock = formatClockMinute(now.minute);
    let progress: Promise<TelegramMessage | null> | undefined;
    const modelNeeded = () => {
      progress = client.sendMessage({ chatId, text: 'Đang đọc nội dung để tạo đề xuất…' }).catch(() => null);
    };
    const respond = async (html: string, inlineKeyboard?: TelegramInlineButton[][]) => {
      const message = await progress;
      if (message) {
        const edited = await client.editMessageText({ chatId, messageId: message.message_id, text: html, inlineKeyboard })
          .catch(() => false);
        if (edited) return;
      }
      await client.sendMessage({ chatId, text: html, inlineKeyboard });
    };
    let proposal: Awaited<ReturnType<typeof prepareTelegramCreation>>;
    try {
      proposal = await prepareTelegramCreation(
        this.assistantActions, this.assistantStore, linked.user_id, text, `${now.date}T${clock}:00`, linked.time_zone, modelNeeded,
      );
    } catch (error) {
      const message = error instanceof HttpError || error instanceof ApplicationError ? error.message
        : 'Chưa đọc được nội dung. Hãy gửi lại /add để thử lại.';
      await respond(escapeTelegramHtml(message));
      return;
    }
    if (!proposal.draft?.creation) {
      await respond(escapeTelegramHtml(proposal.reply ?? 'Chưa xác định được mục cần thêm.'));
      return;
    }
    await this.sendDraftProposal(chatId, linked, proposal.draft, respond, proposal.warning);
  }

  private async proposeDeadline(chatId: string, linked: LinkedTelegramUser, text: string) {
    const client = this.client;
    if (!client) return;
    const now = calendarClock(linked.time_zone);
    try {
      const draft = await prepareDeadlineChange(this.assistantActions, linked.user_id, text,
        `${now.date}T${formatClockMinute(now.minute)}:00`, linked.time_zone)
        ?? await prepareDeadlineChange(this.assistantActions, linked.user_id, `Đổi hạn ${text}`,
          `${now.date}T${formatClockMinute(now.minute)}:00`, linked.time_zone);
      if (!draft?.update) {
        await client.sendMessage({ chatId, text: 'Ghi tên task, bài tập, việc cá nhân hoặc ca làm cùng ngày mới cần đổi.' });
        return;
      }
      await this.sendDraftProposal(chatId, linked, draft,
        (html, inlineKeyboard) => client.sendMessage({ chatId, text: html, inlineKeyboard }));
    } catch (error) {
      const message = error instanceof HttpError || error instanceof ApplicationError ? error.message
        : 'Chưa tạo được đề xuất đổi hạn. Hãy thử lại.';
      await client.sendMessage({ chatId, text: escapeTelegramHtml(message) });
    }
  }

  private async sendDraftProposal(chatId: string, linked: LinkedTelegramUser, draft: Draft,
    respond: (html: string, inlineKeyboard?: TelegramInlineButton[][]) => Promise<unknown>, warning?: string,
  ) {
    const change = draft.creation ?? draft.update;
    if (!change) return;
    const preview = renderTelegramProposal(draft, warning);
    if (preview.length > 3800) {
      await respond('Đề xuất quá dài để hiển thị đầy đủ. Hãy rút gọn nội dung hoặc tạo mục trên LifeOS.');
      return;
    }
    const id = generateActionTokenId();
    const createdAt = Date.now();
    const adding = change.operation === 'create';
    await db.insertInto('telegram_action_tokens').values({
      id, user_id: linked.user_id, chat_id: chatId, action_kind: adding ? 'create_proposal' : 'deadline_proposal', target_id: null,
      payload_json: JSON.stringify(change), applied_result: null,
      created_at: new Date(createdAt).toISOString(), expires_at: new Date(createdAt + CREATION_TTL_MS).toISOString(),
    }).execute();
    await respond(preview, [[
        { text: 'Xác nhận', callback_data: `${adding ? 'add' : 'deadline'}:${id}:apply` },
        { text: 'Bỏ qua', callback_data: `${adding ? 'add' : 'deadline'}:${id}:discard` },
    ]]);
  }

  private async completeLinkFromBot(code: string, message: TelegramMessage) {
    if (!this.client) return;
    const chatId = String(message.chat.id);
    const nowIso = new Date().toISOString();

    const telegramUserId = message.from ? String(message.from.id) : null;
    const telegramUsername = message.from?.username ?? null;
    const telegramFirstName = message.from?.first_name ?? null;

    const record = await db.transaction().execute(async (trx) => {
      const link = await trx.deleteFrom('telegram_link_codes')
        .where('code', '=', code)
        .where('expires_at', '>', nowIso)
        .returning('user_id')
        .executeTakeFirst();
      if (!link) return undefined;
      // Unbind this chat_id from any previous LifeOS account first to respect the unique index cleanly.
      await trx.updateTable('telegram_settings')
        .set({
          chat_id: null,
          telegram_user_id: null,
          telegram_username: null,
          telegram_first_name: null,
          linked_at: null,
          updated_at: nowIso,
        })
        .where('chat_id', '=', chatId)
        .where('user_id', '!=', link.user_id)
        .execute();

      const connection = {
        chat_id: chatId,
        telegram_user_id: telegramUserId,
        telegram_username: telegramUsername,
        telegram_first_name: telegramFirstName,
        linked_at: nowIso,
        updated_at: nowIso,
      };
      await trx.insertInto('telegram_settings')
        .values({ user_id: link.user_id, time_zone: DEFAULT_TIME_ZONE, ...DEFAULT_NOTIFICATION_FLAGS, ...connection })
        .onConflict((conflict) => conflict.column('user_id').doUpdateSet(connection))
        .execute();

      return link;
    });

    if (!record) {
      await this.client.sendMessage({
        chatId,
        text: '⚠️ Mã liên kết không hợp lệ hoặc đã hết hạn. Vui lòng tạo mã mới trên LifeOS Web.',
      });
      return;
    }

    await this.client.sendMessage({
      chatId,
      text: '✅ <b>Đã kết nối LifeOS.</b> Gõ <code>/today</code> để xem lịch hôm nay hoặc <code>/help</code> để xem hướng dẫn.',
    });
  }

  private async markTaskDoneForUser(userId: string, taskId: string): Promise<boolean> {
    const personal = await this.services.projects.listPersonalTasks(userId);
    if (personal.some((task) => task.id === taskId)) {
      await this.services.projects.updatePersonalTask(userId, taskId, { isDone: true, status: 'done' });
      return true;
    }
    const projects = await this.services.projects.list(userId);
    for (const project of projects) {
      const tasks = await this.services.projects.listTasks(userId, project.id);
      if (tasks.some((task) => task.id === taskId)) {
        await this.services.projects.updateTask(userId, project.id, taskId, { isDone: true, status: 'done' });
        return true;
      }
    }
    return false;
  }

  private async handleCallbackQuery(query: TelegramCallbackQuery) {
    if (!this.client) return;
    const data = query.data ?? '';
    const chatId = query.message?.chat.type === 'private' ? String(query.message.chat.id) : '';
    const retry = data.startsWith('retry:') ? data.slice(6) : undefined;
    if (chatId && calendarCommand(retry)) {
      const linked = await db.selectFrom('telegram_settings').select(['user_id', 'time_zone'])
        .where('chat_id', '=', chatId).where('telegram_user_id', '=', String(query.from.id)).executeTakeFirst();
      if (!linked) {
        await this.client.answerCallbackQuery({ callbackQueryId: query.id, text: 'Tài khoản chưa liên kết.' });
        return;
      }
      await this.client.answerCallbackQuery({ callbackQueryId: query.id, text: 'Đang thử lại…' }).catch(() => undefined);
      await this.sendRequestedCalendar(chatId, linked, retry);
      return;
    }
    const proposalChoice = /^(add|deadline):([a-f0-9]{16}):(apply|discard)$/u.exec(data);
    if ((!data.startsWith('act:') && !proposalChoice) || !chatId) {
      await this.client.answerCallbackQuery({ callbackQueryId: query.id, text: 'Thao tác không hợp lệ.' });
      return;
    }

    const tokenId = proposalChoice?.[2] ?? data.slice(4);
    const token = await db.selectFrom('telegram_action_tokens').selectAll().where('id', '=', tokenId).executeTakeFirst();
    const nowIso = new Date().toISOString();

    if (!token || token.expires_at <= nowIso || token.chat_id !== chatId) {
      await this.client.answerCallbackQuery({ callbackQueryId: query.id, text: 'Nút bấm đã hết hạn. Gõ /today để làm mới.' });
      return;
    }

    const link = await db.selectFrom('telegram_settings')
      .select(['user_id', 'chat_id', 'time_zone'])
      .where('user_id', '=', token.user_id)
      .where('chat_id', '=', chatId)
      .where('telegram_user_id', '=', String(query.from.id))
      .executeTakeFirst();

    if (!link) {
      await this.client.answerCallbackQuery({ callbackQueryId: query.id, text: 'Liên kết Telegram đã bị gỡ.' });
      return;
    }

    if (proposalChoice || token.action_kind === 'create_proposal' || token.action_kind === 'deadline_proposal') {
      const expectedKind = proposalChoice?.[1] === 'add' ? 'create_proposal' : 'deadline_proposal';
      if (proposalChoice && token.action_kind === expectedKind) {
        await this.completeProposalChoice(query, token, proposalChoice[3] === 'apply');
      } else {
        await this.client.answerCallbackQuery({ callbackQueryId: query.id, text: 'Thao tác không hợp lệ.' });
      }
      return;
    }

    if (token.applied_result) {
      await this.client.answerCallbackQuery({ callbackQueryId: query.id, text: token.applied_result });
      return;
    }

    const payload = JSON.parse(token.payload_json) as Record<string, unknown> & {
      sourceKind?: TelegramScenarioKind;
      completedIds?: string[];
    };
    const priorCompleted = Array.isArray(payload.completedIds) ? payload.completedIds.map(String) : [];
    const nextCompleted = new Set(priorCompleted);
    let resultText = 'Đã cập nhật.';

    try {
      if (token.action_kind === 'done_task' && token.target_id) {
        const updated = await this.markTaskDoneForUser(link.user_id, token.target_id);
        if (updated) {
          nextCompleted.add(token.target_id);
          resultText = '✅ Đã đánh dấu hoàn thành công việc!';
        } else {
          resultText = 'Công việc không còn tồn tại.';
        }
      } else if (token.action_kind === 'done_assignment' && token.target_id) {
        await this.services.study.update(link.user_id, 'assignments', token.target_id, { status: 'Completed' });
        nextCompleted.add(token.target_id);
        resultText = '✅ Đã đánh dấu hoàn thành bài tập!';
      } else if (token.action_kind === 'auto_schedule') {
        const taskIds = Array.isArray(payload.taskIds) ? payload.taskIds.map(String) : [];
        const today = calendarClock(link.time_zone).date;
        const suggestion = await this.calendar.suggest(link.user_id, today, link.time_zone, taskIds);
        const picked = suggestion.blocks.slice(0, 6);
        if (picked.length) {
          await this.calendar.create(link.user_id, picked);
          resultText = `🗓 Đã xếp ${picked.length} phiên làm việc vào lịch trống!`;
        } else {
          resultText = 'Hiện chưa còn khung giờ trống phù hợp để xếp tự động.';
        }
      } else if (token.action_kind === 'reschedule_tomorrow') {
        const blockIds = Array.isArray(payload.blockIds) ? payload.blockIds.map(String) : [];
        const today = calendarClock(link.time_zone).date;
        const from = typeof payload.from === 'string' && payload.from > today ? payload.from : today;
        const moved = await this.calendar.reschedule(link.user_id, blockIds, from, link.time_zone);
        resultText = moved.length ? `⏭ Đã xếp lại thành ${moved.length} phiên từ ${from}.` : 'Không có phiên nào được dời. Lịch hiện tại được giữ nguyên.';
      } else if (token.action_kind === 'snooze_urgent') {
        const date = typeof payload.date === 'string' ? payload.date : calendarClock(link.time_zone).date;
        await db.insertInto('telegram_notification_deliveries')
          .values({
            id: randomUUID(),
            user_id: link.user_id,
            dedupe_key: `urgent:snooze:${date}`,
            kind: 'snooze',
            sent_at: nowIso,
          })
          .onConflict((conflict) => conflict.columns(['user_id', 'dedupe_key']).doNothing())
          .execute();
        resultText = '💤 Đã tạm hoãn cảnh báo khẩn cấp tự động trong hôm nay.';
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Không thể thực hiện thao tác.';
      await this.client.answerCallbackQuery({ callbackQueryId: query.id, text: message.slice(0, 180), showAlert: true });
      return;
    }

    await db.updateTable('telegram_action_tokens')
      .set({ applied_result: resultText.slice(0, 190) })
      .where('id', '=', tokenId)
      .execute();

    await this.client.answerCallbackQuery({ callbackQueryId: query.id, text: resultText });

    if (query.message && payload.sourceKind) {
      const completedList = [...nextCompleted];
      const snapshot = await this.loadSnapshot(link.user_id, link.time_zone, completedList);
      const updatedBriefing = buildBriefingForKind(snapshot, payload.sourceKind);
      const inlineKeyboard = await this.buildInlineKeyboard(
        link.user_id,
        chatId,
        updatedBriefing.actions,
        payload.sourceKind,
        completedList,
      );
      const footer = `\n\n<i>↳ ${escapeTelegramHtml(resultText)}</i>`;
      await this.client.editMessageText({
        chatId,
        messageId: query.message.message_id,
        text: `${updatedBriefing.html}${footer}`,
        inlineKeyboard,
      }).catch(() => undefined);
    }
  }

  private async completeProposalChoice(query: TelegramCallbackQuery, token: TelegramActionToken, apply: boolean) {
    if (!this.client) return;
    const creating = token.action_kind === 'create_proposal';
    const result = apply ? (creating ? 'Đã thêm vào LifeOS.' : 'Đã đổi hạn trên LifeOS.') : 'Đã bỏ qua đề xuất.';
    const claim = await db.updateTable('telegram_action_tokens')
      .set({ applied_result: apply ? CREATION_PENDING : result })
      .where('id', '=', token.id).where('applied_result', 'is', null)
      .where('expires_at', '>', new Date().toISOString()).returning('id').executeTakeFirst();
    if (!claim) {
      const current = await db.selectFrom('telegram_action_tokens').select('applied_result')
        .where('id', '=', token.id).executeTakeFirst();
      await this.client.answerCallbackQuery({
        callbackQueryId: query.id, text: current?.applied_result ?? 'Đề xuất đã hết hạn.',
      });
      return;
    }
    if (apply) {
      try {
        const draft = await this.assistantActions.prepare(token.user_id, JSON.parse(token.payload_json));
        const valid = creating ? draft.creation && this.assistantActions.textCreates.has(draft.resourceKey)
          : draft.update && DEADLINE_RESOURCES.has(draft.resourceKey);
        if (!valid) {
          throw new HttpError(400, 'Đề xuất không hợp lệ.');
        }
        await draft.apply();
      } catch (error) {
        await db.updateTable('telegram_action_tokens').set({ applied_result: null })
          .where('id', '=', token.id).where('applied_result', '=', CREATION_PENDING).execute();
        const message = error instanceof HttpError || error instanceof ApplicationError ? error.message
          : 'Chưa thêm được. Bạn có thể thử lại.';
        await this.client.answerCallbackQuery({ callbackQueryId: query.id, text: message.slice(0, 180), showAlert: true });
        return;
      }
      await db.updateTable('telegram_action_tokens').set({ applied_result: result })
        .where('id', '=', token.id).where('applied_result', '=', CREATION_PENDING).execute();
    }
    await this.client.answerCallbackQuery({ callbackQueryId: query.id, text: result }).catch(() => undefined);
    if (query.message) {
      await this.client.editMessageText({
        chatId: token.chat_id, messageId: query.message.message_id, text: escapeTelegramHtml(result), inlineKeyboard: [],
      }).catch(() => undefined);
    }
  }

  private async hasDelivery(userId: string, dedupeKey: string): Promise<boolean> {
    const existing = await db.selectFrom('telegram_notification_deliveries')
      .select('id')
      .where('user_id', '=', userId)
      .where('dedupe_key', '=', dedupeKey)
      .executeTakeFirst();
    return Boolean(existing);
  }

  private async recordDelivery(userId: string, dedupeKey: string, kind: string): Promise<boolean> {
    const inserted = await db.insertInto('telegram_notification_deliveries')
      .values({
        id: randomUUID(),
        user_id: userId,
        dedupe_key: dedupeKey,
        kind,
        sent_at: new Date().toISOString(),
      })
      .onConflict((conflict) => conflict.columns(['user_id', 'dedupe_key']).doNothing())
      .returning('id')
      .executeTakeFirst();
    return Boolean(inserted);
  }

  async runScheduledTick(): Promise<void> {
    if (!this.client || this.tickInProgress) return;
    this.tickInProgress = true;
    try {
      const linkedUsers = await db.selectFrom('telegram_settings')
        .selectAll()
        .where('chat_id', 'is not', null)
        .execute();

      for (const userRow of linkedUsers) {
        if (!userRow.chat_id) continue;
        try {
          await this.processScheduledUser(userRow);
        } catch (error) {
          console.error(`Telegram tick error for user ${userRow.user_id}:`, error instanceof Error ? error.message : error);
        }
      }
    } finally {
      this.tickInProgress = false;
    }
  }

  private async processScheduledUser(userRow: TelegramSettingsRow) {
    if (!userRow.chat_id) return;
    const now = calendarClock(userRow.time_zone);
    const calendarPrefs = await this.calendar.preferences(userRow.user_id);
    if (isQuietMinute(now.date, now.minute, calendarPrefs?.sleep)) return;

    const schedule = notificationSchedule(now.date, calendarPrefs?.sleep, userRow);
    const snapshot = await this.loadSnapshot(userRow.user_id, userRow.time_zone);
    let sentMorningThisTick = false;

    if (userRow.morning_enabled && minuteInWindow(now.minute, schedule.morningMinute, 15)) {
      const key = `morning:${now.date}`;
      if (await this.recordDelivery(userRow.user_id, key, 'morning')) {
        const briefing = buildBriefingForKind(snapshot, 'morning');
        await this.dispatchBriefingToChat(userRow.user_id, userRow.chat_id, briefing, { completedIds: [] });
        sentMorningThisTick = true;
      }
    }

    if (userRow.evening_enabled && minuteInWindow(now.minute, schedule.eveningMinute, 15)) {
      const key = `evening:${now.date}`;
      const briefing = buildBriefingForKind(snapshot, 'evening');
      if (briefing.shouldNotifyAuto && (await this.recordDelivery(userRow.user_id, key, 'evening'))) {
        await this.dispatchBriefingToChat(userRow.user_id, userRow.chat_id, briefing, { completedIds: [] });
      }
    }

    if (userRow.nudge_enabled) {
      const leadMinutes = userRow.nudge_lead_minutes;
      const scopes = [snapshot];
      if (now.minute + leadMinutes >= 1440) {
        scopes.push({ ...snapshot, now: { date: shiftCalendarDate(now.date, 1), minute: now.minute - 1440 } });
      }
      for (const scope of scopes) {
        const { timelineItems } = evaluateBriefing(scope);
        for (const entry of findDueNudgeEntries(timelineItems, scope.now.minute, leadMinutes)) {
          if (await this.recordDelivery(userRow.user_id, entry.dedupeKey, 'nudge')) {
            const nudge = buildBriefingForKind(scope, 'nudge', entry);
            await this.dispatchBriefingToChat(userRow.user_id, userRow.chat_id, nudge, { completedIds: [] });
          }
        }
      }
    }

    if (userRow.urgent_enabled && !sentMorningThisTick) {
      const snoozed = await this.hasDelivery(userRow.user_id, `urgent:snooze:${now.date}`);
      if (!snoozed) {
        const urgentCountToday = await db.selectFrom('telegram_notification_deliveries')
          .select('id')
          .where('user_id', '=', userRow.user_id)
          .where('kind', '=', 'urgent')
          .where('dedupe_key', 'like', `%:${now.date}`)
          .execute();
        if (urgentCountToday.length < 2) {
          const urgentBriefing = buildBriefingForKind(snapshot, 'urgent');
          if (urgentBriefing.shouldNotifyAuto && (await this.recordDelivery(userRow.user_id, urgentBriefing.dedupeKey, 'urgent'))) {
            await this.dispatchBriefingToChat(userRow.user_id, userRow.chat_id, urgentBriefing, { completedIds: [] });
          }
        }
      }
    }
  }

  startRuntime() {
    if (!this.client || config.NODE_ENV === 'test') return;
    if (!this.schedulerTimer) {
      this.schedulerTimer = setInterval(() => {
        void this.runScheduledTick();
      }, SCHEDULER_INTERVAL_MS);
      this.schedulerTimer.unref?.();
      void this.client.setPrivateChatCommands([START_COMMAND, HELP_COMMAND, ...BRIEFING_COMMANDS, ADD_COMMAND, DEADLINE_COMMAND]).catch((error: unknown) => {
        console.warn('Không cập nhật được menu lệnh Telegram:', error instanceof Error ? error.message : error);
      });
    }

    const shouldPoll = config.TELEGRAM_POLLING ?? config.NODE_ENV === 'development';
    if (shouldPoll && !this.pollingController) {
      this.pollingController = new AbortController();
      this.pollingPromise = this.runPollingLoop(this.pollingController.signal);
    }
  }

  private async runPollingLoop(signal: AbortSignal) {
    if (!this.client) return;
    try {
      const info = await this.client.getWebhookInfo();
      if (info.url) {
        console.log('Telegram bot has active webhook; skipping dev long-polling.');
        return;
      }
      await this.resolveBotUsername();
    } catch {
      return;
    }

    let offset: number | undefined;
    while (!signal.aborted) {
      try {
        const updates = await this.client.getUpdates(offset, 20, signal);
        for (const update of updates) {
          offset = update.update_id + 1;
          await this.handleUpdate(update).catch((error) => {
            console.error('Telegram update error:', error instanceof Error ? error.message : error);
          });
        }
      } catch (error) {
        if (signal.aborted) break;
        console.error('Telegram polling error:', error instanceof Error ? error.message : error);
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    }
  }

  async stopRuntime() {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    if (this.pollingController) {
      this.pollingController.abort();
      this.pollingController = null;
    }
    if (this.pollingPromise) {
      await this.pollingPromise.catch(() => undefined);
      this.pollingPromise = null;
    }
  }
}
