'use strict';

/**
 * InterviewOS desktop app — main process entry.
 *
 * Orchestrates the pieces in this directory:
 *   config.js          — backend + UI URL resolution
 *   settings.js        — desktop-config.json store (all feature flags)
 *   window.js          — frameless always-on-top overlay window
 *   stealth.js         — undetectable toggle, Dock hiding, protection re-apply (F1)
 *   shortcuts.js       — settings-driven global shortcut table (F19)
 *   capture.js         — screen capture + backend vision POST (F13)
 *   systemAudio.js     — loopback source listing (capture runs in preload) (F4)
 *   dictation.js       — clipboard dictation mode (F27)
 *   meetingDetector.js — meeting-window polling + banners (F23)
 *   phoneMirror.js     — LAN phone-mirror server + QR pairing (F28)
 *   mirrorGuard.js     — mirrored-display heuristic (F2, best-effort)
 *   loginItem.js       — open at login (F18)
 *   protocol.js        — app:// scheme serving the bundled frontend
 *   preload.js         — safe renderer bridge (contextBridge)
 *
 * No code signing, no auto-updater, no analytics/telemetry.
 */

const { app, BrowserWindow, ipcMain } = require('electron');
const { resolveApiUrl, toWsUrl, resolveUiUrl, resolveFrontendDir } = require('./config');
const { loadSettings, saveSettings } = require('./settings');
const { createOverlayWindow } = require('./window');
const { applyStealthToWindow } = require('./stealth');
const { registerAppProtocol } = require('./protocol');
const {
  registerGlobalShortcuts,
  reregisterGlobalShortcuts,
  unregisterGlobalShortcuts,
} = require('./shortcuts');
const { captureScreen, listScreenSources } = require('./capture');
const { getSystemAudioSources } = require('./systemAudio');
const { Dictation } = require('./dictation');
const { MeetingDetector } = require('./meetingDetector');
const { PhoneMirror } = require('./phoneMirror');
const { MirrorGuard } = require('./mirrorGuard');
const { applyLoginItem, getLoginItem } = require('./loginItem');

// Dev mode: running unpackaged (`electron .`) loads the Vite dev server.
// Packaged builds load the bundled frontend copy (see the `build` script).
const isDev = !app.isPackaged;

let apiUrl = null;
let wsUrl = null;
let uiUrl = null;
let mainWindow = null;
let settings = null;
let dictation = null;
let meetingDetector = null;
let phoneMirror = null;
let mirrorGuard = null;
let mirrorHiddenByGuard = false;

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function broadcastSettingsChanged() {
  sendToRenderer('desktop:settings-changed', settings);
}

function toggleVisibility() {
  if (!mainWindow) return;
  if (mainWindow.isVisible()) {
    mainWindow.hide();
  } else {
    mirrorHiddenByGuard = false; // manual toggle always wins over the guard
    mainWindow.show();
    mainWindow.focus();
  }
}

function focusAskBox() {
  if (!mainWindow) return;
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
  // The preload script listens for this and moves keyboard focus to the
  // ask / input box in the renderer.
  mainWindow.webContents.send('desktop:focus-ask');
}

async function captureAndSendToRenderer(opts) {
  const result = await captureScreen({
    apiUrl,
    sessionId: opts && opts.sessionId,
    token: opts && opts.token,
    sendToBackend: opts && opts.sendToBackend !== false,
  });
  sendToRenderer('desktop:capture-result', result);
  return result;
}

function cancelStop() {
  // Tell the renderer to stop the answer stream / listening. The
  // preload also stops its system audio capture on this event.
  // (Meeting detection keeps polling — cancel stops the current
  // activity, it does not disable detection.)
  sendToRenderer('desktop:cancel', {});
}

function toggleDictation() {
  const enabled = dictation.setEnabled(!dictation.isEnabled());
  settings = saveSettings(app, { dictation: { enabled } });
  sendToRenderer('desktop:dictation-changed', { enabled });
  broadcastSettingsChanged();
  return enabled;
}

