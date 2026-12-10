import { useEffect, useState, type FormEvent } from 'react';
import { Bell, CalendarDays, KeyRound, Moon } from 'lucide-react';
import { api, assistantProviders, type AiProvider } from './api';
import TelegramSettingsSection from './TelegramSettingsSection';
import './planning.css';

type AiSettings = {
  configured: boolean;
  hasPersonalKey: boolean;
  canSaveKey: boolean;
  canRemoveConnection?: boolean;
  ollamaEnabled: boolean;
  provider: AiProvider;
  model: string;
  defaultModels: Record<AiProvider, string>;
};

const path = '/assistant/settings';
const selectedProvider = (settings: AiSettings) =>
  !settings.canSaveKey && settings.ollamaEnabled ? 'ollama' : settings.provider;
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Không cập nhật được cài đặt AI.';

export default function SettingsPage({ dark, reminders, onTheme, onReminders, onEditCalendarPreferences }: {
  dark: boolean;
  reminders: boolean;
  onTheme: (enabled: boolean) => void;
  onReminders: (enabled: boolean) => void;
  onEditCalendarPreferences: () => void;
}) {
  const [settings, setSettings] = useState<AiSettings>();
  const [provider, setProvider] = useState<AiProvider>('openai');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [attempt, setAttempt] = useState(0);
  const serverOllama = provider === 'ollama' && settings?.ollamaEnabled && !(settings.hasPersonalKey && settings.provider === 'ollama') && !apiKey.trim();

  useEffect(() => {
    const controller = new AbortController();
    api<AiSettings>(path, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setSettings(result);
      setProvider(selectedProvider(result));
      setModel(result.model);
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(errorText(reason));
    });
    return () => controller.abort();
  }, [attempt]);

  async function update(method: 'PUT' | 'DELETE') {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const result = await api<AiSettings>(path, {
        method,
        body: method === 'PUT' ? JSON.stringify({
          provider, model: serverOllama ? undefined : model.trim() || undefined, apiKey: apiKey.trim() || undefined,
        }) : undefined,
      });
      setSettings(result);
      setProvider(selectedProvider(result));
      setModel(result.model);
      setApiKey('');
      setStatus(method === 'PUT' ? 'Đã lưu kết nối AI.' : 'Đã gỡ kết nối AI.');
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  const save = (event: FormEvent) => { event.preventDefault(); void update('PUT'); };

  return <div className="planning-page lifeos-settings">
    <header className="planning-heading"><h1>Cài đặt</h1></header>
    <section className="panel planning-panel" aria-labelledby="calendar-preferences-title">
      <div className="planning-section-head">
        <h2 id="calendar-preferences-title"><CalendarDays size={17} aria-hidden="true" /> Thói quen xếp lịch</h2>
        <button className="soft-button" type="button" onClick={onEditCalendarPreferences}>Chỉnh thói quen</button>
      </div>
    </section>
    <TelegramSettingsSection />
    <section className="panel planning-panel" aria-labelledby="ai-settings-title">
      <div className="planning-section-head">
        <h2 id="ai-settings-title"><KeyRound size={17} aria-hidden="true" /> Trợ lý AI</h2>
        {settings && <span className="planning-pill">{settings.hasPersonalKey ? 'Đã lưu khóa cá nhân'
          : settings.configured ? (settings.provider === 'ollama' ? 'Đã kết nối Ollama' : 'Dùng khóa máy chủ') : 'Chưa kết nối'}</span>}
      </div>
      {settings ? <>
        {settings.canSaveKey || settings.ollamaEnabled || settings.provider === 'ollama' ? <form className="planning-editor ai-settings-form" onSubmit={save}>
          <label className="planning-field">Nhà cung cấp
            <select value={provider} disabled={busy} onChange={(event) => {
              const next = event.target.value as AiProvider;
              setProvider(next);
              setModel(next === settings.provider ? settings.model : settings.defaultModels[next]);
              setApiKey('');
              setStatus('');
              setError('');
            }}>
              {Object.entries(assistantProviders).filter(([id]) => settings.canSaveKey || (id === 'ollama' && settings.ollamaEnabled))
                .map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="planning-field">Model
            <input value={serverOllama ? settings.defaultModels.ollama : model} readOnly={Boolean(serverOllama)}
              disabled={busy} maxLength={100} placeholder={settings.defaultModels[provider]}
              onChange={(event) => setModel(event.target.value)} />
          </label>
          {settings.canSaveKey && <label className="planning-field ai-settings-key">API key
            <input type="password" autoComplete="new-password" spellCheck={false} minLength={12} maxLength={512} value={apiKey}
              required={!serverOllama && (!settings.hasPersonalKey || provider !== settings.provider)} disabled={busy}
              placeholder={settings.hasPersonalKey && provider === settings.provider ? 'Nhập khóa mới để thay thế' : 'Nhập API key của bạn'}
              onChange={(event) => setApiKey(event.target.value)} />
          </label>}
          <div className="planning-actions ai-settings-key">
            <button className="primary-button" type="submit" disabled={busy}>
              {busy ? 'Đang xử lý…' : 'Lưu kết nối'}
            </button>
            {(settings.canRemoveConnection ?? (settings.hasPersonalKey || settings.provider === 'ollama')) && <button type="button" className="soft-button" disabled={busy}
              onClick={() => void update('DELETE')}>{settings.provider === 'ollama' ? 'Gỡ kết nối' : 'Gỡ khóa'}</button>}
            {provider === 'groq' && <a className="soft-button" href="https://console.groq.com/keys" target="_blank"
              rel="noreferrer">Tạo khóa GroqCloud</a>}
          </div>
        </form> : <p>Máy chủ cần cấu hình lưu khóa AI cá nhân.</p>}
      </> : !error && <p role="status">Đang tải cài đặt…</p>}
      {!settings && error && <button type="button" className="soft-button" onClick={() => {
        setError(''); setAttempt((value) => value + 1);
      }}>Thử lại</button>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
    </section>
    <section className="panel planning-panel settings-preferences" aria-label="Tùy chọn cá nhân">
      <label><Moon size={17} aria-hidden="true" /><span>Giao diện tối</span>
        <input type="checkbox" checked={dark} onChange={(event) => onTheme(event.target.checked)} />
      </label>
      <label><Bell size={17} aria-hidden="true" /><span>Nhắc hạn</span>
        <input type="checkbox" checked={reminders} onChange={(event) => onReminders(event.target.checked)} />
      </label>
    </section>
  </div>;
}
