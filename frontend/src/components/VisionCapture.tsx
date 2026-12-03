import { useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '../config';

interface VisionCaptureProps {
  token: string | null;
  sessionId?: string;
  screenContext: boolean;
  onScreenContextChange: (value: boolean) => void;
  /** Called with the latest OCR text so Copilot can include it in answers. */
  onCapture?: (ocrText: string) => void;
}

/** Result of the desktop capture IPC (desktop/electron/capture.js). */
interface DesktopCaptureResult {
  ok: boolean;
  /** Downscaled thumbnail as a data URL (shown here). */
  thumbnailDataUrl?: string;
  /** Outcome of the full-image POST to /api/v1/stream/vision. */
  vision?: {
    ok: boolean;
    status: number;
    body?: { ocr_text?: string; answer?: string; text?: string; screen_text?: string; detail?: string };
  };
  error?: string;
}

interface DesktopBridge {
  /**
   * Real preload shape (desktop/electron/preload.js): capture lives
   * under `capture`. `captureScreen` POSTs the full image to /vision
   * itself and returns the thumbnail + the vision response.
   */
  capture?: {
    captureScreen: (opts: { apiUrl?: string; sessionId?: string; token?: string; sendToBackend?: boolean }) => Promise<DesktopCaptureResult>;
    /** Fired when the global capture shortcut runs a capture. */
    onCaptureResult?: (callback: (event: unknown, result: DesktopCaptureResult) => void) => void;
  };
  /** Legacy top-level shape, kept as a fallback. */
  captureScreen?: () => Promise<{ dataUrl?: string; image?: string } | string | null>;
}

/** OCR / answer text out of a vision endpoint response body. */
function visionTextFromBody(body?: { ocr_text?: string; answer?: string; text?: string; screen_text?: string }): string {
  return body?.ocr_text ?? body?.answer ?? body?.text ?? body?.screen_text ?? '';
}

/**
 * Screen capture for Copilot (F13 UI).
 * Desktop: calls the Electron capture IPC through the preload bridge
 * when present — the main process captures the screen, POSTs the full
 * image to /api/v1/stream/vision, and returns the thumbnail plus the
 * vision result; when that POST fails or finds no text, the thumbnail
 * is uploaded to /api/v1/stream/screenshot instead. The global capture
 * shortcut's result arrives over `capture.onCaptureResult` and is shown
 * the same way. Web: file-upload / paste-image fallback, or screen
 * share via getDisplayMedia. The thumbnail + OCR text are shown here.
 * When "screen context" is on, the latest OCR text is handed to the
 * parent so the next answer can include it as context.
 */
export default function VisionCapture({ token, sessionId, screenContext, onScreenContextChange, onCapture }: VisionCaptureProps) {
  const [thumbnail, setThumbnail] = useState<string | null>(null);
  const [ocrText, setOcrText] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // onCapture changes identity only if the parent passes a new callback;
  // keep a ref so the one-time shortcut subscription never goes stale.
  const onCaptureRef = useRef(onCapture);
  onCaptureRef.current = onCapture;

  // Global capture shortcut (desktop): the main process ran a capture
  // and pushed the result — show its thumbnail + vision text here.
  useEffect(() => {
    const bridge = (window as unknown as { interviewos?: DesktopBridge }).interviewos;
    const subscribe = bridge?.capture?.onCaptureResult;
    if (!subscribe) return;
    subscribe((_event, result) => {
      if (!result) return;
      if (result.thumbnailDataUrl) setThumbnail(result.thumbnailDataUrl);
      const text = visionTextFromBody(result.vision?.body);
      if (text) {
        setOcrText(text);
        setStatus('Screen text extracted (capture shortcut).');
        onCaptureRef.current?.(text);
      } else if (result.vision && !result.vision.ok) {
        setStatus('Screen captured — the vision service did not return text.');
      }
    });
    // No unsubscribe is exposed by the preload; the listener lives for
    // the page lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const uploadCapture = async (blob: Blob) => {
    setBusy(true);
    setStatus('Reading screen…');
    try {
      const url = URL.createObjectURL(blob);
      setThumbnail(url);
      if (!token) {
        setStatus('Captured. Sign in to run OCR and vision on it.');
        return;
      }
      const form = new FormData();
      form.append('image', blob, 'capture.png');
      if (sessionId) form.append('session_id', sessionId);
      const res = await fetch(`${API_BASE_URL}/api/v1/stream/screenshot`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || `Screenshot endpoint returned ${res.status}`);
      const text: string = data.ocr_text ?? data.text ?? data.screen_text ?? '';
      setOcrText(text);
      setStatus(text ? 'Screen text extracted.' : 'Captured — no text found on screen.');
      if (text) onCapture?.(text);
    } catch (e) {
      setStatus(`Could not process the capture: ${e instanceof Error ? e.message : 'unknown error'}. The screenshot endpoint may not be live yet.`);
    } finally {
      setBusy(false);
    }
  };

  const handleCaptureClick = async () => {
    const bridge = (window as unknown as { interviewos?: DesktopBridge }).interviewos;
    // Desktop: the real bridge shape is bridge.capture.captureScreen.
    // It POSTs the full image to /vision itself and returns the
    // thumbnail + vision result; fall back to the /screenshot upload
    // only when that POST failed or found no text.
    if (bridge?.capture?.captureScreen) {
      setBusy(true);
      setStatus('Capturing screen…');
      try {
        const result = await bridge.capture.captureScreen({
          apiUrl: API_BASE_URL,
          sessionId,
          token: token ?? undefined,
        });
        if (!result || !result.ok) {
          setStatus(result?.error ? `Desktop capture failed: ${result.error}` : 'Desktop capture returned nothing.');
          return;
        }
        if (result.thumbnailDataUrl) setThumbnail(result.thumbnailDataUrl);
        const text = visionTextFromBody(result.vision?.body);
        if (result.vision?.ok && text) {
          setOcrText(text);
          setStatus('Screen text extracted.');
          onCapture?.(text);
          return;
        }
        if (result.thumbnailDataUrl) {
          const blob = await (await fetch(result.thumbnailDataUrl)).blob();
          await uploadCapture(blob);
        } else {
          setStatus('Desktop capture returned no image.');
        }
      } catch (e) {
        setStatus(`Desktop capture failed: ${e instanceof Error ? e.message : 'unknown error'}.`);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (bridge?.captureScreen) {
      setBusy(true);
      setStatus('Capturing screen…');
      try {
        const result = await bridge.captureScreen();
        const dataUrl = typeof result === 'string' ? result : (result?.dataUrl ?? result?.image ?? null);
        if (!dataUrl) {
          setStatus('Desktop capture returned nothing.');
          return;
        }
        const blob = await (await fetch(dataUrl)).blob();
        await uploadCapture(blob);
      } catch (e) {
        setStatus(`Desktop capture failed: ${e instanceof Error ? e.message : 'unknown error'}.`);
      } finally {
        setBusy(false);
      }
      return;
    }
    // Web fallback: screen share (user picks the window) when available.
    const mediaDevices = navigator.mediaDevices as MediaDevices & { getDisplayMedia?: (c: MediaStreamConstraints) => Promise<MediaStream> };
    if (mediaDevices.getDisplayMedia) {
      try {
        const stream = await mediaDevices.getDisplayMedia({ video: true, audio: false });
        const track = stream.getVideoTracks()[0];
        const ImageCaptureCtor = (window as unknown as { ImageCapture?: new (t: MediaStreamTrack) => { grabFrame: () => Promise<ImageBitmap> } }).ImageCapture;
        const imageCapture = ImageCaptureCtor ? new ImageCaptureCtor(track) : undefined;
        if (imageCapture) {
          const bitmap = await imageCapture.grabFrame();
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
          track.stop();
          const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
          if (blob) await uploadCapture(blob);
          return;
        }
        // No ImageCapture: fall back to a video-frame grab.
        const video = document.createElement('video');
        video.srcObject = stream;
        await video.play();
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d')?.drawImage(video, 0, 0);
        track.stop();
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (blob) await uploadCapture(blob);
      } catch (e) {
        setStatus(`Screen share was cancelled or failed: ${e instanceof Error ? e.message : 'unknown error'}. You can upload an image instead.`);
      }
      return;
    }
    fileRef.current?.click();
  };

  const handleFile = async (file: File | undefined) => {
    if (file) await uploadCapture(file);
  };

  const handlePaste = async (e: React.ClipboardEvent) => {
    const file = Array.from(e.clipboardData.files).find((f) => f.type.startsWith('image/'));
    if (file) await uploadCapture(file);
  };

  return (
    <div className="p-4 border-t border-slate-100 dark:border-white/5 bg-slate-50/50 dark:bg-black/10" onPaste={handlePaste}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[9px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest">
          Screen understanding
        </span>
        <label className="flex items-center gap-1.5 cursor-pointer select-none">
          <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">Screen context</span>
          <input
            type="checkbox"
            checked={screenContext}
            onChange={(e) => onScreenContextChange(e.target.checked)}
            aria-label="Include screen capture in answer context"
            className="rounded text-indigo-500 focus:ring-indigo-500"
          />
        </label>
      </div>
      <div className="flex items-center gap-2 mt-2">
        <button
          onClick={handleCaptureClick}
          disabled={busy}
          aria-label="Capture screen"
          className="px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 transition-all"
        >
          {busy ? 'Capturing…' : 'Capture screen'}
        </button>
        <button
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          aria-label="Upload a screenshot image"
          className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/10 transition-colors disabled:opacity-50"
        >
          Upload image
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => void handleFile(e.target.files?.[0])}
        />
        <span className="text-[10px] text-slate-400 dark:text-slate-500 hidden lg:inline">or paste an image here</span>
      </div>
      {status && <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">{status}</p>}
      {thumbnail && (
        <div className="mt-3">
          <img src={thumbnail} alt="Latest screen capture" className="max-h-36 rounded-xl border border-slate-200 dark:border-white/10 object-contain bg-white dark:bg-black/30" />
        </div>
      )}
      {ocrText && (
        <div className="mt-3">
          <span className="text-[9px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest block mb-1">
            Text on screen
          </span>
          <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300 whitespace-pre-wrap max-h-28 overflow-y-auto p-2.5 rounded-xl bg-white dark:bg-white/5 border border-slate-200/50 dark:border-white/5">
            {ocrText}
          </p>
        </div>
      )}
    </div>
  );
}
