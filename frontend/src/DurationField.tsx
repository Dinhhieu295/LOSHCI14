import { useId, useState } from 'react';

const split = (minutes: number | null): [string, string] => minutes === null
  ? ['', ''] : [String(Math.floor(minutes / 60)), String(minutes % 60)];

export default function DurationField({ label, minutes, onChange, min = 1, max = 60_000, required = false, name }: {
  label: string;
  minutes: number | null;
  onChange?: (minutes: number | null) => void;
  min?: number;
  max?: number;
  required?: boolean;
  name?: string;
}) {
  const id = useId();
  const [[hours, remainder], setParts] = useState(() => split(minutes));
  const total = hours === '' && remainder === '' ? null : Number(hours) * 60 + Number(remainder);
  const error = total === null
    ? required ? 'Nhập số giờ hoặc số phút.' : ''
    : total < min || total > max ? `Thời lượng phải từ ${formatDuration(min)} đến ${formatDuration(max)}.` : '';

  function update(nextHours: string, nextRemainder: string) {
    setParts([nextHours, nextRemainder]);
    onChange?.(nextHours === '' && nextRemainder === '' ? null : Number(nextHours) * 60 + Number(nextRemainder));
  }

  return <div className="duration-control" role="group" aria-labelledby={id}>
    <span id={id} className="duration-label">{label}</span>
    <div className="duration-field">
      <label className="planning-field">
        <input aria-label={`${label}, giờ`} type="number" step={1} inputMode="numeric" min={0} max={Math.floor(max / 60)}
          ref={(input) => input?.setCustomValidity(error)} value={hours}
          onChange={(event) => update(event.target.value, remainder)} />
        <span className="duration-unit">Giờ</span>
      </label>
      <label className="planning-field">
        <input aria-label={`${label}, phút`} type="number" step={1} inputMode="numeric" min={0} max={59}
          value={remainder} onChange={(event) => update(hours, event.target.value)} />
        <span className="duration-unit">Phút</span>
      </label>
    </div>
    {name && <input type="hidden" name={name} value={total ?? ''} />}
  </div>;
}

export function formatDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return [hours > 0 && `${hours} giờ`, (remainder > 0 || !hours) && `${remainder} phút`].filter(Boolean).join(' ');
}
