interface MeetingBannerProps {
  title: string;
  modeName?: string;
  isRecording: boolean;
  onStartStop: () => void;
  onEnd?: () => void;
}

/**
 * Slim meeting banner: current meeting title + mode, with start/stop.
 * Shown at the top of Copilot (and the overlay) while a session is live.
 */
export default function MeetingBanner({ title, modeName, isRecording, onStartStop, onEnd }: MeetingBannerProps) {
  return (
    <div
      role="status"
      aria-label={`Meeting: ${title}`}
      className="flex items-center justify-between gap-3 px-4 py-2 bg-indigo-600 text-white text-xs font-medium"
    >
      <div className="flex items-center gap-2 min-w-0">
        <span className={`w-2 h-2 rounded-full shrink-0 ${isRecording ? 'bg-red-400 animate-pulse' : 'bg-white/60'}`} />
        <span className="truncate font-semibold">{title}</span>
        {modeName && <span className="hidden sm:inline shrink-0 px-2 py-0.5 rounded-full bg-white/15 font-mono text-[10px]">{modeName}</span>}
        <span className="hidden md:inline text-white/70">{isRecording ? 'Live' : 'Paused'}</span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={onStartStop}
          aria-label={isRecording ? 'Stop listening' : 'Start listening'}
          className="px-3 py-1 rounded-full bg-white text-indigo-700 font-bold hover:bg-indigo-50 transition-colors"
        >
          {isRecording ? 'Stop' : 'Start'}
        </button>
        {onEnd && (
          <button
            onClick={onEnd}
            aria-label="End meeting"
            className="px-3 py-1 rounded-full bg-white/15 hover:bg-white/25 font-bold transition-colors"
          >
            End
          </button>
        )}
      </div>
    </div>
  );
}
