import { useEffect, useState, type ReactNode } from 'react';
import { ExternalLink, Send } from 'lucide-react';
import { api, type TelegramLinkCode, type TelegramScenarioKind, type TelegramSettings } from './api';
import ClockInput from './ClockInput';
import { parseClockMinutes, timeLabel } from './clock';
import DurationField from './DurationField';

const TIME_ZONES = [
  ['Asia/Ho_Chi_Minh', 'Việt Nam (UTC+7)'],
  ['Asia/Tokyo', 'Tokyo (UTC+9)'],
  ['Asia/Singapore', 'Singapore (UTC+8)'],
  ['Europe/London', 'London'],
  ['America/New_York', 'New York'],
];

const NOTIFICATIONS = [
  { kind: 'morning', key: 'morningEnabled', label: 'Bản tin sáng' },
  { kind: 'urgent', key: 'urgentEnabled', label: 'Cảnh báo hạn gấp' },
  { kind: 'nudge', key: 'nudgeEnabled', label: 'Nhắc trước lịch' },
  { kind: 'evening', key: 'eveningEnabled', label: 'Tổng kết tối' },
] as const;

const SEND_TIMES = [
  { key: 'morningMinute', label: 'Giờ gửi bản tin sáng' },
  { key: 'eveningMinute', label: 'Giờ gửi tổng kết tối' },
] as const;

type SettingsDraft = Partial<Pick<TelegramSettings,
  'timeZone' | typeof NOTIFICATIONS[number]['key'] | typeof SEND_TIMES[number]['key']
>> & { nudgeLeadMinutes?: number | null };

const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Không thao tác được với Telegram.');

