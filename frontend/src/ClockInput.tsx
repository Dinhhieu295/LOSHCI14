import { useState, type ComponentPropsWithoutRef } from 'react';
import { parseClockMinutes, timeLabel } from './clock';

type Props = Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'value' | 'defaultValue' | 'onChange' | 'onBlur'> & {
  value?: string;
  defaultValue?: string;
  endOfDay?: boolean;
  onTimeChange?: (value: string) => void;
};

export default function ClockInput({ value, defaultValue = '', endOfDay = false, onTimeChange, ...input }: Props) {
  const [draft, setDraft] = useState<string>();
  const [saved, setSaved] = useState(defaultValue);
  const display = value ?? saved;

  return <input
    {...input}
    type="text"
    placeholder="HH:mm"
    title="00:00, 12:00 PM và 00:00 AM đều là nửa đêm"
    value={draft ?? (display === '24:00' ? '00:00' : display)}
    onChange={(event) => {
      const field = event.currentTarget;
      const raw = field.value;
      const minute = parseClockMinutes(raw, endOfDay);
      field.setCustomValidity(!raw || minute !== undefined ? '' : 'Nhập giờ hợp lệ, ví dụ 14:30 hoặc 00:00.');
      setDraft(raw);
      if (minute !== undefined) onTimeChange?.(minute === 1440 ? '24:00' : timeLabel(minute));
      else if (!raw) onTimeChange?.('');
    }}
    onBlur={(event) => {
      if (event.currentTarget.validity.customError) return;
      const minute = parseClockMinutes(event.currentTarget.value, endOfDay);
      setSaved(minute === undefined ? '' : timeLabel(minute));
      setDraft(undefined);
    }}
  />;
}
