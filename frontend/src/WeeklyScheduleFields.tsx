import { useRef, useState } from 'react';
import ClockInput from './ClockInput';
import { parseClockMinutes } from './clock';
import type { CalendarTime } from './api';
import { localDate, timeLabel, weekdays } from './studyPlanning';
import { dateOf, shiftDate, weekdayOf } from './taskCalendar';

type ShiftDraft = { id: number; weekday: number; start: string; end: string; originalDate?: string };
const maxShifts = 21;

export function readWeeklySlots(form: FormData): CalendarTime[] {
  const from = String(form.get('weekly.from') ?? '');
  const startDay = weekdayOf(dateOf(from));
  const fromUnchanged = from === form.get('weekly.originalFrom');
  const starts = form.getAll('weekly.start');
  const ends = form.getAll('weekly.end');
  const originalDates = form.getAll('weekly.originalDate');
  if (!from || !starts.length) throw new Error('Chọn ngày bắt đầu và ít nhất một buổi làm việc.');
  const slots = form.getAll('weekly.day').map((value, index) => {
    const weekday = Number(value);
    const start = parseClockMinutes(String(starts[index] ?? ''));
    const end = parseClockMinutes(String(ends[index] ?? ''), true);
    if (!weekday || start === undefined || end === undefined || end - start < 15) {
      throw new Error(`${weekdays[weekday - 1] ?? 'Mỗi buổi'} cần khung giờ dài ít nhất 15 phút.`);
    }
    const original = String(originalDates[index] ?? '');
    const date = fromUnchanged && original && weekdayOf(dateOf(original)) === weekday
      ? original : localDate(shiftDate(dateOf(from), (weekday - startDay + 7) % 7));
    return { date, start, end };
  });
  if (slots.some((slot, index) => slots.slice(0, index).some((other) =>
    weekdayOf(dateOf(slot.date)) === weekdayOf(dateOf(other.date)) && slot.start < other.end && other.start < slot.end))) {
    throw new Error('Các buổi trong tuần không được trùng giờ.');
  }
  return slots.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
}

export default function WeeklyScheduleFields({ from = '', slots = [], start, end }: {
  from?: string; slots?: CalendarTime[]; start?: number; end?: number;
}) {
  const firstDate = from || slots[0]?.date || '';
  const sequence = useRef(slots.length || 1);
  const [rows, setRows] = useState<ShiftDraft[]>(() => slots.length ? slots.map((slot, index) => ({
    id: index, weekday: weekdayOf(dateOf(slot.date)), start: timeLabel(slot.start), end: timeLabel(slot.end), originalDate: slot.date,
  })) : [{ id: 0, weekday: firstDate ? weekdayOf(dateOf(firstDate)) : weekdayOf(new Date()),
    start: start === undefined ? '' : timeLabel(start), end: end === undefined ? '' : timeLabel(end) }]);
  const update = (id: number, patch: Partial<ShiftDraft>) =>
    setRows((previous) => previous.map((row) => row.id === id ? { ...row, ...patch } : row));
  return <fieldset className="weekly-schedule-fields">
    <legend>Các buổi làm việc hằng tuần</legend>
    <label className="planning-field">Lặp từ ngày<input required type="date" name="weekly.from" defaultValue={firstDate} /></label>
    <input type="hidden" name="weekly.originalFrom" value={firstDate} />
    {rows.map((row, index) => <div className="weekly-schedule-row" key={row.id}>
      <input type="hidden" name="weekly.originalDate" value={row.originalDate ?? ''} />
      <label className="planning-field">Thứ<select name="weekly.day" aria-label={`Thứ của buổi ${index + 1}`} value={row.weekday}
        onChange={(event) => update(row.id, { weekday: Number(event.target.value) })}>
        {weekdays.map((day, dayIndex) => <option key={day} value={dayIndex + 1}>{day}</option>)}
      </select></label>
      <label className="planning-field">Giờ bắt đầu<ClockInput required name="weekly.start"
        aria-label={`Giờ bắt đầu buổi ${index + 1}`} value={row.start} onTimeChange={(value) => update(row.id, { start: value })} /></label>
      <label className="planning-field">Giờ kết thúc<ClockInput required name="weekly.end" endOfDay
        aria-label={`Giờ kết thúc buổi ${index + 1}`} value={row.end} onTimeChange={(value) => update(row.id, { end: value })} /></label>
      <button className="soft-button" type="button" aria-label={`Bỏ buổi ${index + 1}`} disabled={rows.length === 1}
        onClick={() => setRows((previous) => previous.filter((item) => item.id !== row.id))}>Bỏ</button>
    </div>)}
    <button className="soft-button" type="button" disabled={rows.length >= maxShifts} onClick={() => {
      const last = rows.at(-1)!;
      const weekday = Array.from({ length: 7 }, (_, index) => (last.weekday + index) % 7 + 1)
        .find((day) => !rows.some((row) => row.weekday === day)) ?? last.weekday;
      setRows([...rows, { id: sequence.current++, weekday, start: last.start, end: last.end }]);
    }}>Thêm buổi</button>
  </fieldset>;
}
