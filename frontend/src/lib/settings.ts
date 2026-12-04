import { API_BASE_URL } from '../config';

/**
 * User settings, synced with GET/PUT /api/v1/settings when the backend
 * provides it. When the endpoint is missing (404 / network error) the
 * values fall back to localStorage and the caller is told via
 * `serverAvailable: false` so the UI can say so.
 */

export type AnswerLength = 'shorter' | 'balanced' | 'longer';
export type AnswerTone = 'simple' | 'formal' | 'casual';
export type AnswerFormat = 'script' | 'bullets' | 'script-bullets';

export interface AppSettings {
  default_model: string;
  stt_language: string;
  auto_answer: boolean;
  auto_answer_cooldown_seconds: number;
  stealth_undetectable: boolean;
  stealth_hide_dock: boolean;
  screen_context: boolean;
  webhook_url: string;
  ui_language: string;
  /** How answers are framed (Parakeet-style controls, changeable mid-call). */
  answer_length: AnswerLength;
  answer_tone: AnswerTone;
  answer_format: AnswerFormat;
  /** Shape behavioural answers as Situation / Task / Action / Result. */
  answer_star: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  default_model: '',
  stt_language: 'en',
  auto_answer: false,
  auto_answer_cooldown_seconds: 8,
  stealth_undetectable: false,
  stealth_hide_dock: false,
  screen_context: true,
  webhook_url: '',
  ui_language: 'en',
  answer_length: 'balanced',
  answer_tone: 'simple',
  answer_format: 'script-bullets',
  answer_star: false,
};

/**
 * Answer-style controls, rendered as extra instructions for the answer
 * model (sent as `custom_instructions` on /api/v1/stream/generate).
 * Word targets follow the observed reference behaviour: shorter ~50
 * words, balanced ~90, longer ~200. Answers stay short and human,
 * framed to the question, grounded in the user's own facts.
 */
export function buildAnswerInstructions(settings: Pick<AppSettings, 'answer_length' | 'answer_tone' | 'answer_format' | 'answer_star'>): string {
  const length =
    settings.answer_length === 'shorter'
      ? 'Keep the answer short, about 50 words.'
      : settings.answer_length === 'longer'
        ? 'Give a fuller answer, about 200 words, still tight and spoken, not an essay.'
        : 'Keep the answer balanced, about 90 words.';
  const tone =
    settings.answer_tone === 'formal'
      ? 'Tone: formal and polished.'
      : settings.answer_tone === 'casual'
        ? 'Tone: casual and relaxed, like talking to a friend.'
        : 'Tone: simple, plain words, like a person talking, not a textbook.';
  const format =
    settings.answer_format === 'bullets'
      ? 'Format: a short spoken lead line, then plain numbered points.'
      : settings.answer_format === 'script'
        ? 'Format: one flowing spoken script, no list.'
        : 'Format: a short spoken script first, then a few plain numbered supporting points.';
  const star = settings.answer_star
    ? ' For behavioural questions, shape the answer as Situation, Task, Action, Result.'
    : '';
  return `Answer style: ${length} ${tone} ${format}${star} Answer like a human in the interview, in the first person, using only facts from the provided context. If the facts do not cover the question, say what you do know and do not invent experience.`;
}

export const SETTINGS_STORAGE_KEY = 'interviewos.settings';
export const UI_LANGUAGE_KEY = 'interviewos.uiLanguage';
export const STT_LANGUAGE_KEY = 'interviewos.sttLanguage';

const SHORTCUTS: { action: string; keys: string }[] = [
  { action: 'Toggle overlay', keys: 'Ctrl + Alt + I' },
  { action: 'Focus ask box', keys: 'Ctrl + Alt + A' },
  { action: 'Answer now', keys: 'Ctrl + Enter' },
  { action: 'Stop listening', keys: 'Ctrl + Alt + S' },
];

export function getShortcuts(): { action: string; keys: string }[] {
  return SHORTCUTS;
}

