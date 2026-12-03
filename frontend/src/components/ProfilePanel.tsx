import { useEffect, useState } from 'react';
import { API_BASE_URL } from '../config';

interface RepoStatus {
  name: string;
  status?: string;
  url?: string;
  indexed?: boolean;
  files_indexed?: number;
  chunks?: number;
}

export interface ProfileData {
  name?: string;
  skills?: string[];
  experience?: string[];
  projects?: string[];
  education?: string[];
  summary?: string;
  repos?: RepoStatus[];
}

/**
 * Profile panel (F11 UI): extracted facts + indexed GitHub repos with
 * per-repo status, from GET /api/v1/profile. Accepts the flat shape
 * and the nested `{ facts, repos }` shape. Friendly empty state when
 * nothing is indexed yet.
 */
export default function ProfilePanel({ token }: { token: string | null }) {
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/api/v1/profile`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          if (res.status === 404) {
            setError('Profile endpoint not available yet.');
          } else {
            setError(`Profile request failed (${res.status}).`);
          }
          return;
        }
        const data = (await res.json()) as Record<string, unknown>;
        const facts = (data.facts ?? data) as Record<string, unknown>;
        const asList = (v: unknown): string[] | undefined => {
          if (Array.isArray(v)) return v.map(String);
          if (typeof v === 'string' && v.trim()) return [v];
          return undefined;
        };
        const reposRaw = (data.repos ?? facts.repos) as unknown;
        const repos: RepoStatus[] | undefined = Array.isArray(reposRaw)
          ? (reposRaw as Record<string, unknown>[]).map((r) => ({
              name: String(r.name ?? r.repo ?? 'unknown repo'),
              status: typeof r.status === 'string' ? r.status : r.indexed === true ? 'indexed' : undefined,
              url: typeof r.url === 'string' ? r.url : undefined,
              indexed: r.indexed === true,
              files_indexed: typeof r.files_indexed === 'number' ? r.files_indexed : undefined,
              chunks: typeof r.chunks === 'number' ? r.chunks : undefined,
            }))
          : undefined;
        if (!cancelled) {
          setProfile({
            name: typeof facts.name === 'string' ? facts.name : undefined,
            summary: typeof facts.summary === 'string' ? facts.summary : undefined,
            skills: asList(facts.skills),
            experience: asList(facts.experience),
            projects: asList(facts.projects),
            education: asList(facts.education),
            repos,
          });
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load profile.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const hasFacts = profile && (profile.skills?.length || profile.experience?.length || profile.projects?.length || profile.education?.length || profile.summary);

  return (
    <div className="p-7 rounded-3xl bg-white/70 dark:bg-[#0B0F19]/50 backdrop-blur-md border border-slate-200/60 dark:border-white/5 shadow-[0_8px_30px_rgb(0,0,0,0.02)] space-y-5">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest font-mono">Your profile</h4>
        <span className="text-[10px] font-mono bg-indigo-500/5 text-indigo-600 dark:text-indigo-400 px-2.5 py-1 rounded-md font-semibold border border-indigo-500/10">
          From resume + GitHub
        </span>
      </div>
      {loading ? (
        <p className="text-sm text-slate-400 italic">Loading profile…</p>
      ) : error ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">{error}</p>
      ) : !hasFacts && !profile?.repos?.length ? (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">Nothing indexed yet.</p>
          <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
            Upload a resume and index your GitHub repos from the Copilot page, and your extracted skills, experience
            and projects will show up here for answers to ground themselves in.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {profile?.summary && (
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{profile.summary}</p>
          )}
          {profile?.skills?.length ? (
            <div>
              <h5 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-2">Skills</h5>
              <div className="flex flex-wrap gap-1.5">
                {profile.skills.map((s, i) => (
                  <span key={i} className="text-[11px] font-mono bg-indigo-500/5 text-indigo-600 dark:text-indigo-400 px-2.5 py-1 rounded-md border border-indigo-500/10">{s}</span>
                ))}
              </div>
            </div>
          ) : null}
          {profile?.experience?.length ? (
            <div>
              <h5 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-2">Experience</h5>
              <ul className="list-disc pl-5 space-y-1 text-sm text-slate-600 dark:text-slate-300">
                {profile.experience.map((e, i) => <li key={i}>{e}</li>)}
              </ul>
            </div>
          ) : null}
          {profile?.projects?.length ? (
            <div>
              <h5 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-2">Projects</h5>
              <ul className="list-disc pl-5 space-y-1 text-sm text-slate-600 dark:text-slate-300">
                {profile.projects.map((p, i) => <li key={i}>{p}</li>)}
              </ul>
            </div>
          ) : null}
          {profile?.education?.length ? (
            <div>
              <h5 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-2">Education</h5>
              <ul className="list-disc pl-5 space-y-1 text-sm text-slate-600 dark:text-slate-300">
                {profile.education.map((e, i) => <li key={i}>{e}</li>)}
              </ul>
            </div>
          ) : null}
          <div>
            <h5 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-2">Indexed GitHub repos</h5>
            {profile?.repos?.length ? (
              <ul className="space-y-2">
                {profile.repos.map((r, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 text-sm">
                    {r.url ? (
                      <a href={r.url} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-indigo-600 dark:text-indigo-400 hover:underline truncate">{r.name}</a>
                    ) : (
                      <span className="font-mono text-[12px] text-slate-700 dark:text-slate-300 truncate">{r.name}</span>
                    )}
                    <span className="shrink-0 text-[10px] font-mono px-2 py-0.5 rounded border border-slate-200 dark:border-white/10 text-slate-500 dark:text-slate-400">
                      {r.status ?? (r.indexed ? 'indexed' : 'not indexed')}
                      {r.files_indexed != null ? ` · ${r.files_indexed} files` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400">No repos indexed yet — add a GitHub username in Copilot.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
