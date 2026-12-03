import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import Logo from '../components/Logo';
import {
  DEFAULT_SETTINGS,
  getShortcuts,
  loadSettings,
  saveSettings,
  STT_LANGUAGES,
  type AppSettings,
} from '../lib/settings';
import i18n from '../i18n';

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
    fetch(`${import.meta.env.VITE_API_URL || 'http://localhost:8000'}/api/v1/stream/models`, {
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
    'p-7 rounded-3xl bg-white/70 dark:bg-[#0B0F19]/50 backdrop-blur-md border border-slate-200/60 dark:border-white/5 space-y-5';
  const labelClass = 'text-[10px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest block';
  const inputClass =
    'w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50 placeholder-slate-400';

  return (
    <div className={`${theme} flex h-screen overflow-hidden relative`}>
      <div className="noise-overlay" />
      <div className="flex-1 flex flex-col bg-[#FCFAF6] dark:bg-[#060814] text-slate-800 dark:text-slate-100 font-sans transition-colors duration-300 overflow-y-auto">
        <header className="flex items-center justify-between px-8 py-4 border-b border-slate-200/60 dark:border-white/5 bg-white/60 dark:bg-[#0A0D1A]/40 backdrop-blur-md sticky top-0 z-10">
          <div className="flex items-center space-x-4">
            <Link to="/dashboard" aria-label="Back to dashboard" className="w-8 h-8 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-950 flex items-center justify-center shadow-sm hover:scale-[1.02] transition-transform">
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
              <h2 className="text-4xl font-serif text-slate-900 dark:text-white tracking-tight">{t('settings.title')}</h2>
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
                  <h3 className="text-lg font-serif text-slate-900 dark:text-white">Answer defaults</h3>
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

                <section className={sectionClass} aria-label="Auto-answer">
                  <h3 className="text-lg font-serif text-slate-900 dark:text-white">{t('settings.autoAnswer')}</h3>
                  <label className="flex items-center justify-between gap-4 cursor-pointer select-none">
                    <span className="text-sm text-slate-600 dark:text-slate-300">{t('settings.autoAnswerHint')}</span>
                    <input
                      type="checkbox"
                      checked={settings.auto_answer}
                      onChange={(e) => update('auto_answer', e.target.checked)}
                      aria-label="Auto-answer on or off"
                      className="rounded text-indigo-500 focus:ring-indigo-500 w-4 h-4"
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
                  <h3 className="text-lg font-serif text-slate-900 dark:text-white">{t('settings.stealth')}</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t('settings.stealthHint')}</p>
                  <label className="flex items-center justify-between gap-4 cursor-pointer select-none">
                    <span className="text-sm text-slate-600 dark:text-slate-300">{t('settings.undetectable')}</span>
                    <input
                      type="checkbox"
                      checked={settings.stealth_undetectable}
                      onChange={(e) => update('stealth_undetectable', e.target.checked)}
                      aria-label="Undetectable window"
                      className="rounded text-indigo-500 focus:ring-indigo-500 w-4 h-4"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-4 cursor-pointer select-none">
                    <span className="text-sm text-slate-600 dark:text-slate-300">{t('settings.hideDock')}</span>
                    <input
                      type="checkbox"
                      checked={settings.stealth_hide_dock}
                      onChange={(e) => update('stealth_hide_dock', e.target.checked)}
                      aria-label="Hide from Dock or taskbar while hidden"
                      className="rounded text-indigo-500 focus:ring-indigo-500 w-4 h-4"
                    />
                  </label>
                </section>

                <section className={sectionClass} aria-label="Screen context and webhook">
                  <h3 className="text-lg font-serif text-slate-900 dark:text-white">Screen &amp; outputs</h3>
                  <label className="flex items-center justify-between gap-4 cursor-pointer select-none">
                    <span className="text-sm text-slate-600 dark:text-slate-300">{t('settings.screenContext')}</span>
                    <input
                      type="checkbox"
                      checked={settings.screen_context}
                      onChange={(e) => update('screen_context', e.target.checked)}
                      aria-label="Include screen captures in answer context"
                      className="rounded text-indigo-500 focus:ring-indigo-500 w-4 h-4"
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
                  <h3 className="text-lg font-serif text-slate-900 dark:text-white">{t('settings.shortcuts')}</h3>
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
