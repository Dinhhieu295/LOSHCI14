import { randomBytes, randomUUID } from 'node:crypto';
import type { AppServices } from '../application/services/index.js';
import { ApplicationError } from '../application/errors.js';
import type { AvailabilityWindow, TaskBlockInput } from '../application/models.js';
import {
  calendarClock,
  calendarPlanningHours,
  calendarWeekday,
  clockMinutes,
} from '../application/services/calendar-planner.js';
import { config } from '../config.js';
import { db } from '../database/index.js';
import type { TaskCalendarRepository } from '../infrastructure/repositories/task-calendar-repository.js';
import {
  buildBriefingForKind,
  computeNotificationSchedule,
  escapeTelegramHtml,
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

const LINK_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LINK_CODE_TTL_MS = 10 * 60 * 1000;
const ACTION_TOKEN_TTL_MS = 48 * 60 * 60 * 1000;
const SCHEDULER_INTERVAL_MS = 60 * 1000;

export interface TelegramSettingsResponse {
  botConfigured: boolean;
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

  async getSettings(userId: string): Promise<TelegramSettingsResponse> {
    const [row, calendarPrefs, botUsername] = await Promise.all([
      db.selectFrom('telegram_settings').selectAll().where('user_id', '=', userId).executeTakeFirst(),
      this.calendar.preferences(userId),
      this.resolveBotUsername(),
    ]);
    const timeZone = row?.time_zone ?? 'Asia/Ho_Chi_Minh';
    const linked = Boolean(row?.chat_id);
    const now = calendarClock(timeZone);
    return {
      botConfigured: Boolean(this.client),
      botUsername,
      linked,
      telegramUsername: row?.telegram_username ?? null,
      telegramFirstName: row?.telegram_first_name ?? null,
      linkedAt: row?.linked_at ?? null,
      timeZone,
      morningEnabled: linked ? (row?.morning_enabled ?? false) : false,
      eveningEnabled: linked ? (row?.evening_enabled ?? false) : false,
      urgentEnabled: linked ? (row?.urgent_enabled ?? false) : false,
      nudgeEnabled: linked ? (row?.nudge_enabled ?? false) : false,
      schedule: computeNotificationSchedule(now.date, calendarPrefs?.sleep),
    };
  }

  async updateSettings(userId: string, patch: TelegramSettingsPatch): Promise<TelegramSettingsResponse> {
    if (patch.timeZone !== undefined) {
      calendarClock(patch.timeZone);
    }
    const existing = await db.selectFrom('telegram_settings').selectAll().where('user_id', '=', userId).executeTakeFirst();
    const isLinked = Boolean(existing?.chat_id);
    const wantsEnableNotification = Boolean(
      patch.morningEnabled || patch.eveningEnabled || patch.urgentEnabled || patch.nudgeEnabled,
    );
    if (!isLinked && wantsEnableNotification) {
      throw new ApplicationError(
        'TELEGRAM_NOT_LINKED',
        'Vui lòng kết nối tài khoản với Bot Telegram trước khi bật thông báo.',
      );
    }
    const nowIso = new Date().toISOString();

    if (existing) {
      await db.updateTable('telegram_settings')
        .set({
          ...(patch.timeZone !== undefined ? { time_zone: patch.timeZone } : {}),
          ...(patch.morningEnabled !== undefined ? { morning_enabled: isLinked ? patch.morningEnabled : false } : {}),
          ...(patch.eveningEnabled !== undefined ? { evening_enabled: isLinked ? patch.eveningEnabled : false } : {}),
          ...(patch.urgentEnabled !== undefined ? { urgent_enabled: isLinked ? patch.urgentEnabled : false } : {}),
          ...(patch.nudgeEnabled !== undefined ? { nudge_enabled: isLinked ? patch.nudgeEnabled : false } : {}),
          updated_at: nowIso,
        })
        .where('user_id', '=', userId)
        .execute();
    } else {
      await db.insertInto('telegram_settings')
        .values({
          user_id: userId,
          chat_id: null,
          telegram_user_id: null,
          telegram_username: null,
          telegram_first_name: null,
          time_zone: patch.timeZone ?? 'Asia/Ho_Chi_Minh',
          morning_enabled: false,
          evening_enabled: false,
          urgent_enabled: false,
          nudge_enabled: false,
          linked_at: null,
          updated_at: nowIso,
        })
        .execute();
    }

    return this.getSettings(userId);
  }

  async createLinkCode(userId: string): Promise<TelegramLinkCodeResponse> {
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
          morning_enabled: false,
          evening_enabled: false,
          urgent_enabled: false,
          nudge_enabled: false,
          linked_at: null,
          updated_at: nowIso,
        })
        .where('user_id', '=', userId)
        .execute();
      await trx.deleteFrom('telegram_action_tokens').where('user_id', '=', userId).execute();
    });
    return this.getSettings(userId);
  }

  private async loadSnapshot(userId: string, timeZone: string, completedIds: string[] = []): Promise<BriefingSnapshot> {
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
      db.selectFrom('study_availability').select('windows_json').where('user_id', '=', userId).executeTakeFirst(),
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

    const freeSlotsToday = todayWindows.length
      ? await this.calendar.freeSlots(userId, now.date, todayWindows, 45)
      : [];

    return {
      now,
      timeZone,
      projects: projects.map((p) => ({ id: p.id, title: p.title, status: p.status })),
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
        commuteMinutes: s.commuteMinutes !== undefined ? Number(s.commuteMinutes) : 0,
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

    if (update.message) {
      await this.handleMessage(update.message);
      return { handled: true };
    }

    if (update.callback_query) {
      await this.handleCallbackQuery(update.callback_query);
      return { handled: true };
    }

    return { handled: false };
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

    if (startMatch) {
      const linked = await db.selectFrom('telegram_settings').select(['user_id', 'time_zone'])
        .where('chat_id', '=', chatId).executeTakeFirst();
      if (linked) {
        await this.client.sendMessage({
          chatId,
          text: [
            '👋 <b>LifeOS Bot đã liên kết với tài khoản của bạn!</b>',
            '',
            'Bạn có thể dùng các lệnh nhanh:',
            '• <code>/today</code> — Việc khẩn cấp &amp; lịch trình hôm nay',
            '• <code>/urgent</code> — Chỉ xem các mục quá hạn / sắp đến hạn',
            '• <code>/evening</code> — Tổng kết cuối ngày',
            '• <code>/unlink</code> — Ngắt kết nối Telegram',
          ].join('\n'),
        });
      } else {
        await this.client.sendMessage({
          chatId,
          text: [
            '👋 <b>Chào mừng đến với LifeOS!</b>',
            '',
            'Để liên kết tài khoản:',
            '1. Mở <b>Cài đặt → Thông báo Telegram</b> trên LifeOS Web.',
            '2. Nhấn <b>Tạo mã liên kết</b>.',
            '3. Gửi <code>/start MÃ_LIÊN_KẾT</code> vào đây (hiệu lực 10 phút).',
          ].join('\n'),
        });
      }
      return;
    }

    const command = rawText.split(/\s+/)[0]?.split('@')[0]?.toLowerCase();
    const linked = await db.selectFrom('telegram_settings').select(['user_id', 'time_zone'])
      .where('chat_id', '=', chatId).executeTakeFirst();

    if (!linked) {
      await this.client.sendMessage({
        chatId,
        text: '🔗 Tài khoản Telegram này chưa liên kết với LifeOS. Vui lòng tạo mã trong <b>Cài đặt → Thông báo Telegram</b> và gửi <code>/start MÃ_CỦA_BẠN</code>.',
      });
      return;
    }

    if (command === '/unlink') {
      await this.unlink(linked.user_id);
      await this.client.sendMessage({
        chatId,
        text: '🔓 Đã hủy liên kết LifeOS khỏi cuộc trò chuyện Telegram này.',
      });
      return;
    }

    if (command === '/today' || command === '/urgent' || command === '/evening') {
      const kind: TelegramScenarioKind = command === '/urgent' ? 'urgent' : command === '/evening' ? 'evening' : 'morning';
      const snapshot = await this.loadSnapshot(linked.user_id, linked.time_zone);
      const briefing = buildBriefingForKind(snapshot, kind);
      await this.dispatchBriefingToChat(linked.user_id, chatId, briefing, { completedIds: [] });
      return;
    }

    if (command === '/help') {
      await this.client.sendMessage({
        chatId,
        text: [
          '📘 <b>Lệnh LifeOS trên Telegram</b>',
          '• <code>/today</code> — Bản tin việc khẩn cấp, lịch hôm nay &amp; ưu tiên',
          '• <code>/urgent</code> — Cảnh báo quá hạn &amp; nguy cơ trễ hạn',
          '• <code>/evening</code> — Tổng kết phiên chưa xong &amp; hạn 48h tới',
          '• <code>/unlink</code> — Hủy liên kết tài khoản',
        ].join('\n'),
      });
      return;
    }

    await this.client.sendMessage({
      chatId,
      text: 'Gõ <code>/today</code> để xem lịch &amp; việc cần làm hôm nay, hoặc <code>/urgent</code> để xem việc khẩn cấp.',
    });
  }

  private async completeLinkFromBot(code: string, message: TelegramMessage) {
    if (!this.client) return;
    const chatId = String(message.chat.id);
    const nowIso = new Date().toISOString();

    const record = await db.selectFrom('telegram_link_codes')
      .selectAll()
      .where('code', '=', code)
      .where('expires_at', '>', nowIso)
      .executeTakeFirst();

    if (!record) {
      await this.client.sendMessage({
        chatId,
        text: '⚠️ Mã liên kết không hợp lệ hoặc đã hết hạn. Vui lòng tạo mã mới trên LifeOS Web.',
      });
      return;
    }

    const telegramUserId = message.from ? String(message.from.id) : null;
    const telegramUsername = message.from?.username ?? null;
    const telegramFirstName = message.from?.first_name ?? null;

    await db.transaction().execute(async (trx) => {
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
        .where('user_id', '!=', record.user_id)
        .execute();

      const existing = await trx.selectFrom('telegram_settings').select('user_id')
        .where('user_id', '=', record.user_id).executeTakeFirst();

      if (existing) {
        await trx.updateTable('telegram_settings')
          .set({
            chat_id: chatId,
            telegram_user_id: telegramUserId,
            telegram_username: telegramUsername,
            telegram_first_name: telegramFirstName,
            morning_enabled: true,
            evening_enabled: true,
            urgent_enabled: true,
            nudge_enabled: true,
            linked_at: nowIso,
            updated_at: nowIso,
          })
          .where('user_id', '=', record.user_id)
          .execute();
      } else {
        await trx.insertInto('telegram_settings')
          .values({
            user_id: record.user_id,
            chat_id: chatId,
            telegram_user_id: telegramUserId,
            telegram_username: telegramUsername,
            telegram_first_name: telegramFirstName,
            time_zone: 'Asia/Ho_Chi_Minh',
            morning_enabled: true,
            evening_enabled: true,
            urgent_enabled: true,
            nudge_enabled: true,
            linked_at: nowIso,
            updated_at: nowIso,
          })
          .execute();
      }

      await trx.deleteFrom('telegram_link_codes').where('code', '=', code).execute();
    });

    const userSettings = await db.selectFrom('telegram_settings').select('time_zone')
      .where('user_id', '=', record.user_id).executeTakeFirst();

    await this.client.sendMessage({
      chatId,
      text: [
        '✅ <b>Liên kết thành công!</b>',
        '',
        'Từ bây giờ bạn có thể nhận bản tin buổi sáng, cảnh báo hạn khẩn cấp và gõ <code>/today</code> bất cứ lúc nào.',
      ].join('\n'),
    });

    const snapshot = await this.loadSnapshot(record.user_id, userSettings?.time_zone ?? 'Asia/Ho_Chi_Minh');
    const briefing = buildBriefingForKind(snapshot, 'morning');
    await this.dispatchBriefingToChat(record.user_id, chatId, briefing, { completedIds: [] });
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
    const chatId = query.message ? String(query.message.chat.id) : '';
    if (!data.startsWith('act:') || !chatId) {
      await this.client.answerCallbackQuery({ callbackQueryId: query.id, text: 'Thao tác không hợp lệ.' });
      return;
    }

    const tokenId = data.slice(4);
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
      .executeTakeFirst();

    if (!link) {
      await this.client.answerCallbackQuery({ callbackQueryId: query.id, text: 'Liên kết Telegram đã bị gỡ.' });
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
        const from = typeof payload.from === 'string' ? payload.from : calendarClock(link.time_zone).date;
        const existingBlocks = await this.calendar.list(link.user_id);
        const matchingBlocks = existingBlocks.filter((b) => blockIds.includes(b.id));
        const itemIds = [...new Set(matchingBlocks.map((b) => b.taskId))];
        if (!itemIds.length) {
          resultText = 'Các phiên này đã được xử lý trước đó.';
        } else {
          const suggestion = await this.calendar.suggest(link.user_id, from, link.time_zone, itemIds);
          const candidateBlocks: TaskBlockInput[] = suggestion.blocks.filter((b) => itemIds.includes(b.taskId)).slice(0, 5);
          if (candidateBlocks.length) {
            for (const oldBlock of matchingBlocks) {
              await this.calendar.remove(link.user_id, oldBlock.id).catch(() => undefined);
            }
            await this.calendar.create(link.user_id, candidateBlocks);
            resultText = `⏭ Đã dời ${candidateBlocks.length} phiên sang lịch từ ${from}!`;
          } else {
            resultText = 'Không tìm thấy giờ trống phù hợp từ ngày mai.';
          }
        }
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

  private async processScheduledUser(userRow: {
    user_id: string;
    chat_id: string | null;
    time_zone: string;
    morning_enabled: boolean;
    evening_enabled: boolean;
    urgent_enabled: boolean;
    nudge_enabled: boolean;
  }) {
    if (!userRow.chat_id) return;
    const now = calendarClock(userRow.time_zone);
    const calendarPrefs = await this.calendar.preferences(userRow.user_id);
    if (isQuietMinute(now.date, now.minute, calendarPrefs?.sleep)) return;

    const schedule = computeNotificationSchedule(now.date, calendarPrefs?.sleep);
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
      const { timelineItems } = evaluateBriefing(snapshot);
      for (const entry of findDueNudgeEntries(timelineItems, now.minute)) {
        if (await this.recordDelivery(userRow.user_id, entry.dedupeKey, 'nudge')) {
          const nudge = buildBriefingForKind(snapshot, 'nudge', entry);
          await this.dispatchBriefingToChat(userRow.user_id, userRow.chat_id, nudge, { completedIds: [] });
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
