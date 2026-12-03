import { useEffect, useState, type FormEvent } from 'react';
import { api, type CalendarFocusHours, type CalendarPeriod, type CalendarPreferences, type CalendarSleepSchedule, type FocusWindow,
  type SleepHours, type SleepTime } from './api';
import { CalendarDialog } from './CalendarEditors';
import ClockInput from './ClockInput';
import { calendarAwakeWindow } from './studyPlanning';
import './planning.css';
import './timetable.css';

const path = '/calendar/preferences';
const periods: CalendarPeriod[] = ['morning', 'afternoon', 'evening'];
const periodOptions: Record<CalendarPeriod, FocusWindow> = {
  morning: { start: '07:00', end: '11:00' }, afternoon: { start: '13:00', end: '17:00' }, evening: { start: '18:00', end: '22:00' },
};
const defaultFocus: FocusWindow = { start: '19:00', end: '21:30' };
const defaultFallback: FocusWindow = { start: '14:00', end: '17:00' };
const defaultSleep: SleepHours = { bedtime: '23:00', wakeTime: '07:00' };
const defaults: CalendarPreferences = {
  periodOrder: periods, dailyMinutes: 180, sessionMinutes: 90, adaptive: false,
  sleep: { weekday: defaultSleep, afterWakeMinutes: 30, beforeSleepMinutes: 30 }, breakMinutes: 15, focusHours: null,
};
type Draft = Omit<CalendarPreferences, 'dailyMinutes' | 'sessionMinutes' | 'breakMinutes' | 'sleep'> & {
  dailyMinutes: number | '';
  sessionMinutes: number | '';
  breakMinutes: number | '';
  sleep: CalendarSleepSchedule | null;
  focusHours: CalendarFocusHours | null;
};

function describeFocusWindow({ start, end }: FocusWindow) {
  if (!start || !end || start === end) return '';
  const minuteOf = (time: string) => {
    const [hour, minute] = time.split(':').map(Number);
    return hour * 60 + minute;
  };
  const overnight = end < start;
  const length = minuteOf(end) - minuteOf(start) + (overnight ? 1440 : 0);
  const hours = Math.floor(length / 60);
  const duration = [hours ? `${hours} giờ` : '', length % 60 ? `${length % 60} phút` : ''].filter(Boolean).join(' ');
  return `${start}–${end}${overnight ? ' hôm sau' : ''} · ${duration}`;
}

function FocusHoursTable({ hours, onChange }: { hours: CalendarFocusHours | null; onChange: (value: CalendarFocusHours | null) => void }) {
  const preferredDescription = hours ? describeFocusWindow(hours.preferred) : '';
  const fallbackDescription = hours?.fallback ? describeFocusWindow(hours.fallback) : '';
  const row = (key: 'preferred' | 'fallback', label: string, window: FocusWindow) =>
    <tr key={key}>
      <th scope="row">{label}</th>
      <td><ClockInput aria-label={`${label} từ giờ`} required value={window.start}
        onTimeChange={(start) => hours && onChange({ ...hours, [key]: { ...window, start } })} /></td>
      <td><ClockInput aria-label={`${label} đến giờ`} required value={window.end}
        onTimeChange={(end) => hours && onChange({ ...hours, [key]: { ...window, end } })} /></td>
    </tr>;
  return <fieldset className="calendar-focus-hours">
    <legend>Khung giờ tập trung</legend>
    <label className="calendar-adaptive-option"><input type="checkbox" checked={Boolean(hours)} onChange={(event) =>
      onChange(event.target.checked ? { preferred: defaultFocus } : null)} /> Ưu tiên khung giờ cụ thể</label>
    {hours && <>
      <table>
        <thead><tr><th scope="col">Khung</th><th scope="col">Từ</th><th scope="col">Đến</th></tr></thead>
        <tbody>
          {row('preferred', 'Ưu tiên', hours.preferred)}
          {hours.fallback && row('fallback', 'Thay thế', hours.fallback)}
        </tbody>
      </table>
      <output className="calendar-focus-summary" aria-live="polite">
        {preferredDescription && <span>Ưu tiên {preferredDescription}</span>}
        {fallbackDescription && <span>Thay thế {fallbackDescription}</span>}
      </output>
      <label className="calendar-adaptive-option"><input type="checkbox" checked={Boolean(hours.fallback)} onChange={(event) =>
        onChange({ preferred: hours.preferred, ...(event.target.checked ? { fallback: defaultFallback } : {}) })} /> Thêm khung thay thế</label>
      <p>12:00 PM và 00:00 AM đều được lưu là 00:00 (nửa đêm). 12:00 là giữa trưa.</p>
    </>}
  </fieldset>;
}

