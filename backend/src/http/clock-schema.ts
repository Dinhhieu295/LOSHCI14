import { z } from 'zod';
import { formatClock, parseClockMinutes } from '../application/clock.js';

function clockSchema(endOfDay = false) {
  return z.string().transform((value, ctx) => {
    const minutes = parseClockMinutes(value, endOfDay);
    if (minutes !== undefined) return formatClock(minutes);
    ctx.issues.push({ code: 'custom', input: value, message: 'Giờ không hợp lệ. Nhập theo dạng HH:mm.' });
    return z.NEVER;
  });
}

export const clockTimeSchema = clockSchema();
export const endOfDayClockSchema = clockSchema(true);
