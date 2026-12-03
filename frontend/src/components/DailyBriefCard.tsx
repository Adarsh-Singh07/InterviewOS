import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE_URL } from '../config';

interface CalendarEvent {
  title?: string;
  summary?: string;
  start?: string;
  start_time?: string;
  company?: string;
}

interface DailyBriefCardProps {
  token: string | null;
  sessions: { id: number; company: string; created_at: string; summary?: string }[];
}

/**
 * Daily-brief card (F30 assist surface): today's sessions, upcoming
 * calendar events when the calendar endpoint exists, and suggested next
 * actions from the post-call endpoint when available. Every backend
 * piece is optional — missing pieces render as a quiet empty state,
 * never an error.
 */
export default function DailyBriefCard({ token, sessions }: DailyBriefCardProps) {
  const navigate = useNavigate();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [nextActions, setNextActions] = useState<string[]>([]);
  const [calendarNote, setCalendarNote] = useState('');

  const today = new Date().toDateString();
  const todaysSessions = sessions.filter((s) => new Date(s.created_at).toDateString() === today);
  const latestSession = [...sessions].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  )[0];

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    // Upcoming calendar events (F25) — optional.
    (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/api/v1/calendar/events`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data) ? data : (data.events ?? []);
        if (!cancelled && Array.isArray(list)) {
          setEvents(list.slice(0, 5));
          if (list.length === 0) setCalendarNote('No upcoming meetings on your calendar.');
        }
      } catch { /* calendar not wired up yet */ }
    })();
    // Suggested next actions from the post-call endpoint — optional.
    if (latestSession) {
      (async () => {
        for (const path of [`/api/v1/sessions/${latestSession.id}/actions`, `/api/v1/sessions/${latestSession.id}/post-call`, `/api/v1/sessions/${latestSession.id}/follow-up`]) {
          try {
            const res = await fetch(`${API_BASE_URL}${path}`, {
              headers: { Authorization: `Bearer ${token}` },
            });
            if (!res.ok) continue;
            const data = await res.json();
            const actions = data.next_actions ?? data.follow_ups ?? data.actions;
            if (!cancelled && Array.isArray(actions) && actions.length) {
              setNextActions(actions.map(String).slice(0, 5));
            }
            break;
          } catch { /* try the next path */ }
        }
      })();
    }
    return () => {
      cancelled = true;
    };
    // Only re-run when the latest session changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, latestSession?.id]);

  const hasAnything = todaysSessions.length > 0 || events.length > 0 || nextActions.length > 0;

  return (
    <div className="p-7 rounded-3xl bg-white/70 dark:bg-[#0B0F19]/50 backdrop-blur-md border border-slate-200/60 dark:border-white/5 shadow-[0_8px_30px_rgb(0,0,0,0.02)] space-y-5">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest font-mono">Today&apos;s brief</h4>
        <span className="text-[10px] font-mono bg-indigo-500/5 text-indigo-600 dark:text-indigo-400 px-2.5 py-1 rounded-md font-semibold border border-indigo-500/10">
          {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
        </span>
      </div>
      {!hasAnything ? (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">Nothing on the agenda yet.</p>
          <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
            No sessions today and no calendar meetings found. Start a session when your next call comes up — follow-ups
            and next actions will appear here afterwards.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {todaysSessions.length > 0 && (
            <div>
              <h5 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-2">Today&apos;s sessions</h5>
              <ul className="space-y-2">
                {todaysSessions.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="font-semibold text-slate-800 dark:text-white truncate">{s.company}</span>
                    <button onClick={() => navigate(`/session/${s.id}`)} className="shrink-0 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline">
                      Open
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {events.length > 0 && (
            <div>
              <h5 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-2">Upcoming meetings</h5>
              <ul className="space-y-2">
                {events.map((e, i) => (
                  <li key={i} className="text-sm text-slate-600 dark:text-slate-300 flex justify-between gap-3">
                    <span className="truncate">{e.title ?? e.summary ?? 'Meeting'}</span>
                    {(e.start ?? e.start_time) && (
                      <span className="shrink-0 font-mono text-[11px] text-slate-400">
                        {new Date(e.start ?? e.start_time ?? '').toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {events.length === 0 && calendarNote && (
            <p className="text-[11px] text-slate-400 dark:text-slate-500 italic">{calendarNote}</p>
          )}
          {nextActions.length > 0 && (
            <div>
              <h5 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-2">Suggested next actions</h5>
              <ul className="list-disc pl-5 space-y-1 text-sm text-slate-600 dark:text-slate-300">
                {nextActions.map((a, i) => <li key={i}>{a}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