function SleepPatternField({ kind, value, onChange }: {
  kind: 'wake' | 'bed'; value: SleepTime; onChange: (value: SleepTime) => void;
}) {
  const pattern = typeof value === 'string' ? { mode: 'fixed' as const, time: value } : value;
  const waking = kind === 'wake';
  const anchor = pattern.mode === 'range' ? (waking ? pattern.end : pattern.start) : pattern.time;
  return <div className="calendar-sleep-pattern">
    <label className="planning-field">{waking ? 'Bạn thường thức dậy thế nào?' : 'Bạn thường đi ngủ thế nào?'}
      <select value={pattern.mode} onChange={(event) => {
        const mode = event.target.value as typeof pattern.mode;
        if (mode !== 'range') { onChange({ mode, time: anchor }); return; }
        const [hour, minutes] = (anchor || (waking ? '07:00' : '23:00')).split(':');
        const next = `${String((Number(hour) + 1) % 24).padStart(2, '0')}:${minutes}`;
        onChange({ mode, start: anchor || (waking ? '07:00' : '23:00'), end: next });
      }}>
        <option value="fixed">Giờ cố định</option>
        <option value="range">Dao động trong một khoảng</option>
        <option value="irregular">Tùy ngày, ít theo giờ</option>
      </select>
    </label>
    {pattern.mode === 'range' ? <div className="calendar-sleep-range-fields">
      <label className="planning-field">{waking ? 'Thức sớm nhất' : 'Ngủ sớm nhất'}
        <ClockInput required value={pattern.start} onTimeChange={(start) => onChange({ ...pattern, start })} />
      </label>
      <label className="planning-field">{waking ? 'Thức muộn nhất' : 'Ngủ muộn nhất'}
        <ClockInput required value={pattern.end} onTimeChange={(end) => onChange({ ...pattern, end })} />
      </label>
    </div> : <label className="planning-field">{pattern.mode === 'irregular'
      ? (waking ? 'Mốc muộn bạn thường đã thức' : 'Mốc sớm bạn có thể đi ngủ')
      : (waking ? 'Giờ thức dậy' : 'Giờ đi ngủ')}
      <ClockInput required value={pattern.time} onTimeChange={(time) => onChange({ ...pattern, time })} />
    </label>}
  </div>;
}

function SleepFields({ label, hours, onChange }: { label: string; hours: SleepHours; onChange: (hours: SleepHours) => void }) {
  return <fieldset className="calendar-sleep-fields">
    <legend>{label}</legend>
    <SleepPatternField kind="wake" value={hours.wakeTime} onChange={(wakeTime) => onChange({ ...hours, wakeTime })} />
    <SleepPatternField kind="bed" value={hours.bedtime} onChange={(bedtime) => onChange({ ...hours, bedtime })} />
  </fieldset>;
}

