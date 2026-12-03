const clockPattern = /^(\d{1,2}):([0-5]\d)(?:\s*(AM|PM))?$/i;

export function parseClockMinutes(value: string, endOfDay = false): number | undefined {
  const match = clockPattern.exec(value.trim());
  if (!match) return undefined;
  const [, hours, minutes, period] = match;
  const hour = Number(hours);
  const minute = Number(minutes);
  const meridiem = period?.toUpperCase();
  if (hour === 24 && minute === 0 && !meridiem && endOfDay) return 1440;
  if (hour >= 24) return undefined;
  const midnightAlias = minute === 0 && ((hours === '12' && meridiem === 'PM') || (hours === '00' && meridiem === 'AM'));
  if (!midnightAlias && meridiem && (hour < 1 || hour > 12)) return undefined;
  const result = midnightAlias ? 0 : (meridiem ? hour % 12 + (meridiem === 'PM' ? 12 : 0) : hour) * 60 + minute;
  return endOfDay && result === 0 ? 1440 : result;
}

export function parseTimeRange(value: string): [number, number] | null {
  const [from, to, ...extra] = value.trim().split(/\s*(?:-|–|—|đến|to)\s*/i);
  if (!from || extra.length) return null;
  const start = parseClockMinutes(from);
  if (start === undefined) return null;
  const end = to === undefined ? Math.min(1440, start + 60) : parseClockMinutes(to, true);
  return end !== undefined && start < end ? [start, end] : null;
}

export function timeLabel(minutes: number) {
  return `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
