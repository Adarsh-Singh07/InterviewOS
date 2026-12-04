import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../config';
import Logo from '../components/Logo';
import BrandWatermark from '../components/BrandWatermark';

/**
 * Login / register page.
 *
 * Backend errors are shown in plain language, never as raw fetch or
 * JSON-parse errors: if the backend cannot be reached (wrong URL, or
 * the free Render instance still waking up — cold starts take ~1
 * minute), the page says so, names the backend URL, and offers a
 * retry. Response bodies are parsed defensively: an HTML error page
 * from a wrong host must never surface as a JSON-parse error.
 */
type BackendStatus = 'checking' | 'waking' | 'up' | 'down';

/** Read a response body as JSON when it is JSON, else null. */
async function readJsonBody(res: Response): Promise<Record<string, unknown> | null> {
  const text = await res.text();
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null; // HTML error page or other non-JSON body — not a crash.
  }
}

export default function Login() {
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [backendStatus, setBackendStatus] = useState<BackendStatus>('checking');
  const wakingTimer = useRef<number | undefined>(undefined);
  const { login } = useAuth();
  const navigate = useNavigate();

  const checkBackend = async () => {
    setBackendStatus('checking');
    window.clearTimeout(wakingTimer.current);
    // The free Render instance sleeps when idle and takes ~50s+ to wake:
    // after 8s without an answer, say it is waking up instead of
    // leaving the user staring at a spinner.
    wakingTimer.current = window.setTimeout(() => {
      setBackendStatus((s) => (s === 'checking' ? 'waking' : s));
    }, 8000);
    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 90000);
      const res = await fetch(`${API_BASE_URL}/`, { signal: controller.signal });
      window.clearTimeout(timeout);
      window.clearTimeout(wakingTimer.current);
      setBackendStatus(res.ok ? 'up' : 'down');
    } catch {
      window.clearTimeout(wakingTimer.current);
      setBackendStatus('down');
    }
  };

  useEffect(() => {
    void checkBackend();
    return () => window.clearTimeout(wakingTimer.current);
    // Run once on mount: the backend URL never changes during a login.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsSubmitting(true);

    const endpoint = isLogin ? '/api/v1/auth/login' : '/api/v1/auth/register';
    const body = isLogin
      ? new URLSearchParams({ username: email, password })
      : JSON.stringify({ email, password });

    const headers = isLogin
      ? { 'Content-Type': 'application/x-www-form-urlencoded' }
      : { 'Content-Type': 'application/json' };

    try {
      let res: Response;
      try {
        res = await fetch(`${API_BASE_URL}${endpoint}`, {
          method: 'POST',
          headers,
          body,
        });
      } catch {
        throw new Error(
          `Could not reach the backend at ${API_BASE_URL}. It may be waking up — please try again in a minute.`,
        );
      }

      const data = await readJsonBody(res);

      if (!res.ok) {
        const detail = typeof data?.detail === 'string' ? data.detail : '';
        if (res.status === 405 || (!data && res.status >= 500)) {
          throw new Error(
            `The server at ${API_BASE_URL} did not answer like the InterviewOS backend (HTTP ${res.status}). Check the backend URL in Settings and try again.`,
          );
        }
        throw new Error(detail || 'Authentication failed. Check your email and password and try again.');
      }

      if (isLogin) {
        // Fetch user me
        let userRes: Response;
        try {
          userRes = await fetch(`${API_BASE_URL}/api/v1/auth/me`, {
            headers: { 'Authorization': `Bearer ${String(data?.access_token ?? '')}` },
          });
        } catch {
          throw new Error(
            `Signed in, but could not reach the backend at ${API_BASE_URL} to load your profile. Try again in a minute.`,
          );
        }
        const userData = await readJsonBody(userRes);
        if (!userRes.ok || !userData) {
          throw new Error('Signed in, but the backend did not return your profile. Try again.');
        }
        // Shape the profile into the User the auth context expects;
        // never pass the raw body through.
        const user = {
          id: typeof userData.id === 'number' ? userData.id : 0,
          email: typeof userData.email === 'string' ? userData.email : email,
          role: typeof userData.role === 'string' ? userData.role : 'user',
        };

        login(String(data?.access_token ?? ''), user);

        if (user.role === 'admin') navigate('/admin');
        else navigate('/');
      } else {
        setIsLogin(true);
        setError('Registration successful. Pending admin approval. You can try logging in later.');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-slate-100 font-sans relative overflow-hidden flex items-center justify-center p-4">
      {/* Background Noise and Ambience */}
      {/* Brand Watermark */}
      <BrandWatermark />

      <div className="w-full max-w-md rounded-lg bg-white/5 border border-white/5 shadow-lg p-8 relative z-10 space-y-6">

        {/* Header/Logo */}
        <div className="flex flex-col items-center space-y-3">
          <Logo theme="dark" className="mb-2" />
          <h2 className="text-2xl font-display text-white text-center">
            {isLogin ? 'Welcome back' : 'Create Account'}
          </h2>
        </div>

        {/* Backend reachability: plain-language status, never silent. */}
        <div
          role="status"
          className={`rounded-xl border p-3 text-xs text-center font-medium ${
            backendStatus === 'up'
              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
              : backendStatus === 'down'
                ? 'bg-red-500/10 border-red-500/20 text-red-400'
                : 'bg-white/5 border-white/10 text-slate-400'
          }`}
        >
          {backendStatus === 'checking' && 'Checking the backend…'}
          {backendStatus === 'waking' && 'Backend is waking up — free hosting can take about a minute…'}
          {backendStatus === 'up' && 'Backend reachable.'}
          {backendStatus === 'down' && (
            <span>
              Could not reach the backend at {API_BASE_URL}.{' '}
              <button type="button" onClick={() => void checkBackend()} className="font-bold underline underline-offset-2">
                Retry
              </button>
            </span>
          )}
        </div>

        {error && (
          <div className="rounded-xl bg-red-500/10 border border-red-500/20 p-3.5 text-xs text-red-400 text-center font-medium">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-widest block">Email Address</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@domain.com"
              className="w-full rounded-xl bg-[#0B0F19]/40 border border-white/10 p-3 text-sm text-white focus:border-slate-950 focus:outline-none focus:ring-2 focus:ring-slate-500/50 transition-all placeholder-slate-500"
              required
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-widest block">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-xl bg-[#0B0F19]/40 border border-white/10 p-3 text-sm text-white focus:border-slate-950 focus:outline-none focus:ring-2 focus:ring-slate-500/50 transition-all placeholder-slate-500"
              required
            />
          </div>
          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-xl bg-white text-slate-950 p-3 font-semibold text-sm hover:opacity-90 shadow-md transition-all hover:scale-[1.01] active:scale-[0.99] mt-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSubmitting ? 'Signing in…' : isLogin ? 'Sign In' : 'Register Account'}
          </button>
        </form>

        <p className="text-center text-xs text-slate-400 pt-2 border-t border-white/5">
          {isLogin ? "Don't have an account? " : "Already have an account? "}
          <button
            onClick={() => setIsLogin(!isLogin)}
            className="font-bold text-slate-500 hover:text-slate-400 transition-colors"
          >
            {isLogin ? 'Register' : 'Sign In'}
          </button>
        </p>
      </div>
    </div>
  );
}
