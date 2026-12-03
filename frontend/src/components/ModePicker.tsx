import { useState } from 'react';
import type { Mode } from '../lib/modes';
import { createMode } from '../lib/modes';

interface ModePickerProps {
  modes: Mode[];
  value: string;
  onChange: (modeId: string) => void;
  token: string | null;
  onModesChange?: (modes: Mode[]) => void;
  compact?: boolean;
  label?: string;
}

/**
 * Mode picker with an inline custom-mode form (name, description,
 * system-prompt template, grounding notes). Creating a mode POSTs to
 * /api/v1/modes; when the server is unavailable the mode is kept
 * locally and the UI says so.
 */
export default function ModePicker({ modes, value, onChange, token, onModesChange, compact, label }: ModePickerProps) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [groundingNotes, setGroundingNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');

  const selected = modes.find((m) => m.id === value);

  const handleCreate = async () => {
    if (!name.trim()) {
      setNotice('Give the mode a name first.');
      return;
    }
    setSaving(true);
    setNotice('');
    try {
      const { mode, serverAvailable } = await createMode(token, {
        name: name.trim(),
        description: description.trim(),
        system_prompt: systemPrompt.trim(),
        grounding_notes: groundingNotes.trim(),
      });
      onModesChange?.([...modes, mode]);
      onChange(mode.id);
      setShowForm(false);
      setName('');
      setDescription('');
      setSystemPrompt('');
      setGroundingNotes('');
      setNotice(
        serverAvailable ? `Mode “${mode.name}” created.` : `Mode “${mode.name}” saved on this device only (server modes API unavailable).`,
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-2">
      <label className="text-[10px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest block">
        {label ?? 'Mode'}
      </label>
      <div className="flex items-center gap-2">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label="Conversation mode"
          className="flex-1 min-w-0 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        >
          {modes.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          aria-label="Create a custom mode"
          className="shrink-0 px-3 py-2.5 rounded-xl text-xs font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-500/5 border border-indigo-500/10 hover:bg-indigo-500/10 transition-colors"
        >
          + Custom
        </button>
      </div>
      {selected?.description && !compact && (
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{selected.description}</p>
      )}
      {selected?.grounding_notes && !compact && (
        <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500">Grounding: {selected.grounding_notes}</p>
      )}
      {showForm && (
        <div className="space-y-3 p-4 rounded-2xl bg-slate-50/70 dark:bg-black/20 border border-slate-200 dark:border-white/10">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">New custom mode</p>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Mode name — e.g. Sales Call"
            aria-label="Custom mode name"
            className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0B0F19]/40 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50 placeholder-slate-400"
          />
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Short description"
            aria-label="Custom mode description"
            className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0B0F19]/40 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50 placeholder-slate-400"
          />
          <textarea
            value={systemPrompt}
            onChange={(e) => setSystemPrompt(e.target.value)}
            placeholder="System-prompt template — how should the copilot behave in this mode?"
            rows={3}
            aria-label="Custom mode system prompt template"
            className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0B0F19]/40 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50 placeholder-slate-400"
          />
          <input
            type="text"
            value={groundingNotes}
            onChange={(e) => setGroundingNotes(e.target.value)}
            placeholder="Grounding notes — e.g. product docs, pricing sheet"
            aria-label="Custom mode grounding notes"
            className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0B0F19]/40 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50 placeholder-slate-400"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCreate}
              disabled={saving}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 transition-all"
            >
              {saving ? 'Creating…' : 'Create mode'}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {notice && <p className="text-[11px] text-slate-500 dark:text-slate-400">{notice}</p>}
    </div>
  );
}