export default function TelegramSettingsSection() {
  const [settings, setSettings] = useState<TelegramSettings>();
  const [draft, setDraft] = useState<SettingsDraft>({});
  const [linkCode, setLinkCode] = useState<TelegramLinkCode | null>(null);
  const [testKind, setTestKind] = useState<TelegramScenarioKind>('morning');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api<TelegramSettings>('/telegram/settings', { signal: controller.signal })
      .then(setSettings)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(errorText(reason));
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!linkCode || settings?.linked) return;
    const controller = new AbortController();
    let timer: number;
    const expiresAt = Date.parse(linkCode.expiresAt);

    async function checkConnection() {
      try {
        const connected = await api<TelegramSettings>('/telegram/settings', { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (connected.linked) {
          setSettings((current) => current && ({
            ...current,
            linked: true,
            telegramUsername: connected.telegramUsername,
            telegramFirstName: connected.telegramFirstName,
            linkedAt: connected.linkedAt,
          }));
          setLinkCode(null);
          setError('');
          setStatus('Đã kết nối Telegram.');
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      if (Date.now() >= expiresAt) {
        setLinkCode(null);
        setStatus('Mã đã hết hạn. Bấm Kết nối để lấy mã mới.');
        return;
      }
      timer = window.setTimeout(checkConnection, 3000);
    }

    timer = window.setTimeout(checkConnection, 3000);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [linkCode, settings?.linked]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await action();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  function edit(patch: SettingsDraft) {
    setDraft((current) => ({ ...current, ...patch }));
    setStatus('');
  }

  function save() {
    if (draft.nudgeLeadMinutes === null) return;
    void run(async () => {
      const updated = await api<TelegramSettings>('/telegram/settings', {
        method: 'PUT',
        body: JSON.stringify(draft),
      });
      setSettings(updated);
      setDraft({});
      setStatus('Đã lưu tùy chọn.');
    });
  }

  const connectionIssue = settings?.botConnectionIssue ?? (settings?.botConfigured === false ? 'missing_token' : null);
  const connectionMessage = connectionIssue === 'missing_token'
    ? 'Máy chủ thiếu token bot Telegram.'
    : connectionIssue === 'missing_webhook_secret' ? 'Máy chủ chưa cấu hình webhook Telegram.' : '';
  const linkedName = settings?.telegramUsername ? `@${settings.telegramUsername}` : settings?.telegramFirstName;
  const timeZone = draft.timeZone ?? settings?.timeZone;
  let copyableCode: ReactNode;
  if (linkCode) {
    const command = `/start ${linkCode.code}`;
    copyableCode = <div className="planning-actions">
      <code>{command}</code>
      <button type="button" className="soft-button" onClick={() => void run(async () => {
        await navigator.clipboard.writeText(command);
        setStatus('Đã sao chép lệnh.');
      })}>Sao chép</button>
    </div>;
  }

  return (
    <section className="panel planning-panel telegram-card" aria-labelledby="telegram-settings-title">
      <div className="planning-section-head">
        <h2 id="telegram-settings-title"><Send size={17} aria-hidden="true" /> Thông báo Telegram</h2>
        {settings && <span className="planning-pill">
          {connectionIssue ? 'Chưa cấu hình' : settings.linked ? linkedName || 'Đã kết nối' : 'Chưa kết nối'}
        </span>}
      </div>

      {settings && (
        <>
          {connectionMessage && <p className="telegram-note">{connectionMessage}</p>}
          {settings.linked ? (
            <div className="planning-actions telegram-connection">
              {!connectionIssue && <>
                <label className="planning-field">
                  <select aria-label="Loại thông báo gửi thử" value={testKind} disabled={busy}
                    onChange={(event) => setTestKind(event.target.value as TelegramScenarioKind)}>
                    {NOTIFICATIONS.map(({ kind, label }) => <option key={kind} value={kind}>{label}</option>)}
                  </select>
                </label>
                <button type="button" className="soft-button" disabled={busy} onClick={() => void run(async () => {
                  await api('/telegram/test-send', { method: 'POST', body: JSON.stringify({ kind: testKind }) });
                  setStatus('Đã gửi thử.');
                })}>Gửi thử</button>
              </>}
              <button type="button" className="soft-button" disabled={busy} onClick={() => void run(async () => {
                setSettings(await api<TelegramSettings>('/telegram/link', { method: 'DELETE' }));
                setLinkCode(null);
                setStatus('Đã ngắt kết nối.');
              })}>Ngắt kết nối</button>
            </div>
          ) : !connectionIssue && (
            <div className="telegram-connection">
              {linkCode ? (
                <>
                  <div className="planning-actions">
                    {linkCode.deepLinkUrl && <a className="primary-button" href={linkCode.deepLinkUrl} target="_blank" rel="noreferrer">
                      <ExternalLink size={15} aria-hidden="true" /> Mở Telegram
                    </a>}
                    <span className="telegram-note">
                      {linkCode.deepLinkUrl ? 'Bấm Start trong bot.' : 'Gửi lệnh bên dưới cho bot.'} Mã có hiệu lực 10 phút.
                    </span>
                  </div>
                  {linkCode.deepLinkUrl ? <details className="planning-scale">
                    <summary>Mã liên kết</summary>
                    {copyableCode}
                  </details> : copyableCode}
                </>
              ) : <button type="button" className="primary-button" disabled={busy} onClick={() => void run(async () => {
                setLinkCode(await api<TelegramLinkCode>('/telegram/link-code', { method: 'POST' }));
              })}>Kết nối</button>}
            </div>
          )}

          <form onSubmit={(event) => { event.preventDefault(); save(); }}>
            <fieldset className="telegram-preferences" disabled={busy} aria-label="Tùy chọn thông báo Telegram">
              <div className="telegram-toggles">
                {NOTIFICATIONS.map(({ key, label }) => (
                  <label className="planning-check" key={key}>
                    <input type="checkbox" checked={draft[key] ?? settings[key]}
                      onChange={(event) => edit({ [key]: event.target.checked })} />
                    {label}
                  </label>
                ))}
              </div>
              <details className="planning-scale telegram-times" onInvalidCapture={(event) => { event.currentTarget.open = true; }}>
                <summary>Giờ gửi và múi giờ</summary>
                <div className="telegram-prefs-grid">
                  {SEND_TIMES.map(({ key, label }) => {
                    const minute = draft[key] !== undefined ? draft[key] : settings[key];
                    return <label className="planning-field" key={key}>
                      {label}
                      <ClockInput value={minute == null ? '' : timeLabel(minute)}
                        onTimeChange={(value) => edit({ [key]: parseClockMinutes(value) ?? null })} />
                      <small>{settings[key] == null ? `Theo lịch nếu bỏ trống (${timeLabel(settings.schedule[key])})` : 'Bỏ trống để dùng giờ theo lịch'}</small>
                    </label>;
                  })}
                  <DurationField label="Nhắc trước lịch" min={0} max={120} required
                    minutes={draft.nudgeLeadMinutes !== undefined ? draft.nudgeLeadMinutes : settings.nudgeLeadMinutes ?? 30}
                    onChange={(nudgeLeadMinutes) => edit({ nudgeLeadMinutes })} />
                  <label className="planning-field">
                    Múi giờ
                    <select value={timeZone} onChange={(event) => edit({ timeZone: event.target.value })}>
                      {timeZone && !TIME_ZONES.some(([value]) => value === timeZone) && <option value={timeZone}>{timeZone}</option>}
                      {TIME_ZONES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                </div>
                <p className="telegram-note">Giờ yên lặng {settings.schedule.quietSummary}</p>
              </details>
              <button type="submit" className="primary-button" disabled={!Object.keys(draft).length}>Lưu tùy chọn</button>
            </fieldset>
          </form>
        </>
      )}
      {!settings && !error && <p role="status">Đang tải…</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {status && <p className="telegram-note" role="status">{status}</p>}
    </section>
  );
}
