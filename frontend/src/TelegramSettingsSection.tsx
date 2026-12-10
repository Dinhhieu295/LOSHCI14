import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, RefreshCw, Send, Unlink } from 'lucide-react';
import {
  api,
  type TelegramLinkCode,
  type TelegramScenarioKind,
  type TelegramSettings,
} from './api';

const TIME_ZONES = [
  { value: 'Asia/Ho_Chi_Minh', label: 'Asia/Ho_Chi_Minh (GMT+7)' },
  { value: 'Asia/Tokyo', label: 'Asia/Tokyo (GMT+9)' },
  { value: 'Asia/Singapore', label: 'Asia/Singapore (GMT+8)' },
  { value: 'Europe/London', label: 'Europe/London (GMT+0/+1)' },
  { value: 'America/New_York', label: 'America/New_York (ET)' },
];

const TEST_SCENARIOS: { value: TelegramScenarioKind; label: string }[] = [
  { value: 'morning', label: 'Bản tin mở ngày' },
  { value: 'urgent', label: 'Cảnh báo khẩn cấp' },
  { value: 'nudge', label: 'Nhắc trước lịch 30 phút' },
  { value: 'evening', label: 'Tổng kết buổi tối' },
];

function formatClock(minute: number): string {
  const safe = Math.max(0, Math.min(1440, Math.round(minute)));
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Không thao tác được với Telegram.');

export default function TelegramSettingsSection() {
  const [settings, setSettings] = useState<TelegramSettings>();
  const [linkCode, setLinkCode] = useState<TelegramLinkCode | null>(null);
  const [testKind, setTestKind] = useState<TelegramScenarioKind>('morning');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  const loadSettings = useCallback(async (signal?: AbortSignal) => {
    const data = await api<TelegramSettings>('/telegram/settings', { signal });
    if (!signal?.aborted) {
      setSettings(data);
      if (data.linked) setLinkCode(null);
    }
    return data;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadSettings(controller.signal).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(errorText(reason));
    });
    return () => controller.abort();
  }, [loadSettings]);

  // Automatically detect when user presses Start in Telegram after opening the bot link
  useEffect(() => {
    if (!linkCode || settings?.linked) return;
    let active = true;
    const interval = window.setInterval(() => {
      loadSettings().then((data) => {
        if (active && data.linked) {
          setStatus('Đã kết nối Telegram thành công và bật thông báo tự động!');
        }
      }).catch(() => undefined);
    }, 3000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [linkCode, loadSettings, settings?.linked]);

  async function savePreferences(
    patch: Partial<Pick<TelegramSettings, 'timeZone' | 'morningEnabled' | 'eveningEnabled' | 'urgentEnabled' | 'nudgeEnabled'>>,
  ) {
    if (!settings || busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const updated = await api<TelegramSettings>('/telegram/settings', {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      setSettings(updated);
      setStatus('Đã lưu tùy chọn thông báo Telegram.');
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function handleConnectTelegram() {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    setCopied(false);
    try {
      const created = await api<TelegramLinkCode>('/telegram/link-code', { method: 'POST' });
      setLinkCode(created);
      if (created.deepLinkUrl) {
        const opened = window.open(created.deepLinkUrl, '_blank', 'noopener,noreferrer');
        setStatus(
          opened
            ? `Đã mở @${created.botUsername} trên Telegram — hãy bấm nút Start để hoàn tất kết nối.`
            : `Hãy bấm nút "Mở @${created.botUsername}" bên dưới rồi chọn Start để hoàn tất kết nối.`,
        );
      } else {
        setStatus('Đã tạo mã liên kết (hiệu lực 10 phút). Hãy gửi lệnh bên dưới cho bot Telegram.');
      }
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlink() {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const updated = await api<TelegramSettings>('/telegram/link', { method: 'DELETE' });
      setSettings(updated);
      setLinkCode(null);
      setStatus('Đã hủy kết nối Telegram và tắt thông báo.');
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function handleTestSend() {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await api('/telegram/test-send', {
        method: 'POST',
        body: JSON.stringify({ kind: testKind }),
      });
      const label = TEST_SCENARIOS.find((item) => item.value === testKind)?.label ?? testKind;
      setStatus(`Đã gửi thử "${label}" tới Telegram của bạn.`);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function copyCommand(command: string) {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Trình duyệt không hỗ trợ sao chép tự động — hãy copy mã thủ công.');
    }
  }

  const commandText = linkCode ? `/start ${linkCode.code}` : '';

  return (
    <section className="panel planning-panel telegram-card" aria-labelledby="telegram-settings-title">
      <div className="planning-section-head">
        <div>
          <h2 id="telegram-settings-title"><Send size={17} aria-hidden="true" /> Thông báo Telegram</h2>
          <p>Nhận bản tin sáng, cảnh báo hạn khẩn cấp, nhắc trước phiên học/ca làm và tổng kết buổi tối ngay trên Telegram.</p>
        </div>
        {settings && (
          <span className={`planning-pill ${settings.linked ? 'telegram-pill-linked' : ''}`}>
            {settings.linked
              ? `Đang bật · ${settings.telegramUsername ? `@${settings.telegramUsername}` : (settings.telegramFirstName || 'Telegram')}`
              : settings.botConfigured
                ? 'Đang tắt · Chưa kết nối bot'
                : 'Đang tắt · Chưa cấu hình Bot Token'}
          </span>
        )}
      </div>

      {settings ? (
        <>
          <div className="telegram-link-box">
            {settings.linked ? (
              <div className="telegram-connected-row">
                <div>
                  <strong>Đang kết nối với {settings.telegramUsername ? `@${settings.telegramUsername}` : (settings.telegramFirstName || 'Telegram')}</strong>
                  <p>
                    Gõ <code>/today</code>, <code>/urgent</code> hoặc <code>/evening</code> trực tiếp trong khung chat Telegram bất cứ lúc nào.
                  </p>
                </div>
                <div className="telegram-test-bar">
                  <select
                    aria-label="Chọn kịch bản gửi thử"
                    value={testKind}
                    disabled={busy}
                    onChange={(event) => setTestKind(event.target.value as TelegramScenarioKind)}
                  >
                    {TEST_SCENARIOS.map((item) => (
                      <option key={item.value} value={item.value}>{item.label}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="primary-button"
                    disabled={busy || !settings.botConfigured}
                    onClick={() => void handleTestSend()}
                  >
                    <Send size={14} aria-hidden="true" /> Gửi thử
                  </button>
                  <button
                    type="button"
                    className="soft-button"
                    disabled={busy}
                    onClick={() => void handleUnlink()}
                  >
                    <Unlink size={14} aria-hidden="true" /> Hủy kết nối
                  </button>
                </div>
              </div>
            ) : (
              <div className="telegram-link-steps">
                <div className="planning-section-head">
                  <div>
                    <strong>Thông báo Telegram đang tắt</strong>
                    {settings.botConfigured && <p>Mở bot Telegram và nhấn <strong>Start</strong> để xác nhận kết nối.</p>}
                  </div>
                  <div className="planning-actions">
                    <button
                      type="button"
                      className="primary-button"
                      disabled={busy || !settings.botConfigured}
                      onClick={() => void handleConnectTelegram()}
                    >
                      <ExternalLink size={15} aria-hidden="true" /> {linkCode ? 'Mở lại link kết nối' : 'Kết nối với Bot Telegram'}
                    </button>
                    {linkCode && (
                      <button
                        type="button"
                        className="soft-button"
                        disabled={busy}
                        onClick={() => void loadSettings()}
                      >
                        <RefreshCw size={14} aria-hidden="true" /> Kiểm tra lại
                      </button>
                    )}
                  </div>
                </div>

                {linkCode && (
                  <div className="telegram-code-row">
                    <div>
                      <strong>Đang chờ bạn bấm Start trên Telegram…</strong>
                      <p>
                        Nếu cửa sổ Telegram không tự mở, hãy bấm nút mở bot hoặc gửi lệnh <code className="telegram-code-value">{commandText}</code> cho bot.
                      </p>
                    </div>
                    <div className="planning-actions">
                      {linkCode.deepLinkUrl && (
                        <a className="primary-button" href={linkCode.deepLinkUrl} target="_blank" rel="noreferrer">
                          <ExternalLink size={14} aria-hidden="true" /> Mở @{linkCode.botUsername}
                        </a>
                      )}
                      <button type="button" className="soft-button" onClick={() => void copyCommand(commandText)}>
                        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                        {copied ? 'Đã sao chép' : 'Sao chép lệnh'}
                      </button>
                    </div>
                  </div>
                )}

                {!settings.botConfigured && (
                  <p className="telegram-note">
                    Máy chủ cần cấu hình <code>TELEGRAM_BOT_TOKEN</code> để liên kết với bot Telegram.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="telegram-prefs-grid">
            <label className="planning-field">
              Múi giờ gửi bản tin
              <select
                value={settings.timeZone}
                disabled={busy}
                onChange={(event) => void savePreferences({ timeZone: event.target.value })}
              >
                {!TIME_ZONES.some((tz) => tz.value === settings.timeZone) && (
                  <option value={settings.timeZone}>{settings.timeZone}</option>
                )}
                {TIME_ZONES.map((tz) => (
                  <option key={tz.value} value={tz.value}>{tz.label}</option>
                ))}
              </select>
            </label>
            <div className="telegram-schedule-hint">
              <strong>Giờ gửi đồng bộ theo Thói quen xếp lịch</strong>
              <p>
                Mở ngày <code>{formatClock(settings.schedule.morningMinute)}</code> · Tổng kết tối <code>{formatClock(settings.schedule.eveningMinute)}</code> · Yên lặng <code>{settings.schedule.quietSummary}</code>
              </p>
            </div>
          </div>

          {!settings.linked && (
            <p className="telegram-note">
              Kết nối với bot Telegram ở trên để mở khóa và bật các loại thông báo bên dưới.
            </p>
          )}

          <div
            className={`telegram-toggles ${!settings.linked ? 'telegram-toggles-locked' : ''}`}
            role="group"
            aria-label="Loại thông báo Telegram"
          >
            <label className="telegram-toggle-item">
              <input
                type="checkbox"
                checked={settings.linked && settings.morningEnabled}
                disabled={busy || !settings.linked}
                onChange={(event) => void savePreferences({ morningEnabled: event.target.checked })}
              />
              <div>
                <strong>Bản tin mở ngày</strong>
                <span>Tổng hợp việc khẩn cấp, lịch hôm nay và tối đa 3 việc ưu tiên kèm khung giờ trống.</span>
              </div>
            </label>
            <label className="telegram-toggle-item">
              <input
                type="checkbox"
                checked={settings.linked && settings.urgentEnabled}
                disabled={busy || !settings.linked}
                onChange={(event) => void savePreferences({ urgentEnabled: event.target.checked })}
              />
              <div>
                <strong>Cảnh báo khẩn cấp &amp; nguy cơ trễ hạn</strong>
                <span>Báo sớm khi có việc quá hạn, kỳ thi ngày mai hoặc phần việc vượt quỹ giờ trống 48h.</span>
              </div>
            </label>
            <label className="telegram-toggle-item">
              <input
                type="checkbox"
                checked={settings.linked && settings.nudgeEnabled}
                disabled={busy || !settings.linked}
                onChange={(event) => void savePreferences({ nudgeEnabled: event.target.checked })}
              />
              <div>
                <strong>Tự động nhắc trước 30 phút khi tới lịch công việc</strong>
                <span>Nhắc trước 30 phút cho công việc, phiên học, bài tập hoặc ca làm sắp bắt đầu.</span>
              </div>
            </label>
            <label className="telegram-toggle-item">
              <input
                type="checkbox"
                checked={settings.linked && settings.eveningEnabled}
                disabled={busy || !settings.linked}
                onChange={(event) => void savePreferences({ eveningEnabled: event.target.checked })}
              />
              <div>
                <strong>Tổng kết buổi tối</strong>
                <span>Chỉ gửi khi còn phiên chưa xong hôm nay hoặc có hạn gấp trong ngày mai.</span>
              </div>
            </label>
          </div>
        </>
      ) : !error ? (
        <p role="status">Đang tải cấu hình Telegram…</p>
      ) : null}

      {error && <p className="form-error" role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
