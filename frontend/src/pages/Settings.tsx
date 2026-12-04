import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL, IS_DESKTOP } from '../config';
import Logo from '../components/Logo';
import {
  DEFAULT_SETTINGS,
  getShortcuts,
  loadSettings,
  saveSettings,
  STT_LANGUAGES,
  type AnswerFormat,
  type AnswerLength,
  type AnswerTone,
  type AppSettings,
} from '../lib/settings';
import i18n from '../i18n';

/** Minimal desktop bridge shape for the backend-URL setting. */
interface DesktopSettingsBridge {
  settings?: {
    get: () => Promise<{ apiUrl?: string | null }>;
    set: (patch: { apiUrl: string }) => Promise<unknown>;
  };
}

function getDesktopBridge(): DesktopSettingsBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { interviewos?: DesktopSettingsBridge }).interviewos;
}

/**
 * Settings page (F17). Sections: default model, STT language,
 * auto-answer + cooldown, stealth defaults (desktop only), shortcuts
 * list, notes webhook, app language. Loads/saves via GET/PUT
 * /api/v1/settings; when the endpoint 404s it falls back to
 * localStorage and shows a note that server settings are unavailable.
 */
export default function Settings() {
  const { token, logout } = useAuth();
  const { t } = useTranslation();
  const [theme] = useState<'dark' | 'light'>((localStorage.getItem('theme') as 'dark' | 'light') || 'dark');
  const [settings, setSettings] = useState<AppSettings>({ ...DEFAULT_SETTINGS });
  const [models, setModels] = useState<{ id: string; name: string }[]>([]);
  const [serverAvailable, setServerAvailable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [savedNote, setSavedNote] = useState('');
  const [saving, setSaving] = useState(false);
  // Desktop-only backend URL (Electron shell). Read from the desktop
  // settings store; saved there too — no rebuild needed.
  const [backendUrl, setBackendUrl] = useState(API_BASE_URL);
  const [backendNote, setBackendNote] = useState('');

  useEffect(() => {
    if (!IS_DESKTOP) return;
    void getDesktopBridge()
      ?.settings?.get()
      .then((s) => {
        if (s?.apiUrl) setBackendUrl(s.apiUrl);
      })
      .catch(() => { /* keep the current backend URL */ });
  }, []);

  const handleBackendSave = async () => {
    const url = backendUrl.trim().replace(/\/$/, '');
    if (!url) return;
    try {
      await getDesktopBridge()?.settings?.set({ apiUrl: url });
      setBackendNote('Saved. Restart the desktop app to use the new backend.');
    } catch {
      setBackendNote('Could not save the backend URL.');
    }
  };

  useEffect(() => {
    localStorage.setItem('theme', theme);
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { settings: loaded, serverAvailable: ok } = await loadSettings(token);
      if (!cancelled) {
        setSettings(loaded);
        setServerAvailable(ok);
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!token) return;
    fetch(`${API_BASE_URL}/api/v1/stream/models`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data.models)) setModels(data.models);
      })
      .catch(() => { /* model list is optional here */ });
  }, [token]);

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
    setSavedNote('');
  };

  const handleSave = async () => {
    setSaving(true);
    const { serverAvailable: ok } = await saveSettings(token, settings);
    setServerAvailable(ok);
    setSavedNote(ok ? t('settings.saved') : `${t('settings.saved')} ${t('settings.serverUnavailable')}`);
    setSaving(false);
  };

  const handleLanguage = (code: string) => {
    update('ui_language', code);
    void i18n.changeLanguage(code);
    try {
      localStorage.setItem('interviewos.uiLanguage', code);
    } catch { /* ignore */ }
  };

  const sectionClass =
    'p-7 rounded-lg bg-white dark:bg-white/[0.03] border border-slate-200/60 dark:border-white/5 space-y-5';
  const labelClass = 'text-[10px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest block';
  const inputClass =
    'w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-500/50 placeholder-slate-400';

  return (
    <div className={`${theme} flex h-screen overflow-hidden relative`}>
      <div className="flex-1 flex flex-col bg-white dark:bg-[#0A0A0A] text-slate-800 dark:text-slate-100 font-sans transition-colors duration-300 overflow-y-auto">
        <header className="flex items-center justify-between px-8 py-4 border-b border-slate-200/60 dark:border-white/5 bg-white dark:bg-[#0A0A0A] sticky top-0 z-10">
          <div className="flex items-center space-x-4">
            <Link to="/dashboard" aria-label="Back to dashboard" className="w-8 h-8 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-950 flex items-center justify-center hover:scale-[1.02] transition-transform">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
            </Link>
            <Logo theme={theme} />
          </div>
          <div className="flex items-center space-x-6">
            <Link to="/dashboard" className="text-xs font-semibold text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors">{t('nav.dashboard')}</Link>
            <button onClick={logout} className="text-xs font-semibold text-slate-400 hover:text-red-500 transition-colors">{t('nav.logout')}</button>
          </div>
        </header>

        <main className="flex-1 p-8 lg:p-12">
          <div className="max-w-3xl space-y-8">
            <div>
              <h2 className="text-4xl font-display text-slate-900 dark:text-white tracking-tight">{t('settings.title')}</h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-2">{t('settings.subtitle')}</p>
              {!serverAvailable && !loading && (
                <p role="status" className="mt-3 text-xs font-medium text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
                  {t('settings.serverUnavailable')}
                </p>
              )}
            </div>

            {loading ? (
              <p className="text-sm text-slate-400 italic">Loading settings…</p>
            ) : (
              <>
                <section className={sectionClass} aria-label="Answer defaults">
                  <h3 className="text-lg font-display text-slate-900 dark:text-white">Answer defaults</h3>
                  <div className="space-y-1.5">
                    <label htmlFor="default-model" className={labelClass}>{t('settings.defaultModel')}</label>
                    <select
                      id="default-model"
                      value={settings.default_model}
                      onChange={(e) => update('default_model', e.target.value)}
                      className={inputClass}
                    >
                      <option value="">First available model</option>
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>{m.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="stt-language" className={labelClass}>{t('settings.sttLanguage')}</label>
                    <select
                      id="stt-language"
                      value={settings.stt_language}
                      onChange={(e) => update('stt_language', e.target.value)}
                      className={inputClass}
                    >
                      {STT_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>{l.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="ui-language" className={labelClass}>{t('settings.language')}</label>
                    <select
                      id="ui-language"
                      value={settings.ui_language}
                      onChange={(e) => handleLanguage(e.target.value)}
                      className={inputClass}
                    >
                      <option value="en">English</option>
                      <option value="hi">हिन्दी (Hindi)</option>
                    </select>
                  </div>
                </section>

                <section className={sectionClass} aria-label="Answer style">
                  <h3 className="text-lg font-display text-slate-900 dark:text-white">Answer style</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    How answers are framed: short and human, in your own words, grounded in your resume and the job description. These also appear in the Copilot header, where you can change them mid-call.
                  </p>
                  <div className="space-y-1.5">
                    <label htmlFor="answer-length" className={labelClass}>Answer length</label>
                    <select
                      id="answer-length"
                      value={settings.answer_length}
                      onChange={(e) => update('answer_length', e.target.value as AnswerLength)}
                      className={inputClass}
                    >
                      <option value="shorter">Shorter — about 50 words</option>
                      <option value="balanced">Balanced — about 90 words</option>
                      <option value="longer">Longer — about 200 words</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="answer-tone" className={labelClass}>Answer tone</label>
                    <select
                      id="answer-tone"
                      value={settings.answer_tone}
                      onChange={(e) => update('answer_tone', e.target.value as AnswerTone)}
                      className={inputClass}
                    >
                      <option value="simple">Simple — plain words, like a person talking</option>
                      <option value="formal">Formal — confident and polished</option>
                      <option value="casual">Casual — relaxed, like talking to a friend</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="answer-format" className={labelClass}>Answer format</label>
                    <select
                      id="answer-format"
                      value={settings.answer_format}
                      onChange={(e) => update('answer_format', e.target.value as AnswerFormat)}
                      className={inputClass}
                    >
                      <option value="script-bullets">Script + bullets</option>
                      <option value="script">Script only</option>
                      <option value="bullets">Bullets</option>
                    </select>
                  </div>
                  <label className="flex items-center justify-between gap-4 cursor-pointer select-none">
                    <span className="text-sm text-slate-600 dark:text-slate-300">STAR structure for behavioural questions</span>
                    <input
                      type="checkbox"
                      checked={settings.answer_star}
                      onChange={(e) => update('answer_star', e.target.checked)}
                      aria-label="Shape behavioural answers as Situation, Task, Action, Result"
                      className="rounded text-slate-700 focus:ring-slate-500 w-4 h-4"
                    />
                  </label>
                </section>

                <section className={sectionClass} aria-label="Auto-answer">
                  <h3 className="text-lg font-display text-slate-900 dark:text-white">{t('settings.autoAnswer')}</h3>
                  <label className="flex items-center justify-between gap-4 cursor-pointer select-none">
                    <span className="text-sm text-slate-600 dark:text-slate-300">{t('settings.autoAnswerHint')}</span>
                    <input
                      type="checkbox"
                      checked={settings.auto_answer}
                      onChange={(e) => update('auto_answer', e.target.checked)}
                      aria-label="Auto-answer on or off"
                      className="rounded text-slate-700 focus:ring-slate-500 w-4 h-4"
                    />
                  </label>
                  <div className="space-y-1.5">
                    <label htmlFor="cooldown" className={labelClass}>{t('settings.cooldown')}</label>
                    <input
                      id="cooldown"
                      type="number"
                      min={2}
                      max={60}
                      value={settings.auto_answer_cooldown_seconds}
                      onChange={(e) => update('auto_answer_cooldown_seconds', Math.max(2, Number(e.target.value) || 8))}
                      className={inputClass}
                    />
                  </div>
                </section>

                <section className={sectionClass} aria-label="Stealth">
                  <h3 className="text-lg font-display text-slate-900 dark:text-white">{t('settings.stealth')}</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t('settings.stealthHint')}</p>
                  <label className="flex items-center justify-between gap-4 cursor-pointer select-none">
                    <span className="text-sm text-slate-600 dark:text-slate-300">{t('settings.undetectable')}</span>
                    <input
                      type="checkbox"
                      checked={settings.stealth_undetectable}
                      onChange={(e) => update('stealth_undetectable', e.target.checked)}
                      aria-label="Undetectable window"
                      className="rounded text-slate-700 focus:ring-slate-500 w-4 h-4"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-4 cursor-pointer select-none">
                    <span className="text-sm text-slate-600 dark:text-slate-300">{t('settings.hideDock')}</span>
                    <input
                      type="checkbox"
                      checked={settings.stealth_hide_dock}
                      onChange={(e) => update('stealth_hide_dock', e.target.checked)}
                      aria-label="Hide from Dock or taskbar while hidden"
                      className="rounded text-slate-700 focus:ring-slate-500 w-4 h-4"
                    />
                  </label>
                </section>

                {IS_DESKTOP && (
                  <section className={sectionClass} aria-label="Backend (desktop app only)">
                    <h3 className="text-lg font-display text-slate-900 dark:text-white">Backend (desktop app only)</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      The desktop app talks to this backend. Change it here — no rebuild needed. Do not use the website address (interviewos.adarshsingh.in): it serves the web page, not the API.
                    </p>
                    <div className="space-y-1.5">
                      <label htmlFor="backend-url" className={labelClass}>Backend URL</label>
                      <input
                        id="backend-url"
                        type="url"
                        value={backendUrl}
                        onChange={(e) => { setBackendUrl(e.target.value); setBackendNote(''); }}
                        placeholder="https://interviewos-backend-uk7p.onrender.com"
                        className={inputClass}
                      />
                    </div>
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => void handleBackendSave()}
                        className="px-5 py-2.5 rounded-xl text-sm font-bold bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 transition-all"
                      >
                        Save backend URL
                      </button>
                      {backendNote && <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">{backendNote}</p>}
                    </div>
                  </section>
                )}

                <section className={sectionClass} aria-label="Screen context and webhook">
                  <h3 className="text-lg font-display text-slate-900 dark:text-white">Screen &amp; outputs</h3>
                  <label className="flex items-center justify-between gap-4 cursor-pointer select-none">
                    <span className="text-sm text-slate-600 dark:text-slate-300">{t('settings.screenContext')}</span>
                    <input
                      type="checkbox"
                      checked={settings.screen_context}
                      onChange={(e) => update('screen_context', e.target.checked)}
                      aria-label="Include screen captures in answer context"
                      className="rounded text-slate-700 focus:ring-slate-500 w-4 h-4"
                    />
                  </label>
                  <div className="space-y-1.5">
                    <label htmlFor="webhook-url" className={labelClass}>{t('settings.webhook')}</label>
                    <input
                      id="webhook-url"
                      type="url"
                      value={settings.webhook_url}
                      onChange={(e) => update('webhook_url', e.target.value)}
                      placeholder="https://example.com/hooks/notes"
                      className={inputClass}
                    />
                    <p className="text-[11px] text-slate-400 dark:text-slate-500">{t('settings.webhookHint')}</p>
                  </div>
                </section>

                <section className={sectionClass} aria-label="Shortcuts">
                  <h3 className="text-lg font-display text-slate-900 dark:text-white">{t('settings.shortcuts')}</h3>
                  <ul className="space-y-2.5">
                    {getShortcuts().map((s) => (
                      <li key={s.action} className="flex items-center justify-between gap-3 text-sm">
                        <span className="text-slate-600 dark:text-slate-300">{s.action}</span>
                        <kbd className="shrink-0 px-2 py-1 rounded-lg bg-slate-100 dark:bg-white/10 border border-slate-200 dark:border-white/10 font-mono text-[11px] text-slate-700 dark:text-slate-200">{s.keys}</kbd>
                      </li>
                    ))}
                  </ul>
                </section>

                <div className="flex items-center gap-4">
                  <button
                    onClick={() => void handleSave()}
                    disabled={saving}
                    className="px-6 py-3 rounded-xl text-sm font-bold bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 transition-all"
                  >
                    {saving ? t('common.saving') : t('common.save')}
                  </button>
                  {savedNote && <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">{savedNote}</p>}
                </div>
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
