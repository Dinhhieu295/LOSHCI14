import { readTaskTime } from './task-time.js';

const weekdayNames = ['hai', 'ba', 'tư', 'năm', 'sáu', 'bảy'];
const weekdayPattern = /(?:^|\s)(?:thứ\s+([2-7]|hai|ba|tư|năm|sáu|bảy)(?=[\s,.;]|$)|(chủ nhật)(?=[\s,.;]|$))/iu;
const coursePattern = /(?:^|[\s,])(?:(?:cho|của)\s+)?môn(?:\s+học)?\s+(.+?)(?=\s+(?:vào\s+)?(?:thứ\s+[2-7]|thứ\s+(?:hai|ba|tư|năm|sáu|bảy)|chủ nhật|(?:từ|lúc|tiết|phòng|tại)\s)|[,;]|$)/iu;
const clock = '(?:\\d{1,2}(?::\\d{2}|\\s*(?:h|giờ)(?:\\s*\\d{1,2}(?:\\s*phút)?)?))(?:\\s*(?:sáng|trưa|chiều|tối))?';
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
  const timeLabel = (value: number) => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
  return {
    course,
    data: {
      ...(weekday ? { weekday } : {}),
      ...(slot?.start !== undefined ? { startTime: timeLabel(slot.start) } : {}),
      ...(slot?.end !== undefined && slot.end < 1440 ? { endTime: timeLabel(slot.end) } : {}),
      ...(room ? { room } : {}),
    },
  };
}
