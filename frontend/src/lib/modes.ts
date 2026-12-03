import { API_BASE_URL } from '../config';

/**
 * Conversation modes. The backend serves them from GET /api/v1/modes
 * (contract: `{ modes: [...] }` or a bare array); when that endpoint is
 * missing we fall back to the built-in list below so the picker always
 * works. A mode changes the system prompt, grounding and notes recipe
 * for a session.
 */

export interface Mode {
  id: string;
  name: string;
  description?: string;
  system_prompt?: string;
  grounding_notes?: string;
  builtin?: boolean;
}

export const BUILTIN_MODES: Mode[] = [
  {
    id: 'technical-interview',
    name: 'Technical Interview',
    description: 'Answer as the candidate: concise, first-person, grounded in your resume and projects.',
    system_prompt: '',
    grounding_notes: 'Resume, projects, GitHub',
    builtin: true,
  },
  {
    id: 'meeting',
    name: 'Meeting',
    description: 'Capture decisions and action items; short, neutral answers for team discussions.',
    system_prompt: '',
    grounding_notes: 'Transcript, shared docs',
    builtin: true,
  },
  {
    id: 'lecture',
    name: 'Lecture',
    description: 'Study-note style: explain concepts clearly and keep a running summary.',
    system_prompt: '',
    grounding_notes: 'Transcript, slides',
    builtin: true,
  },
];

export const MODES_STORAGE_KEY = 'interviewos.modes';
export const SESSION_MODE_KEY_PREFIX = 'interviewos.sessionMode.';

function normaliseModes(data: unknown): Mode[] | null {
  const list = Array.isArray(data) ? data : (data as { modes?: unknown })?.modes;
  if (!Array.isArray(list) || list.length === 0) return null;
  const modes = (list as Record<string, unknown>[])
    .filter((m) => typeof m?.name === 'string' || typeof m?.id === 'string')
    .map((m, i) => ({
      id: String(m.id ?? m.name ?? `mode-${i}`),
      name: String(m.name ?? m.id ?? `Mode ${i + 1}`),
      description: typeof m.description === 'string' ? m.description : undefined,
      system_prompt: typeof m.system_prompt === 'string' ? m.system_prompt : undefined,
      grounding_notes: typeof m.grounding_notes === 'string' ? m.grounding_notes : undefined,
      builtin: m.builtin === true,
    }));
  return modes.length ? modes : null;
}

export async function fetchModes(token: string | null): Promise<{ modes: Mode[]; serverAvailable: boolean }> {
  if (token) {
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/modes`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const modes = normaliseModes(await res.json());
        if (modes) {
          try {
            localStorage.setItem(MODES_STORAGE_KEY, JSON.stringify(modes));
          } catch { /* ignore */ }
          return { modes, serverAvailable: true };
        }
      }
    } catch { /* fall through to local/built-in */ }
  }
  try {
    const cached = localStorage.getItem(MODES_STORAGE_KEY);
    if (cached) {
      const modes = normaliseModes(JSON.parse(cached));
      if (modes) return { modes, serverAvailable: false };
    }
  } catch { /* ignore */ }
  return { modes: BUILTIN_MODES, serverAvailable: false };
}

export async function createMode(
  token: string | null,
  input: { name: string; description: string; system_prompt: string; grounding_notes: string },
): Promise<{ mode: Mode; serverAvailable: boolean }> {
  if (token) {
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/modes/custom`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: input.name,
          description: input.description,
          system_prompt: input.system_prompt,
          grounding_notes: input.grounding_notes,
        }),
      });
      if (res.ok) {
        const mode = normaliseModes(await res.json())?.[0] ?? {
          id: `custom-${Date.now()}`,
          ...input,
        };
        return { mode, serverAvailable: true };
      }
    } catch { /* fall through to local-only */ }
  }
  // Server unavailable: keep the custom mode on this device only.
  const mode: Mode = { id: `custom-${Date.now()}`, ...input };
  try {
    const cached = normaliseModes(JSON.parse(localStorage.getItem(MODES_STORAGE_KEY) || 'null')) ?? BUILTIN_MODES;
    localStorage.setItem(MODES_STORAGE_KEY, JSON.stringify([...cached, mode]));
  } catch { /* ignore */ }
  return { mode, serverAvailable: false };
}

/** Persist the active mode for a session (local mirror of the server field). */
export function getSessionMode(sessionId: string | number | undefined): string {
  if (sessionId == null) return BUILTIN_MODES[0].id;
  try {
    return localStorage.getItem(`${SESSION_MODE_KEY_PREFIX}${sessionId}`) || BUILTIN_MODES[0].id;
  } catch {
    return BUILTIN_MODES[0].id;
  }
}

export function setSessionMode(sessionId: string | number | undefined, modeId: string): void {
  if (sessionId == null) return;
  try {
    localStorage.setItem(`${SESSION_MODE_KEY_PREFIX}${sessionId}`, modeId);
  } catch { /* ignore */ }
}

/** Best-effort server update of a session's mode; never throws. */
export async function saveSessionMode(token: string | null, sessionId: string | number, modeId: string): Promise<void> {
  setSessionMode(sessionId, modeId);
  if (!token) return;
  try {
    await fetch(`${API_BASE_URL}/api/v1/sessions/${sessionId}/mode`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: modeId }),
    });
  } catch { /* server may not accept it yet — local value stands */ }
}
