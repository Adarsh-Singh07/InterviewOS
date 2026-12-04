'use strict';

/**
 * Backend + UI URL resolution for the InterviewOS desktop app.
 *
 * Backend URL precedence:
 *   1. INTERVIEWOS_API_URL environment variable
 *   2. desktop-config.json in the Electron user data directory
 *   3. desktop-config.json next to the app (desktop/ during dev)
 *   4. https://interviewos-backend-uk7p.onrender.com (live Render backend)
 *
 * The default is the live backend so the packaged app works out of the
 * box with no local backend. Do NOT point the default at the Vercel
 * frontend (interviewos.adarshsingh.in): it serves the SPA, so login
 * POSTs to it fail with 405. Local development still overrides the
 * URL with the env var or a desktop-config.json pointing at
 * http://localhost:8000.
 *
 * Note: the web frontend bakes VITE_API_URL / VITE_WS_URL in at build
 * time, so the value resolved here is passed to the renderer through
 * the preload bridge (window.interviewos.config) — and the frontend
 * reads that bridge value first (see frontend/src/config.ts), so the
 * backend is switchable without a rebuild.
 */

const fs = require('fs');
const path = require('path');
const { loadSettings } = require('./settings');

const DEFAULT_API_URL = 'https://interviewos-backend-uk7p.onrender.com';
const DEV_UI_URL = 'http://localhost:5173';

function resolveApiUrl(app) {
  if (process.env.INTERVIEWOS_API_URL && process.env.INTERVIEWOS_API_URL.trim() !== '') {
    return process.env.INTERVIEWOS_API_URL.trim();
  }
  // Settings store: user-data desktop-config.json wins over the
  // app-directory copy; both are merged over defaults (see settings.js).
  try {
    const settings = loadSettings(app);
    if (settings.apiUrl) return settings.apiUrl;
  } catch (err) {
    console.warn(`[desktop] Could not load settings for apiUrl: ${err.message}`);
  }
  return DEFAULT_API_URL;
}

function toWsUrl(apiUrl) {
  if (apiUrl.startsWith('https://')) return 'wss://' + apiUrl.slice('https://'.length);
  if (apiUrl.startsWith('http://')) return 'ws://' + apiUrl.slice('http://'.length);
  return apiUrl;
}

/**
 * Where the bundled frontend lives on disk (production). Prefers the
 * copy packaged with the app (desktop/frontend-dist), falling back to
 * the worktree's frontend/dist when running from a checkout.
 * Returns null in dev, where the Vite dev server serves the UI instead.
 */
function resolveFrontendDir(isDev) {
  if (isDev) return null;
  const bundled = path.join(__dirname, '..', 'frontend-dist');
  if (fs.existsSync(path.join(bundled, 'index.html'))) return bundled;
  return path.join(__dirname, '..', '..', 'frontend', 'dist');
}

/**
 * Where the renderer shell should navigate to load the UI.
 * Dev (unpackaged): the Vite dev server. Packaged: the bundled frontend
 * served over the custom `app://` protocol (see electron/protocol.js —
 * plain file:// breaks Vite's absolute asset paths).
 */
function resolveUiUrl(isDev) {
  if (isDev) return DEV_UI_URL;
  return 'app://index.html';
}

module.exports = {
  resolveApiUrl,
  toWsUrl,
  resolveUiUrl,
  resolveFrontendDir,
  DEFAULT_API_URL,
  DEV_UI_URL,
};
