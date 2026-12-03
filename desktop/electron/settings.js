'use strict';

/**
 * Desktop settings store (phase 2).
 *
 * Settings live in `desktop-config.json`. Read precedence:
 *   1. the user-data directory (Electron `app.getPath('userData')`)
 *   2. `desktop-config.json` next to the app (desktop/ during dev)
 * Writes always go to the user-data copy, so a shipped example file is
 * never overwritten. Unknown keys are preserved on save.
 *
 * The file is JSON the user may edit by hand, so loading is defensive:
 * an unreadable or malformed file logs a warning and falls back to
 * defaults instead of crashing the app.
 *
 * Sections (see desktop-config.example.json for a full example):
 *   apiUrl            backend URL override (env var still wins — see config.js)
 *   stealth           undetectable toggle + Dock/tray hiding (F1)
 *   shortcuts         action -> accelerator table (F19)
 *   dictation         dictation mode flags (F27)
 *   meetingDetection  meeting-window polling (F23)
 *   phoneMirror       LAN phone-mirror server (F28)
 *   mirrorGuard       mirrored-display guard (F2, best-effort)
 *   loginItem         open at login (F18)
 *   systemAudio       system-audio capture flags (F4)
 */

const fs = require('fs');
const path = require('path');

const CONFIG_FILE_NAME = 'desktop-config.json';

const DEFAULT_SETTINGS = Object.freeze({
  apiUrl: null,
  stealth: Object.freeze({
    // Master undetectable switch. When true, content protection is
    // enforced, the Dock icon is hidden on macOS, and the taskbar entry
    // is skipped. When false, the app behaves like a normal windowed
    // app (still frameless + always-on-top).
    undetectable: true,
    // macOS only: hide the app from the Dock while undetectable.
    hideDock: true,
    // Windows only: hide from the taskbar tray area while undetectable.
    // The app creates a tray icon ONLY when this is false
    // (see stealth.js: applyTrayVisibility); with the default true no
    // tray icon exists at all, and flipping the flag destroys /
    // creates the icon live. There is no Electron API to hide another
    // app's tray icons — owning the icon's existence is the whole
    // implementation.
    hideTray: true,
  }),
  shortcuts: Object.freeze({
    'toggle-visibility': 'CommandOrControl+Alt+I',
    'focus-ask': 'CommandOrControl+Alt+A',
    'capture-screen': 'CommandOrControl+Alt+S',
    'cancel-stop': 'CommandOrControl+Alt+X',
    'toggle-dictation': 'CommandOrControl+Alt+D',
  }),
  dictation: Object.freeze({
    enabled: false,
    // When true, after every clipboard write the main process also
    // simulates a paste keystroke (Cmd/Ctrl+V) in the focused app,
    // via an OS helper (osascript on macOS, PowerShell SendKeys on
    // Windows, xdotool on Linux — see dictation.js for the limits).
    // Focus the target app first; a failed paste never fails the
    // append, and the clipboard text is still there for manual paste.
    autoPaste: false,
  }),
  meetingDetection: Object.freeze({
    enabled: true,
    pollIntervalMs: 5000,
    // When true, a detected meeting also fires
    // `desktop:auto-start-listening` so the UI can start listening
    // without a tap. Default off: starting capture is always the
    // user's explicit choice unless they opt in.
    autoStartListening: false,
  }),
  phoneMirror: Object.freeze({
    enabled: false,
    port: 8931,
  }),
  mirrorGuard: Object.freeze({
    enabled: true,
    // 'warn' = show a banner in the renderer only.
    // 'hide' = also hide the overlay while a mirrored display is seen.
    mode: 'warn',
  }),
  loginItem: Object.freeze({
    openAtLogin: false,
  }),
  systemAudio: Object.freeze({
    // System-audio capture is started on demand from the UI
    // (window.interviewos.systemAudio.start) once the user grants
    // Screen Recording permission. This flag only records whether the
    // feature is enabled at all; it does not auto-start capture.
    enabled: true,
  }),
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Deep-merge `overrides` onto a fresh copy of the defaults. */
function mergeSettings(overrides) {
  const merged = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  if (!isPlainObject(overrides)) return merged;
  for (const [key, value] of Object.entries(overrides)) {
    if (key === 'apiUrl') {
      if (typeof value === 'string' && value.trim() !== '') merged.apiUrl = value.trim();
      continue;
    }
    if (isPlainObject(value) && isPlainObject(merged[key])) {
      Object.assign(merged[key], value);
      continue;
    }
    // Unknown top-level keys are kept verbatim so a hand-edited file
    // never loses data on save.
    merged[key] = value;
  }
  return merged;
}

function readJsonFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    console.warn(`[desktop] Ignoring unreadable settings at ${filePath}: ${err.message}`);
    return null;
  }
}

/**
 * Load the effective settings. The user-data file wins over the
 * app-directory file; both are merged over the defaults.
 */
function loadSettings(app) {
  const fromAppDir = readJsonFile(path.join(__dirname, '..', CONFIG_FILE_NAME)) || {};
  let fromUserData = {};
  try {
    fromUserData = readJsonFile(path.join(app.getPath('userData'), CONFIG_FILE_NAME)) || {};
  } catch (err) {
    console.warn(`[desktop] Could not read user-data settings: ${err.message}`);
  }
  // App-dir values are the base, user-data values override per key.
  const combined = {};
  for (const key of new Set([...Object.keys(fromAppDir), ...Object.keys(fromUserData)])) {
    if (isPlainObject(fromAppDir[key]) && isPlainObject(fromUserData[key])) {
      combined[key] = { ...fromAppDir[key], ...fromUserData[key] };
    } else if (fromUserData[key] !== undefined) {
      combined[key] = fromUserData[key];
    } else {
      combined[key] = fromAppDir[key];
    }
  }
  return mergeSettings(combined);
}

function getSettingsPath(app) {
  return path.join(app.getPath('userData'), CONFIG_FILE_NAME);
}

/**
 * Persist a partial settings patch (deep-merged per section) to the
 * user-data copy and return the new effective settings.
 */
function saveSettings(app, patch) {
  if (!isPlainObject(patch)) throw new Error('settings patch must be an object');
  const filePath = getSettingsPath(app);
  const existing = readJsonFile(filePath) || {};
  const next = JSON.parse(JSON.stringify(existing));
  for (const [key, value] of Object.entries(patch)) {
    if (isPlainObject(value) && isPlainObject(next[key])) {
      Object.assign(next[key], value);
    } else {
      next[key] = value;
    }
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return loadSettings(app);
}

module.exports = {
  CONFIG_FILE_NAME,
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  getSettingsPath,
  mergeSettings,
};
