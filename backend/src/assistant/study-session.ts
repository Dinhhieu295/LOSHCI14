import { formatClock } from '../application/clock.js';
import { readTaskTime } from './task-time.js';

const weekdayNames = ['hai', 'ba', 'tư', 'năm', 'sáu', 'bảy'];
const weekdayPattern = /(?:^|\s)(?:thứ\s+([2-7]|hai|ba|tư|năm|sáu|bảy)(?=[\s,.;]|$)|(chủ nhật)(?=[\s,.;]|$))/iu;
const coursePattern = /(?:^|[\s,])(?:(?:cho|của)\s+)?môn(?:\s+học)?\s+(.+?)(?=\s+(?:vào\s+)?(?:thứ\s+[2-7]|thứ\s+(?:hai|ba|tư|năm|sáu|bảy)|chủ nhật|(?:từ|lúc|tiết|phòng|tại)\s)|[,;]|$)/iu;
const clock = '(?:\\d{1,2}(?::\\d{2}|\\s*(?:h|giờ)(?:\\s*\\d{1,2}(?:\\s*phút)?)?))(?:\\s*(?:[ap]m\\b|sáng|trưa|chiều|tối))?';
const timeRangePattern = new RegExp(`(${clock})\\s*(?:[-–—]|đến|tới)\\s*(${clock})`, 'iu');

export function readStudySession(text: string, now: string) {
  const course = coursePattern.exec(text)?.[1]?.trim().replace(/^[“"']|[”"'.!?]$/gu, '').trim();
  const remaining = text.replace(coursePattern, ' ');
  const weekdayMatch = weekdayPattern.exec(remaining);
  const weekday = weekdayMatch?.[2] ? 7 : weekdayMatch?.[1]
    ? (/^\d/u.test(weekdayMatch[1]) ? Number(weekdayMatch[1]) - 1 : weekdayNames.indexOf(weekdayMatch[1].toLowerCase()) + 1)
    : undefined;
  const timeRange = timeRangePattern.exec(remaining);
  const time = timeRange ? readTaskTime(`${timeRange[1]}–${timeRange[2]}`, now) : undefined;
  const slot = time && 'slot' in time ? time.slot : undefined;
  const room = /(?:^|[\s,])phòng\s+([^,;]+?)(?=\s+(?:tại|cho\s+môn|của\s+môn|vào\s+thứ|thứ\s|tiết\s)|[,;]|$)/iu.exec(remaining)?.[1]
    ?.trim().replace(/[.!?]$/u, '');
  return {
    course,
    data: {
      ...(weekday ? { weekday } : {}),
      ...(slot?.start !== undefined ? { startTime: formatClock(slot.start) } : {}),
      ...(slot?.end !== undefined ? { endTime: formatClock(slot.end) } : {}),
      ...(room ? { room } : {}),
    },
  };
}
