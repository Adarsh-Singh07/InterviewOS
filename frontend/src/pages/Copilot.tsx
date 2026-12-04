import { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useParams, Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AnswerMarkdown from '../components/AnswerMarkdown';
import { API_BASE_URL, WS_BASE_URL } from '../config';
import Logo from '../components/Logo';
import BrandWatermark from '../components/BrandWatermark';
import MeetingBanner from '../components/MeetingBanner';
import LiveNotesPanel from '../components/LiveNotesPanel';
import VisionCapture from '../components/VisionCapture';
import ModePicker from '../components/ModePicker';
import { fetchModes, getSessionMode, saveSessionMode, type Mode } from '../lib/modes';
import { buildAnswerInstructions, loadLocalSettings, saveLocalSettings, STT_LANGUAGES, type AnswerFormat, type AnswerLength, type AnswerTone } from '../lib/settings';
import { stripAnswerText } from '../lib/sanitizeAnswer';

interface Segment {
  id: string;
  text: string;
  isFinal: boolean;
  speaker?: string;
  /** "mic" or "system" (desktop loopback audio) — from the /audio WS. */
  channel?: string;
}

interface ModelConfig {
  id: string;
  name: string;
  provider: string;
  configured?: boolean;
}

/**
 * Desktop (Electron) preload bridge (desktop/electron/preload.js).
 * Only present when the web app runs inside the desktop shell; every
 * surface is optional and guarded, so the web app is unaffected when
 * the bridge is absent.
 */
interface DesktopBridge {
  /** Window controls: close/minimise the desktop window. */
  window?: {
    minimize: () => Promise<unknown>;
    close: () => Promise<unknown>;
    toggleVisibility: () => Promise<unknown>;
  };
  /** System / loopback audio (F4): channel-tagged chunks for /audio. */
  systemAudio?: {
    getSources: () => Promise<{ id: string; name: string; displayId?: string | null }[]>;
    start: (sourceId: string) => Promise<{ ok: boolean; error?: string }>;
    stop: () => Promise<unknown> | void;
    isCapturing: () => boolean;
    onChunk: (callback: (chunk: { channel: string; mimeType: string; data: string }) => void) => void;
  };
  /** Dictation (F27): final transcripts -> clipboard. */
  dictation?: {
    getEnabled: () => Promise<boolean>;
    setEnabled: (enabled: boolean) => Promise<unknown>;
    appendText: (text: string) => Promise<unknown>;
    onChanged: (callback: (event: unknown, enabled: boolean) => void) => void;
  };
  /** Meeting detection (F23): window-title polling in the main process. */
  meeting?: {
    onDetected: (callback: (event: unknown, meeting: { app: string; title: string }) => void) => void;
    onEnded: (callback: (event: unknown, meeting: { app: string; title: string }) => void) => void;
    onAutoStart: (callback: (event: unknown, meeting: { app: string; title: string }) => void) => void;
  };
  /** Phone mirror (F28): push the latest answer to the paired phone. */
  phoneMirror?: {
    setLatestAnswer: (text: string, sessionId?: string) => void;
  };
  /** Cancel/stop shortcut (F19): abort the answer / stop listening. */
  onCancel?: (callback: () => void) => void;
}

function getDesktopBridge(): DesktopBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { interviewos?: DesktopBridge }).interviewos;
}

const MODEL_STORAGE_KEY = 'interviewos.selectedModelId';
const AUTO_ANSWER_COOLDOWN_MS = 8000;

/** Display name for a provider id (e.g. "openai" -> "OpenAI"). */
function providerDisplayName(provider: string): string {
  const map: Record<string, string> = {
    openai: 'OpenAI',
    groq: 'Groq',
    gemini: 'Gemini',
    agnes: 'Agnes',
  };
  return map[provider.toLowerCase()] || provider.charAt(0).toUpperCase() + provider.slice(1);
}

/** Group models by provider, with well-known providers first. */
function groupModelsByProvider(models: ModelConfig[]): { provider: string; models: ModelConfig[] }[] {
  const order = ['openai', 'groq', 'gemini', 'agnes'];
  const groups = new Map<string, ModelConfig[]>();
  for (const m of models) {
    const key = m.provider || 'Other';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(m);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => {
      const ai = order.indexOf(a.toLowerCase());
      const bi = order.indexOf(b.toLowerCase());
      if (ai !== -1 || bi !== -1) return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
      return a.localeCompare(b);
    })
    .map(([provider, list]) => ({ provider, models: list }));
}

