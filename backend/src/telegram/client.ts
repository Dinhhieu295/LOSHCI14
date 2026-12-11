import { ApplicationError } from '../application/errors.js';

export interface TelegramInlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
}

export interface TelegramChat {
  id: number;
  type: string;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  date?: number;
  text?: string;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface TelegramWebhookInfo {
  url: string;
  pending_update_count?: number;
}

interface TelegramApiResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
}

export class TelegramBotClient {
  constructor(private readonly token: string) {}

  private async request<T>(method: string, payload?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
    const endpoint = `https://api.telegram.org/bot${this.token}/${method}`;
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: payload ? 'POST' : 'GET',
        headers: payload ? { 'Content-Type': 'application/json' } : undefined,
        body: payload ? JSON.stringify(payload) : undefined,
        signal: signal ?? AbortSignal.timeout(10_000),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw error;
      }
      throw new ApplicationError('TELEGRAM_API_ERROR', 'Không kết nối được tới máy chủ Telegram.');
    }

    const body = (await response.json().catch(() => null)) as TelegramApiResponse<T> | null;
    if (!response.ok || !body?.ok) {
      const description = body?.description ? ` (${body.description})` : '';
      throw new ApplicationError('TELEGRAM_API_ERROR', `Telegram Bot API từ chối yêu cầu${description}.`);
    }
    return body.result as T;
  }

  getMe(): Promise<TelegramUser> {
    return this.request<TelegramUser>('getMe');
  }

  getWebhookInfo(): Promise<TelegramWebhookInfo> {
    return this.request<TelegramWebhookInfo>('getWebhookInfo');
  }

  setPrivateChatCommands(commands: ReadonlyArray<{ command: string; description: string }>): Promise<boolean> {
    return this.request<boolean>('setMyCommands', {
      commands,
      scope: { type: 'all_private_chats' },
    });
  }

  getUpdates(offset?: number, timeoutSeconds = 20, signal?: AbortSignal): Promise<TelegramUpdate[]> {
    return this.request<TelegramUpdate[]>('getUpdates', {
      ...(offset !== undefined ? { offset } : {}),
      timeout: timeoutSeconds,
      allowed_updates: ['message', 'callback_query'],
    }, signal);
  }

  sendMessage(params: {
    chatId: string | number;
    text: string;
    inlineKeyboard?: TelegramInlineButton[][];
    disableNotification?: boolean;
  }): Promise<TelegramMessage> {
    return this.request<TelegramMessage>('sendMessage', {
      chat_id: params.chatId,
      text: params.text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(params.disableNotification ? { disable_notification: true } : {}),
      ...(params.inlineKeyboard?.length ? { reply_markup: { inline_keyboard: params.inlineKeyboard } } : {}),
    });
  }

  editMessageText(params: {
    chatId: string | number;
    messageId: number;
    text: string;
    inlineKeyboard?: TelegramInlineButton[][];
  }): Promise<TelegramMessage | boolean> {
    return this.request<TelegramMessage | boolean>('editMessageText', {
      chat_id: params.chatId,
      message_id: params.messageId,
      text: params.text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(params.inlineKeyboard ? { reply_markup: { inline_keyboard: params.inlineKeyboard } } : {}),
    });
  }

  answerCallbackQuery(params: {
    callbackQueryId: string;
    text?: string;
    showAlert?: boolean;
  }): Promise<boolean> {
    return this.request<boolean>('answerCallbackQuery', {
      callback_query_id: params.callbackQueryId,
      ...(params.text ? { text: params.text } : {}),
      ...(params.showAlert ? { show_alert: true } : {}),
    });
  }
}
