'use strict';

/**
 * InterviewOS desktop app — preload script.
 *
 * Runs with context isolation on. Exposes a minimal, safe API to the
 * renderer and nothing else: no Node.js access, no Electron internals.
 *
 * Surfaces (phase 1 + phase 2):
 *   config        backend URLs resolved by the main process
 *   version       app version
 *   window        window controls (minimise / close / hide)
 *   focusAskBox / onFocusAsk
 *   settings      get / set desktop settings (desktop-config.json)
 *   stealth       undetectable toggle + change events (F1)
 *   shortcuts     shortcut table get / remap (F19)
 *   capture       screen capture -> thumbnail + backend vision POST (F13)
 *   systemAudio   loopback audio capture, channel-tagged chunks (F4)
 *   dictation     clipboard dictation mode (F27)
 *   meeting       meeting-detected / meeting-ended banners (F23)
 *   phoneMirror   LAN phone pairing + visibility bridge (F28)
 *   mirrorGuard   mirrored-display warnings (F2, best-effort)
 *   loginItem     open-at-login toggle (F18)
 *   onCancel      cancel/stop shortcut event (F19)
 *
 * The web frontend (Copilot page) wires these up; until it does, every
 * surface is still callable from the DevTools console for testing.
 */

const { contextBridge, ipcRenderer } = require('electron');

// Backend URL resolved by the main process (env var, then
// desktop-config.json, then http://localhost:8000), plus the UI URL the
// renderer shell should load. The preload script cannot read env vars or
// the filesystem, so the main process answers a synchronous IPC query
// (see electron/main.js: 'desktop:get-config').
const config = ipcRenderer.sendSync('desktop:get-config');

function focusAskBox() {
  // Best-effort: move keyboard focus to the first visible text input /
  // textarea on the page (the Copilot ask box). Runs in the renderer, so
  // it works without any changes to the web frontend.
  const candidates = Array.from(
    document.querySelectorAll('textarea, input[type="text"], input:not([type]), input[type="search"]')
  ).filter((el) => {
    if (el.disabled || el.readOnly) return false;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden';
  });
  if (candidates.length > 0) {
    candidates[0].focus();
    return true;
  }
  return false;
}

ipcRenderer.on('desktop:focus-ask', () => {
  focusAskBox();
});

// ---------------------------------------------------------------------------
// System audio capture (F4) — runs in this renderer context.
// ---------------------------------------------------------------------------

const systemAudioListeners = new Set();
let sysAudioStream = null;
let sysAudioRecorder = null;
let sysAudioSourceId = null;

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function startSystemAudio(sourceId) {
  if (sysAudioRecorder) return { ok: false, error: 'system audio already capturing' };
  if (!sourceId) return { ok: false, error: 'a screen source id is required (see systemAudio.getSources)' };
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId } },
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId } },
    });
  } catch (err) {
    return { ok: false, error: `loopback capture failed: ${err.message || err}` };
  }
  // Chromium requires a video track alongside a desktop audio request;
  // stop it immediately — only the audio track is recorded.
  stream.getVideoTracks().forEach((track) => {
    try {
      track.stop();
    } catch (_err) {
      /* ignore */
    }
  });
  const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : 'audio/webm';
  const recorder = new MediaRecorder(stream, { mimeType });
  recorder.ondataavailable = (event) => {
    if (!event.data || event.data.size === 0) return;
    event.data
      .arrayBuffer()
      .then((buffer) => {
        const chunk = { channel: 'system', mimeType, data: arrayBufferToBase64(buffer) };
        systemAudioListeners.forEach((cb) => {
          try {
            cb(chunk);
          } catch (_err) {
            /* listener errors must not break capture */
          }
        });
        ipcRenderer.send('desktop:system-audio-chunk', chunk);
      })
      .catch(() => {});
  };
  recorder.onstop = () => {
    stream.getAudioTracks().forEach((track) => {
      try {
        track.stop();
      } catch (_err) {
        /* ignore */
      }
    });
  };
  try {
    recorder.start(250);
  } catch (err) {
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch (_err) {
        /* ignore */
      }
    });
    return { ok: false, error: `MediaRecorder failed: ${err.message || err}` };
  }
  sysAudioStream = stream;
  sysAudioRecorder = recorder;
  sysAudioSourceId = sourceId;
  ipcRenderer.send('desktop:system-audio-started', { sourceId });
  return { ok: true, mimeType };
}

function stopSystemAudio() {
  if (!sysAudioRecorder) return { ok: false, error: 'system audio not capturing' };
  try {
    sysAudioRecorder.stop();
  } catch (_err) {
    /* ignore */
  }
  if (sysAudioStream) {
    sysAudioStream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch (_err) {
        /* ignore */
      }
    });
  }
  sysAudioRecorder = null;
  sysAudioStream = null;
  sysAudioSourceId = null;
  ipcRenderer.send('desktop:system-audio-stopped', {});
  return { ok: true };
}

// Cancel/stop (F19): stop any in-progress capture when the shortcut fires.
ipcRenderer.on('desktop:cancel', () => {
  if (sysAudioRecorder) stopSystemAudio();
});

function onEvent(channel, callback) {
  if (typeof callback === 'function') ipcRenderer.on(channel, (_event, payload) => callback(payload));
}