/** Normalise whatever shape the settings endpoint returns. */
function normalise(raw: Record<string, unknown>): AppSettings {
  const stealth = (raw.stealth ?? {}) as Record<string, unknown>;
  return {
    default_model: typeof raw.default_model === 'string' ? raw.default_model : DEFAULT_SETTINGS.default_model,
    stt_language: typeof raw.stt_language === 'string' ? raw.stt_language : DEFAULT_SETTINGS.stt_language,
    auto_answer: typeof raw.auto_answer === 'boolean' ? raw.auto_answer : DEFAULT_SETTINGS.auto_answer,
    auto_answer_cooldown_seconds:
      typeof raw.auto_answer_cooldown_seconds === 'number'
        ? raw.auto_answer_cooldown_seconds
        : DEFAULT_SETTINGS.auto_answer_cooldown_seconds,
    stealth_undetectable:
      typeof stealth.undetectable === 'boolean'
        ? stealth.undetectable
        : typeof raw.stealth_undetectable === 'boolean'
          ? raw.stealth_undetectable
          : DEFAULT_SETTINGS.stealth_undetectable,
    stealth_hide_dock:
      typeof stealth.hide_dock === 'boolean'
        ? stealth.hide_dock
        : typeof raw.stealth_hide_dock === 'boolean'
          ? raw.stealth_hide_dock
          : DEFAULT_SETTINGS.stealth_hide_dock,
    screen_context: typeof raw.screen_context === 'boolean' ? raw.screen_context : DEFAULT_SETTINGS.screen_context,
    webhook_url: typeof raw.webhook_url === 'string' ? raw.webhook_url : DEFAULT_SETTINGS.webhook_url,
    ui_language: typeof raw.ui_language === 'string' ? raw.ui_language : DEFAULT_SETTINGS.ui_language,
    answer_length:
      raw.answer_length === 'shorter' || raw.answer_length === 'longer' ? raw.answer_length : 'balanced',
    answer_tone:
      raw.answer_tone === 'formal' || raw.answer_tone === 'casual' ? raw.answer_tone : 'simple',
    answer_format:
      raw.answer_format === 'script' || raw.answer_format === 'bullets' ? raw.answer_format : 'script-bullets',
    answer_star: typeof raw.answer_star === 'boolean' ? raw.answer_star : DEFAULT_SETTINGS.answer_star,
  };
}

export function loadLocalSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...normalise(JSON.parse(raw) as Record<string, unknown>) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveLocalSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    localStorage.setItem(STT_LANGUAGE_KEY, settings.stt_language);
    localStorage.setItem(UI_LANGUAGE_KEY, settings.ui_language);
  } catch {
    /* storage unavailable — settings simply won't persist */
  }
}

export async function loadSettings(token: string | null): Promise<{ settings: AppSettings; serverAvailable: boolean }> {
  const local = loadLocalSettings();
  if (!token) return { settings: local, serverAvailable: false };
  try {
    const res = await fetch(`${API_BASE_URL}/api/v1/settings`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return { settings: local, serverAvailable: false };
    const data = (await res.json()) as Record<string, unknown>;
    const merged = { ...local, ...normalise(data) };
    saveLocalSettings(merged);
    return { settings: merged, serverAvailable: true };
  } catch {
    return { settings: local, serverAvailable: false };
  }
}

export async function saveSettings(
  token: string | null,
  settings: AppSettings,
): Promise<{ serverAvailable: boolean }> {
  saveLocalSettings(settings);
  if (!token) return { serverAvailable: false };
  try {
    const res = await fetch(`${API_BASE_URL}/api/v1/settings`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...settings,
        stealth: { undetectable: settings.stealth_undetectable, hide_dock: settings.stealth_hide_dock },
      }),
    });
    return { serverAvailable: res.ok };
  } catch {
    return { serverAvailable: false };
  }
}

/** STT languages offered in the Copilot language picker. */
export const STT_LANGUAGES: { code: string; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi (हिन्दी)' },
  { code: 'es', label: 'Spanish (Español)' },
  { code: 'fr', label: 'French (Français)' },
  { code: 'de', label: 'German (Deutsch)' },
];

export function sttLanguageLabel(code: string): string {
  return STT_LANGUAGES.find((l) => l.code === code)?.label ?? code;
}
