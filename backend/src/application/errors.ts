export type ApplicationErrorCode =
  | 'INVALID_CREDENTIALS' | 'UNAUTHENTICATED' | 'SESSION_EXPIRED'
  | 'USER_NOT_FOUND' | 'PROJECT_NOT_FOUND' | 'TASK_NOT_FOUND'
  | 'RESOURCE_NOT_FOUND' | 'RESOURCE_ITEM_NOT_FOUND' | 'INVALID_COURSE' | 'INVALID_TASK_DEPENDENCY'
  | 'INVALID_CURRENT_PASSWORD' | 'EMPTY_UPDATE'
  | 'ALREADY_EXISTS' | 'CALENDAR_CONFLICT' | 'CALENDAR_LIMIT' | 'INVALID_CALENDAR_TIME_ZONE' | 'WEEKLY_TIME_REQUIRED'
  | 'TELEGRAM_NOT_CONFIGURED' | 'TELEGRAM_API_ERROR' | 'TELEGRAM_NOT_LINKED' | 'INVALID_TELEGRAM_LINK_CODE';

export class ApplicationError extends Error {
  constructor(public readonly code: ApplicationErrorCode, message: string) {
    super(message);
    this.name = 'ApplicationError';
  }
}