contextBridge.exposeInMainWorld('interviewos', {
  /** Backend URLs resolved by the main process, plus the UI entry URL. */
  config: {
    apiUrl: config.apiUrl,
    wsUrl: config.wsUrl,
    uiUrl: config.uiUrl,
  },

  /** App version from package.json. */
  version: config.version,

  /** Window controls (the window is framed, so the OS title bar also
   *  closes/minimises it; these are the in-app equivalents). */
  window: {
    minimize: () => ipcRenderer.invoke('window-control', 'minimize'),
    close: () => ipcRenderer.invoke('window-control', 'close'),
    toggleVisibility: () => ipcRenderer.invoke('window-control', 'toggle-visibility'),
  },

  /**
   * Focus the ask / input box. Also triggered by the global shortcut
   * (Ctrl/Cmd+Alt+A). Returns true when an input was found and focused.
   */
  focusAskBox: () => focusAskBox(),

  /**
   * Register a callback for focus-ask events (e.g. so the web app can
   * focus its own ask box instead of the generic DOM lookup above).
   */
  onFocusAsk: (callback) => {
    if (typeof callback === 'function') {
      ipcRenderer.on('desktop:focus-ask', callback);
    }
  },

  /** Desktop settings (desktop-config.json). `set` takes a partial patch. */
  settings: {
    get: () => ipcRenderer.invoke('desktop:settings-get'),
    set: (patch) => ipcRenderer.invoke('desktop:settings-set', patch),
    onChanged: (callback) => onEvent('desktop:settings-changed', callback),
  },

  /** Stealth / undetectable (F1). */
  stealth: {
    get: () => ipcRenderer.invoke('desktop:stealth-get'),
    set: (patch) => ipcRenderer.invoke('desktop:stealth-set', patch),
    onChanged: (callback) => onEvent('desktop:undetectable-changed', callback),
  },

  /** Global shortcut table (F19). `set` takes { action: accelerator }. */
  shortcuts: {
    get: () => ipcRenderer.invoke('desktop:shortcuts-get'),
    set: (table) => ipcRenderer.invoke('desktop:shortcuts-set', table),
    onChanged: (callback) => onEvent('desktop:shortcuts-changed', callback),
  },

  /** Screen capture (F13). `captureScreen` accepts { sessionId, token, sendToBackend, sourceId, region }: sourceId picks a window (from listWindows) instead of the primary screen, region crops in captured-image pixels. */
  capture: {
    captureScreen: (opts) => ipcRenderer.invoke('desktop:capture-screen', opts || {}),
    listSources: () => ipcRenderer.invoke('desktop:capture-list-sources'),
    listWindows: () => ipcRenderer.invoke('desktop:capture-list-windows'),
    onCaptureResult: (callback) => onEvent('desktop:capture-result', callback),
  },

  /** System / loopback audio (F4). */
  systemAudio: {
    getSources: () => ipcRenderer.invoke('desktop:system-audio-sources'),
    start: (sourceId) => startSystemAudio(sourceId),
    stop: () => stopSystemAudio(),
    isCapturing: () => sysAudioRecorder !== null,
    /**
     * Chunks arrive as { channel: 'system', mimeType, data } (base64).
     * The web app forwards them over the /audio WebSocket as JSON text
     * frames: {"type":"audio-chunk","channel":"system","mimeType","data"}
     * (see desktop/README.md for the agreed wire format).
     */
    onChunk: (callback) => {
      if (typeof callback === 'function') systemAudioListeners.add(callback);
    },
  },

  /** Dictation mode (F27): final transcripts -> clipboard, with optional auto-paste into the focused app. */
  dictation: {
    getEnabled: () => ipcRenderer.invoke('desktop:dictation-get'),
    setEnabled: (enabled) => ipcRenderer.invoke('desktop:dictation-set', enabled),
    appendText: (text) => ipcRenderer.invoke('desktop:dictation-append', text),
    writeText: (text) => ipcRenderer.invoke('desktop:dictation-write', text),
    clear: () => ipcRenderer.invoke('desktop:dictation-clear'),
    getText: () => ipcRenderer.invoke('desktop:dictation-get-text'),
    /** autoPaste: set/get the flag; pasteNow pastes the clipboard once. getAutoPaste also reports the last paste attempt. */
    setAutoPaste: (autoPaste) => ipcRenderer.invoke('desktop:dictation-autopaste-set', autoPaste),
    getAutoPaste: () => ipcRenderer.invoke('desktop:dictation-autopaste-get'),
    pasteNow: () => ipcRenderer.invoke('desktop:dictation-paste-now'),
    onChanged: (callback) => onEvent('desktop:dictation-changed', callback),
  },

  /** Meeting detection banners (F23). */
  meeting: {
    onDetected: (callback) => onEvent('desktop:meeting-detected', callback),
    onEnded: (callback) => onEvent('desktop:meeting-ended', callback),
    onAutoStart: (callback) => onEvent('desktop:auto-start-listening', callback),
  },

  /** Phone mirror (F28). */
  phoneMirror: {
    getState: () => ipcRenderer.invoke('desktop:phone-mirror-get-state'),
    getPairing: () => ipcRenderer.invoke('desktop:phone-mirror-get-pairing'),
    setEnabled: (enabled) => ipcRenderer.invoke('desktop:phone-mirror-set-enabled', enabled),
    /** Push the latest answer text so the phone page can show it. */
    setLatestAnswer: (text, sessionId) =>
      ipcRenderer.send('desktop:phone-mirror-latest-answer', { text, sessionId }),
  },

  /** Mirror guard (F2, best-effort heuristic). */
  mirrorGuard: {
    getState: () => ipcRenderer.invoke('desktop:mirror-guard-get-state'),
    onDetected: (callback) => onEvent('desktop:mirror-detected', callback),
    onCleared: (callback) => onEvent('desktop:mirror-cleared', callback),
  },

  /** Open at login (F18). */
  loginItem: {
    get: () => ipcRenderer.invoke('desktop:login-item-get'),
    set: (openAtLogin) => ipcRenderer.invoke('desktop:login-item-set', openAtLogin),
  },

  /** Cancel/stop shortcut (F19): stop the current answer / capture. */
  onCancel: (callback) => onEvent('desktop:cancel', callback),
});