function openMainWindow() {
  mainWindow = createOverlayWindow();
  applyStealthToWindow(app, mainWindow, settings);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpc() {
  // Renderer config query: the preload script cannot read env vars or the
  // filesystem, so the main process hands the resolved config over IPC.
  ipcMain.on('desktop:get-config', (event) => {
    event.returnValue = { apiUrl, wsUrl, uiUrl, version: app.getVersion() };
  });

  // Window controls from the renderer (via preload bridge).
  ipcMain.handle('window-control', (_event, action) => {
    if (!mainWindow) return false;
    switch (action) {
      case 'minimize':
        mainWindow.minimize();
        return true;
      case 'close':
        mainWindow.close();
        return true;
      case 'toggle-visibility':
        toggleVisibility();
        return true;
      default:
        console.warn(`[desktop] Unknown window-control action: ${action}`);
        return false;
    }
  });

  // Settings (whole store, partial patches).
  ipcMain.handle('desktop:settings-get', () => settings);
  ipcMain.handle('desktop:settings-set', (_event, patch) => {
    settings = saveSettings(app, patch || {});
    if (mainWindow) applyStealthToWindow(app, mainWindow, settings);
    applyLoginItem(app, settings.loginItem.openAtLogin);
    broadcastSettingsChanged();
    return settings;
  });

  // Stealth (F1).
  ipcMain.handle('desktop:stealth-get', () => settings.stealth);
  ipcMain.handle('desktop:stealth-set', (_event, patch) => {
    settings = saveSettings(app, { stealth: patch || {} });
    if (mainWindow) applyStealthToWindow(app, mainWindow, settings);
    sendToRenderer('desktop:undetectable-changed', settings.stealth);
    broadcastSettingsChanged();
    return settings.stealth;
  });

  // Shortcuts (F19).
  ipcMain.handle('desktop:shortcuts-get', () => settings.shortcuts);
  ipcMain.handle('desktop:shortcuts-set', (_event, table) => {
    settings = saveSettings(app, { shortcuts: table || {} });
    const registered = reregisterGlobalShortcuts(settings.shortcuts, shortcutHandlers());
    sendToRenderer('desktop:shortcuts-changed', { shortcuts: settings.shortcuts, registered });
    broadcastSettingsChanged();
    return { shortcuts: settings.shortcuts, registered };
  });

  // Screen capture (F13).
  ipcMain.handle('desktop:capture-screen', (_event, opts) => captureScreen({
    apiUrl,
    sessionId: opts && opts.sessionId,
    token: opts && opts.token,
    sendToBackend: !opts || opts.sendToBackend !== false,
  }));
  ipcMain.handle('desktop:capture-list-sources', () => listScreenSources());

  // System audio sources (F4). Capture itself runs in the preload;
  // chunks arrive here only as status notifications.
  ipcMain.handle('desktop:system-audio-sources', () => getSystemAudioSources());
  ipcMain.on('desktop:system-audio-chunk', (_event, chunk) => {
    // Chunks are delivered in-page by the preload; the main process
    // only logs that the path is live (no audio data is logged).
    if (chunk && chunk.channel === 'system') {
      // Keep the phone mirror's latest-answer path untouched; nothing to do.
    }
  });
  ipcMain.on('desktop:system-audio-started', (_event, info) => {
    console.log(`[desktop] System audio capture started (source ${info && info.sourceId})`);
  });
  ipcMain.on('desktop:system-audio-stopped', () => {
    console.log('[desktop] System audio capture stopped');
  });

  // Dictation (F27).
  ipcMain.handle('desktop:dictation-get', () => ({ enabled: dictation.isEnabled() }));
  ipcMain.handle('desktop:dictation-set', (_event, enabled) => {
    const next = dictation.setEnabled(Boolean(enabled));
    settings = saveSettings(app, { dictation: { enabled: next } });
    sendToRenderer('desktop:dictation-changed', { enabled: next });
    return { enabled: next };
  });
  ipcMain.handle('desktop:dictation-append', (_event, text) => dictation.appendText(text));
  ipcMain.handle('desktop:dictation-write', (_event, text) => dictation.writeText(text));
  ipcMain.handle('desktop:dictation-clear', () => dictation.clear());
  ipcMain.handle('desktop:dictation-get-text', () => ({ text: dictation.getText() }));

  // Phone mirror (F28).
  ipcMain.handle('desktop:phone-mirror-get-state', () => (phoneMirror ? phoneMirror.getState() : { running: false }));
  ipcMain.handle('desktop:phone-mirror-get-pairing', () => {
    if (!phoneMirror) return { running: false, pairingUrl: null, qrSvg: null };
    return {
      running: phoneMirror.running,
      pairingUrl: phoneMirror.getPairingUrl(),
      qrSvg: phoneMirror.getPairingQrSvg(),
    };
  });
  ipcMain.handle('desktop:phone-mirror-set-enabled', async (_event, enabled) => {
    settings = saveSettings(app, { phoneMirror: { enabled: Boolean(enabled) } });
    if (phoneMirror) {
      if (enabled) await phoneMirror.start();
      else await phoneMirror.stop();
    }
    broadcastSettingsChanged();
    return phoneMirror ? phoneMirror.getState() : { running: false };
  });
  ipcMain.on('desktop:phone-mirror-latest-answer', (_event, payload) => {
    if (phoneMirror && payload) phoneMirror.setLatestAnswer(payload.text, payload.sessionId);
  });

  // Mirror guard (F2).
  ipcMain.handle('desktop:mirror-guard-get-state', () => ({
    enabled: Boolean(settings.mirrorGuard && settings.mirrorGuard.enabled),
    mode: settings.mirrorGuard ? settings.mirrorGuard.mode : 'warn',
    mirrored: mirrorGuard ? mirrorGuard.isMirrored() : false,
  }));

  // Open at login (F18).
  ipcMain.handle('desktop:login-item-get', () => getLoginItem(app));
  ipcMain.handle('desktop:login-item-set', (_event, openAtLogin) => {
    const result = applyLoginItem(app, Boolean(openAtLogin));
    settings = saveSettings(app, { loginItem: { openAtLogin: result.openAtLogin } });
    broadcastSettingsChanged();
    return result;
  });
}

function shortcutHandlers() {
  return {
    onToggleVisibility: toggleVisibility,
    onFocusAskBox: focusAskBox,
    onCaptureScreen: () => captureAndSendToRenderer({}),
    onCancelStop: cancelStop,
    onToggleDictation: toggleDictation,
  };
}

app.whenReady().then(async () => {
  settings = loadSettings(app);
  apiUrl = resolveApiUrl(app);
  wsUrl = toWsUrl(apiUrl);
  uiUrl = resolveUiUrl(isDev);
  console.log(`[desktop] InterviewOS desktop ${app.getVersion()} — backend: ${apiUrl} — ui: ${uiUrl}`);

  // Serve the bundled frontend over app:// in production (no-op in dev,
  // where the Vite server serves the UI).
  const frontendDir = resolveFrontendDir(isDev);
  if (frontendDir) registerAppProtocol(frontendDir);

  dictation = new Dictation();
  dictation.setEnabled(Boolean(settings.dictation && settings.dictation.enabled));

  openMainWindow();
  registerIpc();

  const registered = registerGlobalShortcuts(settings.shortcuts, shortcutHandlers());
  for (const [action, info] of Object.entries(registered)) {
    console.log(
      `[desktop] Shortcut ${action} (${info.accelerator}): ` +
        `${info.registered ? 'registered' : 'FAILED'}${info.fellBack ? ' (fell back to default)' : ''}`
    );
  }

  // Open at login (F18): apply the stored preference at startup.
  const login = applyLoginItem(app, Boolean(settings.loginItem && settings.loginItem.openAtLogin));
  if (!login.ok && settings.loginItem.openAtLogin) {
    console.warn(`[desktop] open-at-login could not be applied: ${login.error}`);
  }

  // Meeting detection (F23).
  if (settings.meetingDetection && settings.meetingDetection.enabled) {
    meetingDetector = new MeetingDetector({
      pollIntervalMs: settings.meetingDetection.pollIntervalMs,
      autoStartListening: settings.meetingDetection.autoStartListening,
      onDetected: (meeting) => sendToRenderer('desktop:meeting-detected', meeting),
      onEnded: (meeting) => sendToRenderer('desktop:meeting-ended', meeting),
      onAutoStart: (meeting) => sendToRenderer('desktop:auto-start-listening', meeting),
    });
    meetingDetector.start();
  }

  // Mirror guard (F2, best-effort).
  if (settings.mirrorGuard && settings.mirrorGuard.enabled) {
    mirrorGuard = new MirrorGuard({
      onMirrored: () => {
        sendToRenderer('desktop:mirror-detected', { mirrored: true });
        if (settings.mirrorGuard.mode === 'hide' && mainWindow && mainWindow.isVisible()) {
          mirrorHiddenByGuard = true;
          mainWindow.hide();
        }
      },
      onMirrorCleared: () => {
        sendToRenderer('desktop:mirror-cleared', { mirrored: false });
        mirrorHiddenByGuard = false;
      },
    });
    mirrorGuard.start();
  }

  // Phone mirror (F28). Off by default.
  if (settings.phoneMirror && settings.phoneMirror.enabled) {
    phoneMirror = new PhoneMirror({
      port: settings.phoneMirror.port,
      onToggleVisibility: toggleVisibility,
      isOverlayVisible: () => (mainWindow ? mainWindow.isVisible() : false),
    });
    await phoneMirror.start();
  } else {
    // Still construct it so the renderer can query pairing info and
    // enable it later without a restart.
    phoneMirror = new PhoneMirror({
      port: settings.phoneMirror ? settings.phoneMirror.port : 8931,
      onToggleVisibility: toggleVisibility,
      isOverlayVisible: () => (mainWindow ? mainWindow.isVisible() : false),
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openMainWindow();
  });
});

app.on('window-all-closed', () => {
  // Overlay app: quit when the window is closed (same behaviour on macOS).
  app.quit();
});

app.on('will-quit', async () => {
  unregisterGlobalShortcuts();
  if (meetingDetector) meetingDetector.stop();
  if (mirrorGuard) mirrorGuard.stop();
  if (phoneMirror) await phoneMirror.stop();
});