export default function CalendarPreferencesDialog({ onboarding, onClose, onSaved }: {
  onboarding: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [preferences, setPreferences] = useState<Draft>();
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api<CalendarPreferences | null>(path, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        const { periodOrder, dailyMinutes, sessionMinutes, adaptive, sleep, breakMinutes, focusHours } = result ?? defaults;
        const [first, second] = periodOrder;
        setPreferences({ periodOrder: [...new Set([...periodOrder, ...periods])], dailyMinutes, sessionMinutes, adaptive,
          sleep: sleep ?? null, breakMinutes: breakMinutes ?? 15, focusHours: focusHours === undefined && first
            ? { preferred: periodOptions[first], ...(second ? { fallback: periodOptions[second] } : {}) } : focusHours ?? null });
      }).catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Không tải được thói quen xếp lịch.');
      });
    return () => controller.abort();
  }, [attempt]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !preferences || preferences.dailyMinutes === '' || preferences.sessionMinutes === '' || preferences.breakMinutes === '') return;
    if (preferences.sessionMinutes > preferences.dailyMinutes) {
      setError('Thời lượng một phiên phải nhỏ hơn hoặc bằng thời lượng mỗi ngày.');
      return;
    }
    if ([preferences.focusHours?.preferred, preferences.focusHours?.fallback].some((window) => window && window.start === window.end)) {
      setError('Giờ bắt đầu và giờ kết thúc của mỗi khung tập trung phải khác nhau.');
      return;
    }
    if (preferences.sleep) {
      const { weekday, weekend, afterWakeMinutes = 0, beforeSleepMinutes = 0 } = preferences.sleep;
      for (const hours of [weekday, weekend ?? weekday]) {
        if ([hours.wakeTime, hours.bedtime].some((time) => typeof time !== 'string' && time.mode === 'range' && time.start === time.end)) {
          setError('Hai đầu khoảng giờ thức hoặc giờ ngủ phải khác nhau.');
          return;
        }
        if (calendarAwakeWindow(hours).length <= afterWakeMinutes + beforeSleepMinutes) {
          setError('Kiểm tra giờ ngủ, giờ thức và khoảng đệm để chừa lại thời gian có thể xếp lịch.');
          return;
        }
      }
    }
    setError('');
    setBusy(true);
    try {
      await api<void>(path, { method: 'PUT', body: JSON.stringify(preferences) });
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không lưu được thói quen xếp lịch.');
    } finally {
      setBusy(false);
    }
  }

  const sleep = preferences?.sleep;
  return <CalendarDialog title={onboarding ? 'Khảo sát thói quen xếp lịch' : 'Thói quen xếp lịch'} wide busy={busy} onClose={onClose}>
    <p>LifeOS dùng các lựa chọn này để gợi ý phiên làm bài tập và công việc phù hợp với bạn.</p>
    {preferences ? <form className="calendar-editor calendar-survey" onSubmit={save}>
      <div className="calendar-survey-sections">
        <fieldset className="calendar-editor-fields" disabled={busy} aria-label="Nhịp sinh hoạt">
          <label className="calendar-adaptive-option">
            <input type="checkbox" checked={Boolean(sleep)} onChange={(event) =>
              setPreferences({ ...preferences, sleep: event.target.checked ? defaults.sleep ?? null : null })} />
            <span><strong>Giữ giờ ngủ</strong><small>Giờ ngủ được chừa ra kể cả khi việc sắp đến hạn.</small></span>
          </label>
          {sleep && <>
            <SleepFields label="Thứ hai đến thứ sáu" hours={sleep.weekday}
              onChange={(weekday) => setPreferences({ ...preferences, sleep: { ...sleep, weekday } })} />
            <label className="calendar-adaptive-option">
              <input type="checkbox" checked={Boolean(sleep.weekend)} onChange={(event) => {
                const { weekend: _previous, ...everyday } = sleep;
                setPreferences({ ...preferences, sleep: { ...everyday, ...(event.target.checked ? { weekend: sleep.weekday } : {}) } });
              }} /> Cuối tuần có giờ ngủ khác
            </label>
            {sleep.weekend && <SleepFields label="Thứ bảy và chủ nhật" hours={sleep.weekend}
              onChange={(weekend) => setPreferences({ ...preferences, sleep: { ...sleep, weekend } })} />}
            <p>Có thể nhập khoảng qua nửa đêm, ví dụ ngủ từ 23:00 đến 01:00. LifeOS lấy mốc thức muộn và mốc ngủ sớm để chừa thời gian.</p>
            <div className="calendar-sleep-range-fields">
              <label className="planning-field">Chờ sau khi thức (phút)
                <input type="number" min={0} max={120} step={1} inputMode="numeric" required
                  value={Number.isNaN(sleep.afterWakeMinutes) ? '' : sleep.afterWakeMinutes ?? 0}
                  onChange={(event) => setPreferences({ ...preferences, sleep: { ...sleep, afterWakeMinutes: event.target.valueAsNumber } })} />
              </label>
              <label className="planning-field">Nghỉ trước khi ngủ (phút)
                <input type="number" min={0} max={120} step={1} inputMode="numeric" required
                  value={Number.isNaN(sleep.beforeSleepMinutes) ? '' : sleep.beforeSleepMinutes ?? 0}
                  onChange={(event) => setPreferences({ ...preferences, sleep: { ...sleep, beforeSleepMinutes: event.target.valueAsNumber } })} />
              </label>
            </div>
          </>}
          <label className="planning-field">Nghỉ giữa các phiên (phút)
            <input type="number" inputMode="numeric" min={0} max={60} step={1} required value={preferences.breakMinutes}
              onChange={(event) => setPreferences({ ...preferences, breakMinutes: event.target.value ? event.target.valueAsNumber : '' })} />
          </label>
        </fieldset>
        <fieldset className="calendar-editor-fields" disabled={busy} aria-label="Thói quen tập trung">
          <FocusHoursTable hours={preferences.focusHours} onChange={(focusHours) => setPreferences({ ...preferences, focusHours })} />
          <label className="planning-field">Thời lượng ngày thường (phút)
            <input type="number" inputMode="numeric" min={30} max={360} step={1} required value={preferences.dailyMinutes}
              onChange={(event) => setPreferences({ ...preferences, dailyMinutes: event.target.value ? event.target.valueAsNumber : '' })} />
            <small>Việc đến hạn hôm nay hoặc ngày mai có thể dùng thêm giờ rảnh.</small>
          </label>
          <label className="planning-field">Tối đa mỗi phiên (phút)
            <input type="number" inputMode="numeric" min={15} max={90} step={1} required value={preferences.sessionMinutes}
              onChange={(event) => setPreferences({ ...preferences, sessionMinutes: event.target.value ? event.target.valueAsNumber : '' })} />
          </label>
          <label className="calendar-adaptive-option">
            <input type="checkbox" checked={preferences.adaptive} onChange={(event) =>
              setPreferences({ ...preferences, adaptive: event.target.checked })} />
            <span><strong>Tự điều chỉnh theo thói quen</strong><small>Ưu tiên dần những buổi bạn thường chọn khi dời phiên đã lưu.</small></span>
          </label>
        </fieldset>
      </div>
      <div className="planning-actions">
        <button className="primary-button" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu thói quen'}</button>
        <button className="soft-button" type="button" disabled={busy} onClick={onClose}>{onboarding ? 'Để sau' : 'Hủy'}</button>
      </div>
    </form> : !error && <p role="status">Đang tải thói quen xếp lịch…</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {error && !preferences && <button type="button" className="soft-button" onClick={() => {
      setError(''); setAttempt((value) => value + 1);
    }}>Thử lại</button>}
  </CalendarDialog>;
}
