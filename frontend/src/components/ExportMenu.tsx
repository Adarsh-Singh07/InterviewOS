import { useState } from 'react';

export interface ExportableNotes {
  summary?: string;
  key_points?: string[];
  decisions?: string[];
  action_items?: string[];
  risks?: ({ risk: string; owner?: string } | string)[];
  owners?: Record<string, string>;
}

interface ExportMenuProps {
  notes: ExportableNotes;
  markdown: string;
  company: string;
  webhookUrl: string;
  onCopy: () => void;
  onDownload: () => void;
}

/**
 * Export menu for the notes modal (F24): Download .md, Copy notes,
 * Send to webhook. The webhook POSTs the notes JSON to the URL from
 * settings; a friendly error is shown when none is configured.
 */
export default function ExportMenu({ notes, markdown, company, webhookUrl, onCopy, onDownload }: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(false);

  const handleWebhook = async () => {
    if (!webhookUrl.trim()) {
      setStatus('No webhook URL configured. Add one in Settings first.');
      return;
    }
    setSending(true);
    setStatus('');
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company, notes, markdown, exported_at: new Date().toISOString() }),
      });
      if (!res.ok) throw new Error(`Webhook returned ${res.status}`);
      setStatus('Notes sent to webhook.');
    } catch (e) {
      setStatus(`Could not send to webhook: ${e instanceof Error ? e.message : 'unknown error'}. Check the URL in Settings.`);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label="Export notes"
        aria-haspopup="menu"
        aria-expanded={open}
        className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-white/5 hover:bg-slate-200 dark:hover:bg-white/10 transition-colors"
      >
        Export ▾
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-1.5 w-56 bg-white dark:bg-[#0A0D1A] border border-slate-200 dark:border-white/10 rounded-2xl shadow-xl overflow-hidden z-50 py-1.5">
          <button
            role="menuitem"
            onClick={() => { onDownload(); setOpen(false); }}
            className="w-full text-left px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors"
          >
            Download .md
          </button>
          <button
            role="menuitem"
            onClick={() => { onCopy(); setOpen(false); }}
            className="w-full text-left px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors"
          >
            Copy notes
          </button>
          <button
            role="menuitem"
            onClick={() => void handleWebhook()}
            disabled={sending}
            className="w-full text-left px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors disabled:opacity-50"
          >
            {sending ? 'Sending…' : 'Send to webhook'}
          </button>
          <p className="px-4 py-2 text-[10px] text-slate-400 dark:text-slate-500 border-t border-slate-100 dark:border-white/5">
            {webhookUrl.trim() ? `Webhook: ${webhookUrl}` : 'No webhook configured — set one in Settings.'}
          </p>
        </div>
      )}
      {status && <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400 max-w-[220px]">{status}</p>}
    </div>
  );
}
