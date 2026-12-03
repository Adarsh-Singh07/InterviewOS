import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../config';
import MeetingBanner from '../components/MeetingBanner';

/**
 * Compact overlay layout (F20). The desktop window loads this route
 * (or Copilot with `?overlay=1`); it shows only a small transcript
 * strip, the latest answer and minimal controls. Without a session id
 * it lists recent sessions to pick from.
 */
interface SessionSummary {
  id: number;
  company: string;
  created_at: string;
}

export default function Overlay() {
  const { token } = useAuth();
  const { sessionId } = useParams<{ sessionId?: string }>();
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(!sessionId);

  useEffect(() => {
    if (sessionId || !token) return;
    fetch(`${API_BASE_URL}/api/v1/sessions`, { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) setSessions(data);
      })
      .catch(() => { /* empty state below */ })
      .finally(() => setLoading(false));
  }, [sessionId, token]);

  // With a session, hand off to Copilot in overlay mode.
  useEffect(() => {
    if (sessionId) navigate(`/session/${sessionId}?overlay=1`, { replace: true });
  }, [sessionId, navigate]);

  if (sessionId) return null;

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-white font-sans p-4">
      <MeetingBanner
        title="Overlay — pick a session"
        isRecording={false}
        onStartStop={() => navigate('/dashboard')}
      />
      <div className="max-w-md mx-auto mt-6 space-y-4">
        <h1 className="text-xl font-display">Compact overlay</h1>
        <p className="text-sm text-slate-400 leading-relaxed">
          The overlay shows just the live transcript and the latest answer, with Listen and Answer controls.
          Pick a session to open it in overlay mode.
        </p>
        {loading ? (
          <p className="text-sm text-slate-400 italic">Loading sessions…</p>
        ) : sessions.length === 0 ? (
          <div className="space-y-3">
            <p className="text-sm text-slate-400">No sessions yet.</p>
            <Link to="/dashboard" className="inline-block px-4 py-2.5 rounded-xl text-xs font-bold bg-white text-slate-950">
              Go to Dashboard
            </Link>
          </div>
        ) : (
          <ul className="space-y-2">
            {sessions.map((s) => (
              <li key={s.id}>
                <button
                  onClick={() => navigate(`/session/${s.id}?overlay=1`)}
                  className="w-full text-left px-4 py-3 rounded-2xl bg-white/5 border border-white/10 hover:bg-white/10 transition-colors"
                >
                  <span className="block text-sm font-semibold">{s.company}</span>
                  <span className="block text-[11px] font-mono text-slate-400">{new Date(s.created_at).toLocaleString()}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
