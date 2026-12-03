import { z } from 'zod';
import { parseClockMinutes } from '../application/clock.js';

const dateOnly = z.iso.date();
const dayPattern = /(?<![\p{L}\d])(?:hôm nay|nay|(?:ngày\s+)?(?:mai|mốt)|ngày kia|thứ\s+(?:hai|ba|tư|năm|sáu|bảy|[2-7])|chủ nhật|(?:ngày\s+)?(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{4})?))(?![\p{L}\d])/gu;
const offsets: Record<string, number> = { 'hôm nay': 0, nay: 0, 'ngày mai': 1, mai: 1, 'ngày kia': 2, 'ngày mốt': 2, mốt: 2 };
const weekdays = ['chủ nhật', 'thứ hai', 'thứ ba', 'thứ tư', 'thứ năm', 'thứ sáu', 'thứ bảy'];
const clockPattern = /^(\d{1,2})(?::(\d{2})|\s*(?:h|giờ)\s*(?:(\d{1,2})\s*(?:phút)?)?)?$/u;

type TaskSlot = { date?: string; start?: number; end?: number };
type TaskTime = { slot: TaskSlot; period?: string } | { invalid: true };

function readDate(text: string, today: string) {
  const day = new Date(`${today}T12:00:00Z`);
  const weekday = weekdays.indexOf(text.replace(/^thứ\s+([2-7])$/u, (_match, number) => weekdays[Number(number) - 1]!));
  if (Object.hasOwn(offsets, text) || weekday >= 0) {
    const offset = offsets[text] ?? ((weekday - day.getUTCDay() + 7) % 7);
    day.setUTCDate(day.getUTCDate() + offset);
    return day.toISOString().slice(0, 10);
  }
  const value = text.replace(/^ngày\s+/u, '');
  const [dateOfMonth, month, year = today.slice(0, 4)] = value.split('/');
  const date = month ? `${year}-${month.padStart(2, '0')}-${dateOfMonth!.padStart(2, '0')}` : value;
  return dateOnly.safeParse(date).success ? date : undefined;
}

function periodAtEnd(text: string) {
  return /(?:buổi\s+)?(sáng|trưa|chiều|tối)$/u.exec(text);
}

function readClock(text: string, inferredPeriod?: string) {
  const periodMatch = periodAtEnd(text);
  const period = periodMatch?.[1] ?? inferredPeriod;
  const clock = (periodMatch ? text.slice(0, periodMatch.index) : text).trim();
  const explicitClock = parseClockMinutes(clock);
  if (explicitClock !== undefined && (!period || /[ap]m$/iu.test(clock))) return explicitClock;
  const match = clockPattern.exec(clock);
  if (!match) return undefined;
  let hour = Number(match[1]);
  const minutes = Number(match[2] ?? match[3] ?? '0');
  if (minutes > 59 || hour > 24 || (hour === 24 && (minutes || period))) return undefined;
  if (period === 'sáng' && hour === 12) hour = 0;
  if ((period === 'chiều' || period === 'tối') && hour > 0 && hour < 12) hour += 12;
  if (period === 'trưa' && hour === 1) hour = 13;
  if ((period === 'sáng' && hour >= 12) || (period === 'trưa' && (hour < 11 || hour > 13)) ||
      ((period === 'chiều' || period === 'tối') && hour < 12)) return undefined;
  return hour * 60 + minutes;
}

export function readTaskTime(input: string, now: string): TaskTime {
  const text = input.normalize('NFC').trim().toLocaleLowerCase('vi').replace(/[.!?…“”‘’"']+$/u, '').replace(/\s+/gu, ' ');
  const days = [...text.matchAll(dayPattern)];
  if (days.length > 1) return { invalid: true };
  const day = days[0];
  const date = day && readDate(day[0], now.slice(0, 10));
  if (day && !date) return { invalid: true };
  const index = day?.index ?? text.length;
  const beforeDay = text.slice(0, index).trim();
  const afterDay = text.slice(index + (day?.[0].length ?? 0)).trim();
  const dayFirstPeriod = /^(?:buổi\s+)?(sáng|trưa|chiều|tối)$/u.exec(beforeDay)?.[1];
  const time = (dayFirstPeriod && afterDay ? `${afterDay} ${dayFirstPeriod}` : `${beforeDay} ${afterDay}`).trim()
    .replace(/^(?:lúc|vào|từ)\s+/u, '').replace(/^[,\s]+|(?:\s+(?:vào|của))?[,\s]*$/gu, '');
  if (!time) return date ? { slot: { date } } : { invalid: true };
  const periodOnly = /^(?:buổi\s+)?(sáng|trưa|chiều|tối)$/u.exec(time)?.[1];
  if (periodOnly) return { slot: date ? { date } : {}, period: periodOnly };
  const range = time.split(/\s*(?:[-–—]|\s+(?:đến|tới)\s+)\s*/u);
  const duration = /^(.*?)\s+(?:trong|kéo dài)\s+(\d+)\s*(phút|tiếng|giờ|h)$/u.exec(time);
  if (range.length > 2) return { invalid: true };
  const [first, last] = range;
  const suffix = last && !periodAtEnd(first!) ? periodAtEnd(last)?.[1] : undefined;
  const start = readClock(duration?.[1] ?? first!, suffix || undefined);
  if (start === undefined || start > 1425) return { invalid: true };
  const end = last ? readClock(last, periodAtEnd(first!)?.[1])
    : duration ? start + Number(duration[2]) * (duration[3] === 'phút' ? 1 : 60)
      : undefined;
  const finish = last && end === 0 ? 1440 : end;
  if (((last || duration) && finish === undefined) || (finish !== undefined && (finish > 1440 || finish - start < 15))) return { invalid: true };
  return { slot: { ...(date ? { date } : {}), start, ...(finish === undefined ? {} : { end: finish }) } };
}

export function taskSlotReply({ date, start, end }: TaskSlot, period?: string) {
  if (date && start !== undefined && end !== undefined) return 'Bạn có thể kiểm tra thông tin bên dưới rồi bấm Áp dụng.';
  return `${period ? `Mình đã ghi nhận buổi ${period}. ` : ''}Bạn có thể áp dụng đề xuất và bổ sung ngày giờ sau.`;
}
