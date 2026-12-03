import { useMemo, useState } from 'react';

interface LiveNotesPanelProps {
  segments: { id: string; text: string }[];
}

/**
 * Live notes panel for Copilot: accumulates key points from the
 * transcript so far. A final segment becomes a key point when it looks
 * like a question, a decision, or an action ("we need to", "follow up",
 * "by Friday", …). Purely local — no backend call.
 */
const ACTION_HINTS = [
  'follow up',
  'follow-up',
  'action',
  'decid',
  'deadline',
  'by friday',
  'by monday',
  'next step',
  'send',
  'share',
  'schedule',
  'todo',
  'we need',
  'let\'s ',
];

function extractKeyPoints(segments: { id: string; text: string }[]): string[] {
  const seen = new Set<string>();
  const points: string[] = [];
  for (const seg of segments) {
    const text = seg.text.trim();
    if (text.length < 12 || text.length > 280) continue;
    const lower = text.toLowerCase();
    const isQuestion = text.endsWith('?');
    const isAction = ACTION_HINTS.some((h) => lower.includes(h));
    if (!isQuestion && !isAction) continue;
    const key = lower.slice(0, 80);
    if (seen.has(key)) continue;
    seen.add(key);
    points.push(text);
  }
  return points.slice(-12);
}

export default function LiveNotesPanel({ segments }: LiveNotesPanelProps) {
  const [copied, setCopied] = useState(false);
  const points = useMemo(() => extractKeyPoints(segments), [segments]);

  const handleCopy = async () => {
    if (!points.length) return;
    try {
      await navigator.clipboard.writeText(points.map((p) => `- ${p}`).join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard unavailable */ }
  };

  return (
    <div className="p-4 border-t border-slate-100 dark:border-white/5 bg-slate-50/50 dark:bg-black/10">
      <div className="flex items-center justify-between mb-2">
        <span className="text-[9px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest">
          Live notes
        </span>
        <button
          onClick={handleCopy}
          disabled={points.length === 0}
          aria-label="Copy live notes"
          className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-40 disabled:no-underline"
        >
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
      {points.length === 0 ? (
        <p className="text-[11px] text-slate-400 dark:text-slate-500 italic">
          Key points from the conversation will appear here as the session runs.
        </p>
      ) : (
        <ul className="space-y-1.5 max-h-36 overflow-y-auto">
          {points.map((p, i) => (
            <li key={i} className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300 flex gap-1.5">
              <span aria-hidden="true" className="text-indigo-500 shrink-0">•</span>
              <span>{p}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
