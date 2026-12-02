import { useState } from 'react';

type Unit = 'hours' | 'minutes';
const factors: Record<Unit, number> = { hours: 60, minutes: 1 };
const amountFor = (minutes: number | null, unit: Unit) =>
  minutes === null ? '' : String(Math.round(minutes / factors[unit] * 100) / 100);

export default function DurationField({ label, minutes, onChange, min = 1, max = 60_000, required = false }: {
  label: string;
  minutes: number | null;
  onChange: (minutes: number | null) => void;
  min?: number;
  max?: number;
  required?: boolean;
}) {
  const [unit, setUnit] = useState<Unit>('hours');
  const [amount, setAmount] = useState(() => amountFor(minutes, 'hours'));
  return <div className="duration-field">
    <label className="planning-field">{label}
      <input type="number" step="any" inputMode="decimal" min={min / factors[unit]} max={max / factors[unit]}
        required={required} value={amount} onChange={(event) => {
          const value = event.target.value;
          setAmount(value);
          onChange(value === '' ? null : Math.round(Number(value) * factors[unit]));
        }} />
    </label>
    <label className="planning-field">Đơn vị
      <select value={unit} onChange={(event) => {
        const next = event.target.value as Unit;
        setUnit(next);
        setAmount(amountFor(minutes, next));
      }}>
        <option value="hours">Giờ</option>
        <option value="minutes">Phút</option>
      </select>
    </label>
  </div>;
}