export default function Copilot() {
  const { token, logout } = useAuth();
  const { sessionId } = useParams<{ sessionId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const overlayMode = new URLSearchParams(location.search).get('overlay') === '1';
  
  // State
  const [theme, setTheme] = useState<'dark' | 'light'>((localStorage.getItem('theme') as 'dark' | 'light') || 'dark');
  const [isRecording, setIsRecording] = useState(false);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [currentInterim, setCurrentInterim] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [answer, setAnswer] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [autoAnswer, setAutoAnswer] = useState(false);
  const [autoAnswerHint, setAutoAnswerHint] = useState('');
  // Phase-2 state: modes, language, speakers, vision, overlay banner.
  const [modes, setModes] = useState<Mode[]>([]);
  const [activeMode, setActiveMode] = useState<string>(getSessionMode(sessionId));
  const [sttLanguage, setSttLanguage] = useState<string>(() => loadLocalSettings().stt_language);
  const [speakerNames, setSpeakerNames] = useState<Record<string, string>>({});
  const [showSpeakerMap, setShowSpeakerMap] = useState(false);
  const [screenContextOn, setScreenContextOn] = useState<boolean>(() => loadLocalSettings().screen_context);
  const [screenOcrText, setScreenOcrText] = useState('');
  const [diagramPrompt, setDiagramPrompt] = useState<string | null>(null);
  const [sessionCompany, setSessionCompany] = useState('');
  const [sessionEnded, setSessionEnded] = useState(false);
  const [cooldownTick, setCooldownTick] = useState(0);
  // Answer style (Parakeet-style controls): length, tone and format,
  // changeable mid-call; persisted to local settings and sent as
  // custom_instructions on every /generate request.
  const [answerLength, setAnswerLength] = useState<AnswerLength>(() => loadLocalSettings().answer_length);
  const [answerTone, setAnswerTone] = useState<AnswerTone>(() => loadLocalSettings().answer_tone);
  const [answerFormat, setAnswerFormat] = useState<AnswerFormat>(() => loadLocalSettings().answer_format);
  const [answerStar, setAnswerStar] = useState<boolean>(() => loadLocalSettings().answer_star);

  /** Update one answer-style preference and persist it. */
  const updateAnswerPref = <K extends 'answer_length' | 'answer_tone' | 'answer_format' | 'answer_star'>(
    key: K,
    value: K extends 'answer_length' ? AnswerLength : K extends 'answer_tone' ? AnswerTone : K extends 'answer_format' ? AnswerFormat : boolean,
  ) => {
    if (key === 'answer_length') setAnswerLength(value as AnswerLength);
    else if (key === 'answer_tone') setAnswerTone(value as AnswerTone);
    else if (key === 'answer_format') setAnswerFormat(value as AnswerFormat);
    else setAnswerStar(value as boolean);
    try {
      saveLocalSettings({ ...loadLocalSettings(), [key]: value });
    } catch { /* persistence is best-effort */ }
  };

  // GitHub context state
  const [githubUsername, setGithubUsername] = useState('');
  const [githubStatus, setGithubStatus] = useState('');
  const [isIndexingGithub, setIsIndexingGithub] = useState(false);
  // Desktop (Electron) state — only meaningful inside the desktop shell.
  const [isDesktop, setIsDesktop] = useState(false);
  const [sysAudioOn, setSysAudioOn] = useState(false);
  const [sysAudioStatus, setSysAudioStatus] = useState('');
  const [dictationOn, setDictationOn] = useState(false);
  const [detectedMeeting, setDetectedMeeting] = useState<{ app: string; title: string } | null>(null);
  // Models State
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [fallbackWarning, setFallbackWarning] = useState<string>('');
  const [isModelDropdownOpen, setIsModelDropdownOpen] = useState(false);


  const wsRef = useRef<WebSocket | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const answerScrollRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Auto-answer hardening: cooldown + fingerprint of the last answered context.
  const lastAutoAnswerAtRef = useRef(0);
  const lastAnsweredFingerprintRef = useRef('');
  const cooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Desktop bridge refs (stable across renders for event callbacks).
  const desktopBridgeRef = useRef<DesktopBridge | undefined>(undefined);
  const recordingRef = useRef(false);
  const dictationRef = useRef(false);
  const answerAbortRef = useRef<AbortController | null>(null);
  const toggleRecordingRef = useRef<() => void>(() => {});

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest('.model-dropdown')) {
        setIsModelDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Fetch Models on mount (restore the persisted selection when still available)
  useEffect(() => {
    fetch(`${API_BASE_URL}/api/v1/stream/models`, {
      headers: { 'Authorization': `Bearer ${token}` }
    })
      .then(res => res.json())
      .then(data => {
        if (data.models && data.models.length > 0) {
          setModels(data.models);
          const stored = localStorage.getItem(MODEL_STORAGE_KEY);
          if (stored && data.models.some((m: ModelConfig) => m.id === stored)) {
            setSelectedModel(stored);
          } else {
            setSelectedModel(data.models[0].id);
          }
        }
      })
      .catch(console.error);
  }, [token]);

  // Persist the selected model
  useEffect(() => {
    if (selectedModel) localStorage.setItem(MODEL_STORAGE_KEY, selectedModel);
  }, [selectedModel]);

  // Phase 2: modes, saved settings (language, auto-answer, screen
  // context), speaker-name mapping, and the session title for the banner.
  useEffect(() => {
    const settings = loadLocalSettings();
    setSttLanguage(settings.stt_language);
    setScreenContextOn(settings.screen_context);
    if (settings.auto_answer) setAutoAnswer(true);
    void fetchModes(token).then(({ modes: list }) => {
      setModes(list);
      if (list.length && !list.some((m) => m.id === getSessionMode(sessionId))) {
        setActiveMode(list[0].id);
      }
    });
    try {
      const raw = localStorage.getItem(`interviewos.speakers.${sessionId}`);
      if (raw) setSpeakerNames(JSON.parse(raw) as Record<string, string>);
    } catch { /* ignore */ }
    if (sessionId && token) {
      fetch(`${API_BASE_URL}/api/v1/sessions`, { headers: { Authorization: `Bearer ${token}` } })
        .then((res) => res.json())
        .then((data) => {
          if (Array.isArray(data)) {
            const found = data.find((s: { id: number; company: string }) => String(s.id) === String(sessionId));
            if (found) setSessionCompany(found.company);
          }
        })
        .catch(() => { /* banner falls back to the session id */ });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, sessionId]);

  // Persist speaker-name mapping per session.
  useEffect(() => {
    try {
      localStorage.setItem(`interviewos.speakers.${sessionId}`, JSON.stringify(speakerNames));
    } catch { /* ignore */ }
  }, [speakerNames, sessionId]);

  // Ctrl+Enter answers from anywhere in Copilot.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void generateAnswerWithContext();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segments, selectedModel, screenOcrText, screenContextOn, activeMode, answerLength, answerTone, answerFormat]);

  const handleModeChange = (modeId: string) => {
    setActiveMode(modeId);
    void saveSessionMode(token, sessionId ?? '', modeId);
  };

  const handleLanguageChange = (code: string) => {
    setSttLanguage(code);
    try {
      localStorage.setItem('interviewos.sttLanguage', code);
    } catch { /* ignore */ }
  };

  const speakerDisplayName = (speaker?: string): string | null => {
    if (!speaker) return null;
    const label = String(speaker).startsWith('Speaker') ? String(speaker) : `Speaker ${speaker}`;
    return speakerNames[label] || label;
  };

  const detectedSpeakers = [...new Set(segments.map((s) => speakerDisplayName(s.speaker)).filter(Boolean) as string[])];
  const activeModeName = modes.find((m) => m.id === activeMode)?.name ?? activeMode;

  // Silence-based Auto Answer with an 8s cooldown and a new-content guard:
  // only fire when final segments have arrived since the last auto-answer.
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (cooldownTimerRef.current) clearTimeout(cooldownTimerRef.current);

    if (!autoAnswer) {
      setAutoAnswerHint('');
      return;
    }
    if (isGenerating) {
      setAutoAnswerHint('Auto-answer on — generating…');
      return;
    }
    if (segments.length === 0) {
      setAutoAnswerHint('Auto-answer on — waiting for speech');
      return;
    }

    const fingerprint = segments.map(s => s.text).join('\n');
    if (fingerprint === lastAnsweredFingerprintRef.current) {
      setAutoAnswerHint('Auto-answer on — waiting for new speech');
      return;
    }
    if (currentInterim) {
      setAutoAnswerHint('Auto-answer on — listening…');
      return;
    }

    const sinceLast = Date.now() - lastAutoAnswerAtRef.current;
    if (sinceLast < AUTO_ANSWER_COOLDOWN_MS) {
      const remaining = Math.ceil((AUTO_ANSWER_COOLDOWN_MS - sinceLast) / 1000);
      setAutoAnswerHint(`Auto-answer on — cooling down (${remaining}s)`);
      cooldownTimerRef.current = setTimeout(() => {
        // Cooldown expired: re-run this effect so the pending answer fires.
        setCooldownTick(t => t + 1);
      }, AUTO_ANSWER_COOLDOWN_MS - sinceLast);
      return;
    }

    setAutoAnswerHint('Auto-answer on — waiting for silence');
    debounceRef.current = setTimeout(() => {
      lastAutoAnswerAtRef.current = Date.now();
      lastAnsweredFingerprintRef.current = fingerprint;
      generateAnswerWithContext();
    }, 2500);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (cooldownTimerRef.current) clearTimeout(cooldownTimerRef.current);
    };
  }, [segments, currentInterim, autoAnswer, isGenerating, cooldownTick]);

  // Auto-scroll transcript
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [segments, currentInterim]);

  // Auto-scroll answer as new token chunks stream in
  useEffect(() => {
    if (answerScrollRef.current) {
      const target = answerScrollRef.current;
      const distanceFromBottom = target.scrollHeight - target.scrollTop - target.clientHeight;
      if (distanceFromBottom < 250) {
        target.scrollTop = target.scrollHeight;
      }
    }
  }, [answer]);

  // Force scroll to bottom when generation starts
  useEffect(() => {
    if (answerScrollRef.current && isGenerating) {
      answerScrollRef.current.scrollTop = answerScrollRef.current.scrollHeight;
    }
  }, [isGenerating]);

  // Sync theme to localStorage
  useEffect(() => {
    localStorage.setItem('theme', theme);
  }, [theme]);

  // Mirror recording state for desktop event callbacks (which capture
  // the first render's closure and must not read stale state).
  useEffect(() => {
    recordingRef.current = isRecording;
  }, [isRecording]);

  // Desktop (Electron) bridge wiring (F1/F4/F19/F23/F27/F28): only
  // present when the web app runs inside the desktop shell. Every
  // call is guarded so the web app is unaffected when absent.
  useEffect(() => {
    const bridge = getDesktopBridge();
    desktopBridgeRef.current = bridge;
    if (!bridge) return;
    setIsDesktop(true);

    // System audio: forward loopback chunks over the /audio WebSocket
    // as JSON text frames while recording (agreed wire format, see
    // desktop/README.md). The backend tags transcripts from them with
    // channel "system".
    bridge.systemAudio?.onChunk?.((chunk) => {
      const ws = wsRef.current;
      if (recordingRef.current && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'audio-chunk', channel: chunk.channel || 'system', mimeType: chunk.mimeType, data: chunk.data }));
      }
    });

    // Dictation: remember the enabled state; final segments feed the
    // clipboard (see the transcript handler in toggleRecording).
    void bridge.dictation?.getEnabled?.().then((enabled) => {
      setDictationOn(Boolean(enabled));
      dictationRef.current = Boolean(enabled);
    }).catch(() => { /* dictation unavailable */ });
    bridge.dictation?.onChanged?.((_event, enabled) => {
      setDictationOn(Boolean(enabled));
      dictationRef.current = Boolean(enabled);
    });

    // Meeting detection: offer to start listening; auto-start when the
    // desktop was configured to (defaults off).
    bridge.meeting?.onDetected?.((_event, meeting) => setDetectedMeeting(meeting));
    bridge.meeting?.onEnded?.(() => setDetectedMeeting(null));
    bridge.meeting?.onAutoStart?.(() => {
      if (!recordingRef.current) toggleRecordingRef.current();
    });

    // Cancel/stop shortcut: abort the in-flight answer and stop listening.
    bridge.onCancel?.(() => {
      answerAbortRef.current?.abort();
      if (recordingRef.current) toggleRecordingRef.current();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Start desktop loopback capture (F4) on the first screen source. */
  const startSystemAudio = async () => {
    const bridge = desktopBridgeRef.current;
    if (!bridge?.systemAudio) return;
    try {
      const sources = await bridge.systemAudio.getSources();
      const first = sources?.[0];
      if (!first?.id) {
        setSysAudioStatus('No screen source for system audio.');
        return;
      }
      const res = await bridge.systemAudio.start(first.id);
      if (res && res.ok === false) {
        setSysAudioStatus(res.error ?? 'System audio failed to start.');
      } else {
        setSysAudioStatus('');
      }
    } catch (e) {
      setSysAudioStatus(`System audio failed: ${e instanceof Error ? e.message : 'unknown error'}.`);
    }
  };

  const stopSystemAudio = () => {
    const bridge = desktopBridgeRef.current;
    try {
      void bridge?.systemAudio?.stop?.();
    } catch { /* ignore */ }
  };

  const handleSysAudioToggle = async () => {
    const next = !sysAudioOn;
    setSysAudioOn(next);
    if (next) {
      if (isRecording) await startSystemAudio();
    } else {
      stopSystemAudio();
      setSysAudioStatus('');
    }
  };

  const handleDictationToggle = async () => {
    const bridge = desktopBridgeRef.current;
    const next = !dictationOn;
    setDictationOn(next);
    dictationRef.current = next;
    try {
      await bridge?.dictation?.setEnabled?.(next);
    } catch { /* ignore */ }
  };

  const toggleRecording = () => {
    if (isRecording) {
      const recorder = (window as any).mediaRecorder;
      if (recorder) {
        try {
          if (recorder.state !== 'inactive') recorder.stop();
        } catch (e) { console.error(e); }
        if (recorder.stream) {
          recorder.stream.getTracks().forEach((track: MediaStreamTrack) => track.stop());
        }
        (window as any).mediaRecorder = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      stopSystemAudio();
      setIsRecording(false);
    } else {
      const ws = new WebSocket(`${WS_BASE_URL}/api/v1/stream/audio?token=${token}&language=${encodeURIComponent(sttLanguage)}`);
      wsRef.current = ws;
      
      let mediaRecorderInstance: MediaRecorder | null = null;
      let streamInstance: MediaStream | null = null;
      
      ws.onopen = () => {
        console.log("WebSocket audio connection opened.");
        navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
          streamInstance = stream;
          const mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
          mediaRecorderInstance = mediaRecorder;
          (window as any).mediaRecorder = mediaRecorder;
          
          mediaRecorder.addEventListener('dataavailable', (event) => {
            if (event.data.size > 0 && ws.readyState === WebSocket.OPEN) {
              ws.send(event.data);
            }
          });
          
          mediaRecorder.start(250);
        }).catch(err => {
          console.error("Microphone access failed:", err);
          alert("Could not access microphone. Please check permissions.");
          ws.close();
        });
      };
      
      ws.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data);
          if (data.error) {
            alert(`Audio transcribing error: ${data.error}`);
            ws.close();
            return;
          }
          if (data.type === 'transcript' && data.text.trim()) {
            if (data.is_final) {
              setSegments(prev => [...prev, { id: Date.now().toString(), text: data.text, isFinal: true, speaker: data.speaker, channel: data.channel }]);
              setCurrentInterim('');
              // Dictation (desktop, F27): final transcripts -> clipboard.
              if (dictationRef.current) {
                void desktopBridgeRef.current?.dictation?.appendText?.(data.text);
              }
            } else {
              setCurrentInterim(data.text);
            }
          }
        } catch (err) {
          console.error("Error parsing WS message:", err);
        }
      };
      
      ws.onerror = (err) => {
        console.error("WebSocket audio connection error:", err);
      };
      
      ws.onclose = () => {
        console.log("WebSocket audio connection closed.");
        if (mediaRecorderInstance) {
          try {
            if (mediaRecorderInstance.state !== 'inactive') mediaRecorderInstance.stop();
          } catch (e) {}
        }
        if (streamInstance) {
          streamInstance.getTracks().forEach((track: MediaStreamTrack) => track.stop());
        }
        (window as any).mediaRecorder = null;
        setIsRecording(false);
        wsRef.current = null;
      };
      
      setIsRecording(true);
      if (sysAudioOn) void startSystemAudio();
    }
  };

  // Keep the latest toggleRecording reachable from desktop event
  // callbacks (meeting auto-start, cancel shortcut).
  toggleRecordingRef.current = toggleRecording;

  const handleClearContext = () => {
    setSegments([]);
    setCurrentInterim('');
  };

  const handleClearMeeting = async () => {
    if (!confirm("Are you sure you want to clear this session's memory?")) return;
    try {
      const url = `${API_BASE_URL}/api/v1/stream/memory` + (sessionId ? `?session_id=${sessionId}` : '');
      await fetch(url, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      handleClearContext();
      setAnswer('');
    } catch (e) {
      console.error(e);
    }
  };

  const generateAnswerWithContext = async (overrideContext?: string) => {
    let context = overrideContext !== undefined ? overrideContext : segments.map(s => s.text).join(" ");
    if (screenContextOn && screenOcrText.trim()) {
      context += `\n\nSCREEN CONTEXT (from latest capture):\n${screenOcrText}`;
    }
    if (!context.trim()) return;

    setIsGenerating(true);
    setAnswer('');
    setFallbackWarning('');
    setDiagramPrompt(null);

    // Abortable so the desktop cancel shortcut (F19) can stop a
    // running answer stream.
    const controller = new AbortController();
    answerAbortRef.current = controller;

    try {
      const answerInstructions = buildAnswerInstructions({
        answer_length: answerLength,
        answer_tone: answerTone,
        answer_format: answerFormat,
        answer_star: answerStar,
      });
      const url = `${API_BASE_URL}/api/v1/stream/generate?question=${encodeURIComponent(context)}&model_id=${selectedModel}` + (sessionId ? `&session_id=${sessionId}` : '') + (activeMode ? `&mode_id=${encodeURIComponent(activeMode)}` : '') + `&custom_instructions=${encodeURIComponent(answerInstructions)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
        signal: controller.signal,
      });

      if (!res.body) throw new Error("No response body");

      // Stop the generating skeleton as soon as stream starts
      setIsGenerating(false);

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");

      let done = false;
      let fullAnswer = '';
      while (!done) {
        const { value, done: doneReading } = await reader.read();
        done = doneReading;
        if (value) {
          const chunkValue = decoder.decode(value, { stream: true });
          const lines = chunkValue.split('\n');
          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const dataStr = line.replace('data: ', '').trim();
              if (dataStr === '[DONE]') {
                done = true;
                break;
              }
              try {
                 const parsed = JSON.parse(dataStr);
                 if (parsed.answer) {
                   setAnswer(prev => prev + parsed.answer);
                   fullAnswer += parsed.answer;
                 }
                 // Diagram prompt signal from the answer metadata event
                 // (F10): the planner flags diagram-worthy turns.
                 const signal = parsed.diagram_prompt ?? parsed.metadata?.diagram_prompt ?? (parsed.diagram === true ? 'diagram requested' : null);
                 if (typeof signal === 'string' && signal.trim()) {
                   setDiagramPrompt(signal);
                 }
                 if (parsed.model && parsed.model !== selectedModel && parsed.model !== "none") {
                   setFallbackWarning(`Model exhausted. Auto-fell back to ${parsed.model}`);
                   setSelectedModel(parsed.model);
                 }
              } catch(e) {}
            }
          }
        }
      }
      answerAbortRef.current = null;
      setSegments([]);
      setCurrentInterim('');
      // Phone mirror (desktop, F28): show the latest answer on the phone.
      // Strip any residual markdown first so the phone shows clean text.
      if (fullAnswer.trim()) {
        desktopBridgeRef.current?.phoneMirror?.setLatestAnswer?.(stripAnswerText(fullAnswer), sessionId);
      }
    } catch (err) {
      answerAbortRef.current = null;
      // Aborted via the desktop cancel shortcut: no error text.
      if (err instanceof DOMException && err.name === 'AbortError') {
        setIsGenerating(false);
        return;
      }
      console.error(err);
      setAnswer(prev => prev || "Error generating response.");
      setIsGenerating(false);
    }
  };

  const handleMergeText = () => {
    if (!manualInput.trim()) return;
    setSegments(prev => [...prev, { id: Date.now().toString(), text: manualInput, isFinal: true }]);
    setManualInput('');
  };

  const handleInstantSend = () => {
    if (!manualInput.trim()) return;
    const newSegments = [...segments, { id: Date.now().toString(), text: manualInput, isFinal: true }];
    setSegments(newSegments);
    setManualInput('');
    generateAnswerWithContext(newSegments.map(s => s.text).join(" "));
  };

  const handleIndexGithub = async () => {
    const username = githubUsername.trim();
    if (!username) {
      setGithubStatus('Enter a GitHub username first.');
      return;
    }
    setIsIndexingGithub(true);
    setGithubStatus('Indexing repos…');
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/stream/github-context`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ github_username: username, ...(sessionId ? { session_id: sessionId } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || `Request failed (${res.status})`);
      const counts = [
        data.repos_indexed != null ? `${data.repos_indexed} repos indexed` : null,
        data.repos != null && data.repos_indexed == null ? `${data.repos} repos` : null,
        data.files_indexed != null ? `${data.files_indexed} files` : null,
        data.chunks != null ? `${data.chunks} chunks` : null,
      ].filter(Boolean);
      setGithubStatus(data.message || (counts.length ? `Done: ${counts.join(', ')}.` : 'Done — repos indexed.'));
    } catch (e) {
      console.error(e);
      setGithubStatus(`Could not index repos: ${e instanceof Error ? e.message : 'unknown error'}. Check the username and try again.`);
    } finally {
      setIsIndexingGithub(false);
    }
  };

  const getModelName = (id: string) => {
    return models.find(m => m.id === id)?.name || id;
  };

  // Providers reported as configured (when the backend sends the flag;
  // when it does not, every listed provider counts as available).
  const hasConfiguredFlag = models.some(m => m.configured !== undefined);
  const configuredProviders = [...new Set(
    models.filter(m => !hasConfiguredFlag || m.configured).map(m => providerDisplayName(m.provider || 'Other')),
  )];

  return (
    <div className={`${theme} flex h-screen flex-col overflow-hidden relative`}>
      {/* Background Noise and Ambience */}
      {/* Brand Watermark — fades when answer is present, more vivid when idle */}
      <BrandWatermark opacity={answer || isGenerating ? 0.45 : 1} />

      <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-white dark:bg-[#0A0A0A] text-slate-800 dark:text-slate-100 font-sans transition-colors duration-300">
        
        {/* Header */}
        <header className="relative z-50 flex items-center justify-between px-8 py-4 border-b border-slate-200/60 dark:border-white/5 bg-white dark:bg-[#0A0A0A] transition-colors duration-300">
          <div className="flex items-center space-x-6">
            <div className="flex items-center space-x-4">
              <Link to="/dashboard" className="w-8 h-8 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-950 flex items-center justify-center hover:scale-[1.02] transition-transform" title="Back to Dashboard">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
              </Link>
              <Logo theme={theme} />
            </div>
          </div>
          
          <div className="flex items-center space-x-6">
            <button
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label="Toggle theme"
              className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 transition-colors"
              title="Toggle Theme"
            >
              {theme === 'dark' ? (
                <svg className="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" /></svg>
              ) : (
                <svg className="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" /></svg>
              )}
            </button>
            <Link to="/dashboard" className="text-xs font-semibold text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors">Dashboard</Link>
            <button onClick={logout} className="text-xs font-semibold text-slate-400 hover:text-red-500 transition-colors">Logout</button>
          </div>
        </header>

        {/* Meeting banner: current meeting + mode, start/stop */}
        {sessionId && !sessionEnded && (
          <MeetingBanner
            title={sessionCompany ? `${sessionCompany} — Session ${sessionId}` : `Session ${sessionId}`}
            modeName={activeModeName}
            isRecording={isRecording}
            onStartStop={toggleRecording}
            onEnd={() => { setSessionEnded(true); navigate('/dashboard'); }}
          />
        )}

        {/* Providers / keys hint */}
        <div className="relative z-10 px-8 py-1.5 text-[10px] font-mono text-slate-400 dark:text-slate-500 bg-white/40 dark:bg-black/10 border-b border-slate-200/40 dark:border-white/5">
          {configuredProviders.length > 0
            ? `Providers configured: ${configuredProviders.join(', ')}`
            : 'No providers configured yet'}
          {' — API keys are set via environment variables on the server, never entered in the UI.'}
        </div>

        {overlayMode ? (
          /* Compact overlay layout (F20): transcript strip, latest answer, minimal controls. */
          <main className="relative z-10 flex-1 flex flex-col min-h-0 overflow-hidden p-3 gap-3">
            <div className="rounded-2xl bg-white dark:bg-white/[0.03] border border-slate-200/60 dark:border-white/5 p-3 max-h-40 overflow-y-auto">
              <p className="text-[9px] font-bold font-mono tracking-widest text-slate-400 uppercase mb-2">Transcript</p>
              {segments.length === 0 && !currentInterim ? (
                <p className="text-xs text-slate-400 italic">Waiting for speech…</p>
              ) : (
                <>
                  {segments.slice(-3).map((seg) => (
                    <p key={seg.id} className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed mb-1.5">
                      {speakerDisplayName(seg.speaker) ? <span className="font-mono font-bold text-slate-700 text-[10px]">{speakerDisplayName(seg.speaker)}: </span> : null}
                      {seg.text}
                    </p>
                  ))}
                  {currentInterim && <p className="text-xs text-slate-500 animate-pulse">{currentInterim}</p>}
                </>
              )}
            </div>
            <div className="flex-1 overflow-y-auto rounded-2xl bg-white dark:bg-white/[0.03] border border-slate-200/60 dark:border-white/5 p-4">
              {diagramPrompt && (
                <p className="text-[10px] font-mono text-slate-900 dark:text-slate-200 mb-2">Diagram requested: {diagramPrompt}</p>
              )}
              {isGenerating ? (
                <div className="space-y-3 animate-pulse"><div className="h-3 bg-slate-200 dark:bg-white/[0.05] rounded w-3/4" /><div className="h-3 bg-slate-200 dark:bg-white/[0.05] rounded w-full" /></div>
              ) : answer ? (
                <div className="max-w-none text-sm text-slate-700 dark:text-slate-200">
                  <AnswerMarkdown content={answer} theme={theme} />
                </div>
              ) : (
                <p className="text-xs text-slate-400">Ready — press Listen, then Answer.</p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={toggleRecording}
                aria-label={isRecording ? 'Stop listening' : 'Start listening'}
                className={`flex-1 py-2.5 rounded-full text-xs font-bold transition-all ${isRecording ? 'bg-red-500 text-white' : 'bg-slate-950 text-white dark:bg-white dark:text-slate-950'}`}
              >
                {isRecording ? 'Stop' : 'Listen'}
              </button>
              <button
                onClick={() => generateAnswerWithContext()}
                disabled={isGenerating || segments.length === 0}
                aria-label="Get an answer"
                className="flex-1 py-2.5 rounded-full text-xs font-bold bg-slate-950 text-white hover:bg-slate-800 disabled:opacity-50 transition-all"
              >
                Answer
              </button>
              <button
                onClick={() => setAutoAnswer(!autoAnswer)}
                aria-pressed={autoAnswer}
                title="Auto-answer: answer automatically after a pause in speech"
                className={`px-3 py-2.5 rounded-full text-xs font-bold transition-all ${autoAnswer ? 'bg-slate-950 text-white dark:bg-white dark:text-slate-950' : 'bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-slate-300'}`}
              >
                Auto {autoAnswer ? 'On' : 'Off'}
              </button>
              <button
                onClick={() => {
                  // In the desktop app this closes the window for real;
                  // in the browser it goes back to the dashboard.
                  const bridge = desktopBridgeRef.current;
                  if (bridge?.window?.close) void bridge.window.close();
                  else navigate('/dashboard');
                }}
                aria-label="Close overlay"
                className="px-3 py-2.5 rounded-full text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5"
              >✕</button>
            </div>
          </main>
        ) : (
        <main className="relative z-10 flex-1 grid grid-cols-1 grid-rows-[1.5fr_3fr] lg:grid-rows-1 lg:grid-cols-12 gap-6 p-6 min-h-0 overflow-hidden">
          
          {/* LEFT COLUMN: Transcript/Context Panel */}
          <div className="lg:col-span-4 flex flex-col rounded-lg bg-white dark:bg-white/[0.03] border border-slate-200/60 dark:border-white/5 overflow-hidden h-full transition-colors duration-300">
            <div className="flex items-center justify-between p-4 border-b border-slate-100 dark:border-white/5 bg-slate-50 dark:bg-black/10">
              <div className="flex items-center space-x-2.5">
                <div className={`w-2 h-2 rounded-full ${isRecording ? 'bg-red-500 animate-pulse' : 'bg-slate-400 dark:bg-slate-600'}`} />
                <h2 className="text-[10px] font-bold font-mono tracking-widest text-slate-400 dark:text-slate-500 uppercase">Transcript</h2>
              </div>
              
              <div className="flex items-center space-x-1.5">
                <button
                  onClick={handleClearContext}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors"
                  title="Clear Current"
                >
                  Clear
                </button>
                <button
                  onClick={handleClearMeeting}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-red-500 dark:text-red-400/80 hover:bg-red-500/5 transition-colors"
                  title="Clear Meeting Memory"
                >
                  Reset
                </button>
                <button
                  onClick={toggleRecording}
                  className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all duration-300 ${
                    isRecording 
                      ? 'bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20 hover:bg-red-500/15' 
                      : 'bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 hover:scale-[1.02]'
                  }`}
                >
                  {isRecording ? 'Stop' : 'Listen'}
                </button>
              </div>
            </div>

            {/* Meeting detected (desktop, F23): offer to start listening. */}
            {detectedMeeting && !isRecording && (
              <div className="mx-4 mt-3 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-between gap-2">
                <p className="text-xs text-amber-700 dark:text-amber-300 leading-snug">
                  Meeting detected: <span className="font-semibold">{detectedMeeting.title}</span> ({detectedMeeting.app})
                </p>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button onClick={toggleRecording} className="px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-500 text-white hover:bg-amber-600 transition-colors">
                    Start listening
                  </button>
                  <button onClick={() => setDetectedMeeting(null)} aria-label="Dismiss meeting detection" className="px-2 py-1 rounded-lg text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5">
                    ✕
                  </button>
                </div>
              </div>
            )}

            <div ref={scrollRef} className="flex-1 overflow-y-auto p-6 space-y-4 scroll-smooth">
              {segments.length === 0 && !currentInterim && (
                <div className="flex h-full items-center justify-center text-slate-400 dark:text-slate-500 italic text-sm">
                  Waiting for speech or manual instructions...
                </div>
              )}
              
              {segments.map((seg) => (
                <div key={seg.id} className="p-3.5 rounded-2xl bg-slate-100 dark:bg-white/5 border border-slate-200/30 dark:border-white/5 text-slate-700 dark:text-slate-300 font-medium leading-relaxed text-sm md:text-base">
                  {speakerDisplayName(seg.speaker) && (
                    <span className="block text-[9px] font-mono font-bold uppercase tracking-widest text-slate-700 dark:text-slate-200 mb-1">
                      {speakerDisplayName(seg.speaker)}
                    </span>
                  )}
                  {seg.channel === 'system' && (
                    <span className="block text-[9px] font-mono font-bold uppercase tracking-widest text-emerald-500 dark:text-emerald-400 mb-1">
                      System audio
                    </span>
                  )}
                  {seg.text}
                </div>
              ))}
              
              {currentInterim && (
                <div className="p-3.5 rounded-2xl bg-black/[0.04] border border-black/10 text-slate-900 dark:text-white font-medium leading-relaxed text-sm md:text-base animate-pulse">
                  {currentInterim}
                </div>
              )}
            </div>

            {/* Language picker + speaker-name mapping (F34) */}
            <div className="px-4 py-2.5 border-t border-slate-100 dark:border-white/5 bg-slate-50 dark:bg-black/10 flex flex-wrap items-center gap-2">
              <label htmlFor="stt-language" className="text-[9px] font-bold font-mono text-slate-400 uppercase tracking-widest">Language</label>
              <select
                id="stt-language"
                value={sttLanguage}
                onChange={(e) => handleLanguageChange(e.target.value)}
                aria-label="Transcription language"
                className="px-2 py-1.5 rounded-lg bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-slate-500/50"
              >
                {STT_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>{l.label}</option>
                ))}
              </select>
              <button
                onClick={() => setShowSpeakerMap((v) => !v)}
                aria-label="Assign names to speakers"
                aria-expanded={showSpeakerMap}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors"
              >
                Speakers{detectedSpeakers.length ? ` (${detectedSpeakers.length})` : ''}
              </button>
              {showSpeakerMap && (
                <div className="w-full space-y-1.5 pt-1">
                  {detectedSpeakers.length === 0 ? (
                    <p className="text-[11px] text-slate-400 italic">No speakers detected yet — names can be assigned once someone speaks.</p>
                  ) : (
                    detectedSpeakers.map((label) => (
                      <label key={label} className="flex items-center gap-2 text-xs">
                        <span className="font-mono text-slate-500 w-20 shrink-0 truncate">{label}</span>
                        <input
                          type="text"
                          value={speakerNames[label] ?? ''}
                          onChange={(e) => setSpeakerNames((prev) => ({ ...prev, [label]: e.target.value }))}
                          placeholder="Name (e.g. Interviewer)"
                          aria-label={`Name for ${label}`}
                          className="flex-1 min-w-0 px-2 py-1.5 rounded-lg bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-500/50 placeholder-slate-400"
                        />
                      </label>
                    ))
                  )}
                  <p className="text-[10px] text-slate-400">Names are saved on this device for this session.</p>
                </div>
              )}
            </div>

            {/* Desktop controls (F4 system audio, F27 dictation) — only in the desktop shell. */}
            {isDesktop && (
              <div className="px-4 py-2.5 border-t border-slate-100 dark:border-white/5 bg-slate-50 dark:bg-black/10 flex flex-wrap items-center gap-2">
                <span className="text-[9px] font-bold font-mono text-slate-400 uppercase tracking-widest">Desktop</span>
                <button
                  onClick={() => void handleSysAudioToggle()}
                  aria-pressed={sysAudioOn}
                  aria-label="Toggle system audio capture"
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${sysAudioOn ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5'}`}
                >
                  System audio {sysAudioOn ? 'on' : 'off'}
                </button>
                <button
                  onClick={() => void handleDictationToggle()}
                  aria-pressed={dictationOn}
                  aria-label="Toggle dictation to clipboard"
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${dictationOn ? 'bg-black/[0.06] text-slate-900 dark:text-slate-200 border border-black/15' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5'}`}
                >
                  Dictation {dictationOn ? 'on' : 'off'}
                </button>
                {sysAudioStatus && (
                  <span className="w-full text-[11px] text-amber-600 dark:text-amber-400">{sysAudioStatus}</span>
                )}
                <span className="w-full text-[10px] text-slate-400 leading-relaxed">System audio captures the meeting&apos;s audio (other speakers) alongside your mic. Dictation copies final transcripts to the clipboard.</span>
              </div>
            )}

            {/* Manual Input Bar */}
            <div className="p-4 border-t border-slate-100 dark:border-white/5 bg-slate-50 dark:bg-black/10">
              <div className="relative flex items-center">
                <input 
                  type="text"
                  value={manualInput}
                  onChange={e => setManualInput(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleInstantSend()}
                  placeholder="Type instructions mid-interview..."
                  className="w-full pl-4 pr-24 py-3 rounded-xl bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-slate-500/50 focus:border-slate-950 transition-all text-slate-950 dark:text-slate-100 placeholder-slate-400"
                />
                <div className="absolute right-2 flex items-center space-x-0.5">
                  <button
                    onClick={handleMergeText}
                    aria-label="Merge to context"
                    className="p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 rounded-lg transition-colors"
                    title="Merge to Context"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                  </button>
                  <button
                    onClick={handleInstantSend}
                    aria-label="Send instantly and get an answer"
                    className="p-1.5 text-slate-700 hover:bg-slate-800/5 rounded-lg transition-colors"
                    title="Instant Send"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
                  </button>
                </div>
              </div>
            </div>

            {/* GitHub context */}
            <div className="p-4 border-t border-slate-100 dark:border-white/5 bg-slate-50 dark:bg-black/10">
              <label className="text-[9px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest block mb-2">GitHub context</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={githubUsername}
                  onChange={e => setGithubUsername(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleIndexGithub()}
                  placeholder="GitHub username"
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-slate-500/50 text-slate-900 dark:text-slate-100 placeholder-slate-400"
                />
                <button
                  onClick={handleIndexGithub}
                  disabled={isIndexingGithub}
                  className="shrink-0 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                >
                  {isIndexingGithub ? 'Indexing…' : 'Index my repos'}
                </button>
              </div>
              {githubStatus && (
                <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">{githubStatus}</p>
              )}
            </div>

            {/* Mode switcher (F15) */}
            <div className="p-4 border-t border-slate-100 dark:border-white/5 bg-slate-50 dark:bg-black/10">
              <ModePicker
                modes={modes.length ? modes : [{ id: activeMode, name: activeModeName }]}
                value={activeMode}
                onChange={handleModeChange}
                token={token}
                onModesChange={setModes}
                compact
              />
            </div>

            {/* Live notes (F6) */}
            <LiveNotesPanel segments={segments} />

            {/* Screen understanding (F13) */}
            <VisionCapture
              token={token}
              sessionId={sessionId}
              screenContext={screenContextOn}
              onScreenContextChange={setScreenContextOn}
              onCapture={setScreenOcrText}
            />
          </div>
          
          {/* RIGHT COLUMN: Answers/Intelligence Engine */}
          <div className="lg:col-span-8 flex flex-col rounded-lg bg-white dark:bg-white/[0.03] border border-slate-200/60 dark:border-white/5 overflow-hidden h-full transition-colors duration-300">
            <div className="flex flex-wrap gap-4 items-center justify-between p-4 border-b border-slate-100 dark:border-white/5 bg-slate-50 dark:bg-black/10">
              <div className="flex items-center space-x-3.5">
                <h2 className="text-[10px] font-bold font-mono tracking-widest text-slate-900 dark:text-slate-200 uppercase flex items-center space-x-2">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" /></svg>
                  <span>Intelligence Engine</span>
                </h2>
                {fallbackWarning && (
                  <span className="text-[9px] font-mono bg-yellow-500/5 text-yellow-600 dark:text-yellow-400 px-2 py-0.5 rounded border border-yellow-500/10 font-medium animate-pulse">
                    Fallback: {fallbackWarning.split(' ').pop()}
                  </span>
                )}
              </div>
              
              <div className="flex flex-wrap items-center gap-4">
                {/* Custom Model Selector */}
                <div className="relative flex items-center bg-white dark:bg-[#0A0A0A]/40 rounded-xl border border-slate-200 dark:border-white/10 model-dropdown">
                  <span className="text-[9px] font-bold font-mono text-slate-400 dark:text-slate-500 pl-3 pr-1 py-1.5 uppercase tracking-wider select-none">Model:</span>
                  
                  <button 
                    onClick={() => setIsModelDropdownOpen(!isModelDropdownOpen)}
                    className="flex items-center justify-between min-w-[170px] px-2 py-1.5 text-xs text-slate-800 dark:text-slate-400 font-semibold hover:text-slate-900 dark:hover:text-slate-300 transition-colors focus:outline-none"
                  >
                    <span className="truncate">{getModelName(selectedModel)}</span>
                    <svg className={`w-3.5 h-3.5 ml-1 transition-transform ${isModelDropdownOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                  </button>
 
                  {isModelDropdownOpen && (
                    <div className="absolute top-full right-0 mt-1.5 w-full min-w-[220px] bg-white dark:bg-[#0A0A0A] border border-slate-200 dark:border-white/10 rounded-2xl shadow-xl overflow-hidden z-50">
                      <div className="py-1.5 max-h-60 overflow-y-auto">
                        {groupModelsByProvider(models).map(group => (
                          <div key={group.provider}>
                            <div className="px-4 pt-2 pb-1 text-[9px] font-bold font-mono uppercase tracking-widest text-slate-400 dark:text-slate-500">
                              {providerDisplayName(group.provider)}
                            </div>
                            {group.models.map(m => (
                              <button
                                key={m.id}
                                onClick={() => {
                                  setSelectedModel(m.id);
                                  setIsModelDropdownOpen(false);
                                }}
                                className={`w-full text-left px-4 py-2 text-xs transition-colors ${
                                  selectedModel === m.id
                                    ? 'bg-black/[0.04] text-slate-900 dark:text-slate-200 font-semibold border-l-2 border-slate-950'
                                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate">{m.name}</span>
                                  {hasConfiguredFlag && m.configured === false && (
                                    <span className="shrink-0 text-[9px] font-mono text-amber-600 dark:text-amber-400">key not set</span>
                                  )}
                                </div>
                              </button>
                            ))}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
 
                {/* Auto Answer Toggle */}
                <div className="flex flex-col items-start">
                  <label className="flex items-center cursor-pointer group select-none">
                    <span className="mr-2 text-[9px] font-bold font-mono text-slate-400 dark:text-slate-500 group-hover:text-slate-800 dark:group-hover:text-slate-300 transition-colors uppercase tracking-wider">Auto</span>
                    <div className="relative">
                      <input type="checkbox" className="sr-only" checked={autoAnswer} onChange={() => setAutoAnswer(!autoAnswer)} />
                      <div className={`block w-8 h-5 rounded-full transition-colors ${autoAnswer ? 'bg-slate-950' : 'bg-slate-200 dark:bg-slate-800'}`}></div>
                      <div className={`absolute left-1 top-1 bg-white w-3 h-3 rounded-full transition-transform ${autoAnswer ? 'translate-x-3' : 'translate-x-0'}`}></div>
                    </div>
                  </label>
                  {autoAnswer && autoAnswerHint && (
                    <span className="mt-1 text-[9px] font-mono text-slate-400 dark:text-slate-500">{autoAnswerHint}</span>
                  )}
                </div>
 
                {/* Answer style (Parakeet-style): length, tone, format — changeable mid-call, applies to the next answer. */}
                <div className="flex items-center gap-1.5" role="group" aria-label="Answer style">
                  <label className="sr-only" htmlFor="answer-length">Answer length</label>
                  <select
                    id="answer-length"
                    value={answerLength}
                    onChange={(e) => updateAnswerPref('answer_length', e.target.value as AnswerLength)}
                    title="Answer length"
                    className="px-2 py-1.5 rounded-xl bg-white dark:bg-[#0A0A0A]/40 border border-slate-200 dark:border-white/10 text-[11px] font-semibold text-slate-700 dark:text-slate-300 focus:outline-none cursor-pointer"
                  >
                    <option value="shorter">Shorter</option>
                    <option value="balanced">Balanced</option>
                    <option value="longer">Longer</option>
                  </select>
                  <label className="sr-only" htmlFor="answer-tone">Answer tone</label>
                  <select
                    id="answer-tone"
                    value={answerTone}
                    onChange={(e) => updateAnswerPref('answer_tone', e.target.value as AnswerTone)}
                    title="Answer tone"
                    className="px-2 py-1.5 rounded-xl bg-white dark:bg-[#0A0A0A]/40 border border-slate-200 dark:border-white/10 text-[11px] font-semibold text-slate-700 dark:text-slate-300 focus:outline-none cursor-pointer"
                  >
                    <option value="simple">Simple</option>
                    <option value="formal">Formal</option>
                    <option value="casual">Casual</option>
                  </select>
                  <label className="sr-only" htmlFor="answer-format">Answer format</label>
                  <select
                    id="answer-format"
                    value={answerFormat}
                    onChange={(e) => updateAnswerPref('answer_format', e.target.value as AnswerFormat)}
                    title="Answer format"
                    className="px-2 py-1.5 rounded-xl bg-white dark:bg-[#0A0A0A]/40 border border-slate-200 dark:border-white/10 text-[11px] font-semibold text-slate-700 dark:text-slate-300 focus:outline-none cursor-pointer"
                  >
                    <option value="script-bullets">Script + bullets</option>
                    <option value="script">Script only</option>
                    <option value="bullets">Bullets</option>
                  </select>
                </div>

                <button
                  onClick={() => generateAnswerWithContext()}
                  disabled={isGenerating || (segments.length === 0 && !currentInterim)}
                  aria-label="Get an answer"
                  className="px-5 py-2.5 rounded-full text-xs font-bold bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 hover:scale-[1.02] transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {t('copilot.answer')}
                </button>
              </div>
            </div>
 
            <div ref={answerScrollRef} className="flex-1 overflow-y-auto p-8 lg:p-12">
              {diagramPrompt && !isGenerating && (
                <p className="text-[11px] font-mono text-slate-900 dark:text-slate-200 bg-black/[0.04] border border-black/10 rounded-xl px-3 py-2 mb-4">
                  Diagram requested: {diagramPrompt}
                </p>
              )}
              {isGenerating ? (
                <div className="space-y-5 animate-pulse max-w-2xl">
                  <div className="h-4 bg-slate-200 dark:bg-white/[0.05] rounded w-3/4"></div>
                  <div className="h-4 bg-slate-200 dark:bg-white/[0.05] rounded w-full"></div>
                  <div className="h-4 bg-slate-200 dark:bg-white/[0.05] rounded w-5/6"></div>
                  <div className="h-4 bg-slate-200 dark:bg-white/[0.05] rounded w-1/2"></div>
                </div>
              ) : answer ? (
                <div className="max-w-none text-[15px] md:text-[16px] leading-relaxed text-slate-700 dark:text-slate-200">
                  <AnswerMarkdown content={answer} theme={theme} />
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center h-full text-slate-400 dark:text-slate-600 space-y-4">
                  <svg className="w-12 h-12 opacity-40 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" /></svg>
                  <p className="text-center font-medium">Ready to assist.<br/><span className="text-xs font-normal text-slate-500 mt-1 block">I will analyze the context and provide intelligent suggestions here.</span></p>
                </div>
              )}
            </div>
          </div>
        </main>
        )}
      </div>
    </div>
  );
}
