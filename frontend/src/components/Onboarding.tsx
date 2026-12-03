import { useState } from 'react';
import { useTranslation } from 'react-i18next';

export const ONBOARDING_KEY = 'interviewos.onboarded';

const SHORTCUT_TOUR: { keys: string; action: string }[] = [
  { keys: 'Ctrl + Alt + I', action: 'Show / hide the overlay (desktop app)' },
  { keys: 'Ctrl + Alt + A', action: 'Jump to the ask box (desktop app)' },
  { keys: 'Ctrl + Enter', action: 'Get an answer now, from anywhere in Copilot' },
  { keys: 'Enter', action: 'Send what you typed as a question' },
];

interface OnboardingProps {
  onDone: () => void;
}

/**
 * First-run welcome flow (F18): shown once (flag in localStorage).
 * Welcome → what the app does → microphone permission test → shortcut
 * tour → try a demo overlay. Skippable at every step.
 */
export default function Onboarding({ onDone }: OnboardingProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState(0);
  const [micState, setMicState] = useState<'idle' | 'ok' | 'fail' | 'testing'>('idle');
  const [dontShow, setDontShow] = useState(true);

  const finish = () => {
    try {
      if (dontShow) localStorage.setItem(ONBOARDING_KEY, '1');
    } catch { /* ignore */ }
    onDone();
  };

  const testMic = async () => {
    setMicState('testing');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      setMicState('ok');
    } catch {
      setMicState('fail');
    }
  };

  const steps = [
    // 0 — welcome / what it does
    <div key="welcome" className="space-y-4">
      <h3 className="text-2xl font-serif text-slate-900 dark:text-white">{t('onboarding.welcome')}</h3>
      <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">{t('onboarding.welcomeSub')}</p>
      <div className="p-4 rounded-2xl bg-indigo-500/5 border border-indigo-500/10 space-y-2">
        <p className="text-xs font-bold text-slate-700 dark:text-slate-300">{t('onboarding.whatItDoes')}</p>
        <ul className="list-disc pl-5 space-y-1 text-sm text-slate-600 dark:text-slate-300">
          <li>Listens to your interview or meeting and writes down what is said.</li>
          <li>Suggests answers grounded in your resume, projects and documents.</li>
          <li>Keeps notes, company research and past sessions in one place.</li>
        </ul>
      </div>
    </div>,
    // 1 — microphone
    <div key="mic" className="space-y-4">
      <h3 className="text-2xl font-serif text-slate-900 dark:text-white">{t('onboarding.micTitle')}</h3>
      <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">{t('onboarding.micSub')}</p>
      <button
        onClick={testMic}
        disabled={micState === 'testing'}
        aria-label="Test microphone"
        className="px-5 py-2.5 rounded-xl text-xs font-bold bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 transition-all"
      >
        {micState === 'testing' ? 'Listening…' : t('onboarding.micTest')}
      </button>
      {micState === 'ok' && <p className="text-sm text-emerald-600 dark:text-emerald-400 font-medium">{t('onboarding.micOk')}</p>}
      {micState === 'fail' && <p className="text-sm text-red-500 dark:text-red-400">{t('onboarding.micFail')}</p>}
    </div>,
    // 2 — shortcuts
    <div key="shortcuts" className="space-y-4">
      <h3 className="text-2xl font-serif text-slate-900 dark:text-white">{t('onboarding.shortcutsTitle')}</h3>
      <ul className="space-y-2.5">
        {SHORTCUT_TOUR.map((s) => (
          <li key={s.keys} className="flex items-center justify-between gap-3 text-sm">
            <span className="text-slate-600 dark:text-slate-300">{s.action}</span>
            <kbd className="shrink-0 px-2 py-1 rounded-lg bg-slate-100 dark:bg-white/10 border border-slate-200 dark:border-white/10 font-mono text-[11px] text-slate-700 dark:text-slate-200">{s.keys}</kbd>
          </li>
        ))}
      </ul>
      <p className="text-xs text-slate-400 dark:text-slate-500">Shortcuts marked desktop app only work in the desktop window.</p>
    </div>,
    // 3 — demo overlay
    <div key="demo" className="space-y-4">
      <h3 className="text-2xl font-serif text-slate-900 dark:text-white">{t('onboarding.demoTitle')}</h3>
      <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">{t('onboarding.demoSub')}</p>
      <a
        href="/overlay"
        target="_blank"
        rel="noreferrer"
        className="inline-block px-5 py-2.5 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-500 transition-all"
      >
        {t('onboarding.openDemo')}
      </a>
    </div>,
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 dark:bg-black/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Welcome to InterviewOS">
      <div className="w-full max-w-lg bg-white dark:bg-[#0A0D1A] border border-slate-200 dark:border-white/10 rounded-3xl shadow-2xl p-7 space-y-6">
        <div className="flex items-center gap-2" aria-label={`Step ${step + 1} of ${steps.length}`}>
          {steps.map((_, i) => (
            <span key={i} className={`h-1.5 flex-1 rounded-full ${i <= step ? 'bg-indigo-500' : 'bg-slate-200 dark:bg-white/10'}`} />
          ))}
        </div>
        {steps[step]}
        <label className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 cursor-pointer select-none">
          <input type="checkbox" checked={dontShow} onChange={(e) => setDontShow(e.target.checked)} className="rounded text-indigo-500 focus:ring-indigo-500" />
          {t('onboarding.dontShow')}
        </label>
        <div className="flex items-center justify-between pt-1">
          <button onClick={finish} className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white transition-colors">
            {t('onboarding.skip')}
          </button>
          <div className="flex items-center gap-2">
            {step > 0 && (
              <button onClick={() => setStep((s) => s - 1)} className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors">
                {t('common.back')}
              </button>
            )}
            {step < steps.length - 1 ? (
              <button onClick={() => setStep((s) => s + 1)} className="px-5 py-2.5 rounded-xl text-xs font-bold bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 transition-all">
                {t('onboarding.next')}
              </button>
            ) : (
              <button onClick={finish} className="px-5 py-2.5 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-500 transition-all">
                {t('onboarding.finish')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
