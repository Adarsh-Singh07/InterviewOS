'use strict';

/**
 * Screen capture (F13, desktop half).
 *
 * `desktop:capture-screen` (IPC): the renderer asks, the main process
 * captures the current screen and
 *   1. returns a downscaled thumbnail data URL to the renderer, and
 *   2. POSTs the full image to the backend vision endpoint
 *      `POST {apiUrl}/api/v1/stream/vision` with the current session
 *      id, so the backend can OCR / answer questions about the screen.
 *
 * The vision endpoint is the backend batch's F13 item — if it does not
 * exist yet (or the backend is unreachable) the POST fails gracefully:
 * the capture still succeeds and the thumbnail is still returned, with
 * the vision error reported in the result instead of throwing.
 *
 * Selective-crop capture is a later increment: this is a full-screen
 * capture of the primary display. See README.
 *
 * Window capture IS supported: `desktopCapturer.getSources` returns
 * `window` sources too, so `captureScreen` accepts `sourceId` to
 * capture a specific window instead of the primary screen, and
 * `region` ({x, y, width, height}, in captured-image pixels) to crop
 * the result. `listWindowSources()` / `listCaptureSources()` expose
 * the pickers. Window capture needs the same Screen Recording
 * permission on macOS; on some Linux compositors window thumbnails
 * may come back empty, in which case capture returns ok:false with a
 * clear error instead of a blank image.
 *
 * Capture uses `desktopCapturer.getSources({ types: ['screen'] })`,
 * which returns a thumbnail NativeImage per display — no extra window
 * or getUserMedia dance is needed for a still image.
 */

const { desktopCapturer } = require('electron');

const THUMBNAIL_MAX_WIDTH = 640;
const FULL_MAX_WIDTH = 1920;
const FULL_MAX_HEIGHT = 1080;
const VISION_TIMEOUT_MS = 30000;

/**
 * POST the captured image to the backend vision endpoint.
 * Returns { attempted, status, body } — never throws.
 */
async function postToVision(apiUrl, { sessionId, imageBase64, token }) {
  const url = `${String(apiUrl).replace(/\/+$/, '')}/api/v1/stream/vision`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VISION_TIMEOUT_MS);
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        session_id: sessionId || null,
        image_base64: imageBase64,
        mime_type: 'image/png',
        source: 'desktop-capture',
      }),
      signal: controller.signal,
    });
    const text = await res.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch (_err) {
      body = { raw: text.slice(0, 500) };
    }
    return { attempted: true, status: res.status, ok: res.ok, body };
  } catch (err) {
    return { attempted: true, status: 0, ok: false, body: { error: err.message } };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Capture a screen or a window.
 *
 * @param {object} opts
 * @param {string} opts.apiUrl    backend base URL (for the vision POST)
 * @param {string} [opts.sessionId] current InterviewOS session id
 * @param {string} [opts.token]   user JWT, forwarded as Bearer if given
 * @param {boolean} [opts.sendToBackend=true] set false to skip the vision POST
 * @param {string} [opts.sourceId] desktopCapturer source id (from
 *   listCaptureSources); default is the primary screen. Window ids
 *   look like `window:<id>:<pid>`, screen ids like `screen:<id>:<n>`.
 * @param {object} [opts.region] crop { x, y, width, height } in
 *   captured-image pixels (scale from the thumbnail you displayed).
 *   Out-of-bounds values are clamped; a region with no overlap fails.
 * @returns {Promise<object>} { ok, thumbnailDataUrl, width, height,
 *   displayId, sourceId, sourceKind ('screen'|'window'), region,
 *   vision } — ok:false with `error` when nothing could be captured.
 */
async function captureScreen({ apiUrl, sessionId, token, sendToBackend = true, sourceId, region }) {
  let sources;
  try {
    sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: FULL_MAX_WIDTH, height: FULL_MAX_HEIGHT },
    });
  } catch (err) {
    return { ok: false, error: `desktopCapturer failed: ${err.message}` };
  }
  if (!sources || sources.length === 0) {
    return { ok: false, error: 'No screen source available (Screen Recording permission may be missing).' };
  }
  let source = null;
  if (sourceId) {
    source = sources.find((s) => s.id === sourceId) || null;
    if (!source) {
      return { ok: false, error: `No capture source with id ${sourceId} (it may have closed).` };
    }
  } else {
    // Default: primary screen (first screen source), as before.
    source = sources.find((s) => s.id.startsWith('screen:')) || sources[0];
  }
  let fullImage = source.thumbnail;
  if (!fullImage || fullImage.isEmpty()) {
    return {
      ok: false,
      error: `Captured image for "${source.name || source.id}" is empty (the window may have closed, or Screen Recording permission is missing).`,
    };
  }

  // Optional region crop, in captured-image pixels.
  let appliedRegion = null;
  if (region) {
    const size = fullImage.getSize();
    const x = Math.max(0, Math.floor(Number(region.x) || 0));
    const y = Math.max(0, Math.floor(Number(region.y) || 0));
    const width = Math.min(Math.floor(Number(region.width) || 0), size.width - x);
    const height = Math.min(Math.floor(Number(region.height) || 0), size.height - y);
    if (width <= 0 || height <= 0) {
      return { ok: false, error: `Crop region ${JSON.stringify(region)} does not overlap the ${size.width}x${size.height} capture.` };
    }
    fullImage = fullImage.crop({ x, y, width, height });
    if (!fullImage || fullImage.isEmpty()) {
      return { ok: false, error: 'Cropped image is empty.' };
    }
    appliedRegion = { x, y, width, height };
  }

  const fullPng = fullImage.toPNG();
  const fullBase64 = fullPng.toString('base64');

  // Downscaled thumbnail for the renderer (cheap to send over IPC).
  const thumb = fullImage.resize({
    width: Math.min(fullImage.getSize().width, THUMBNAIL_MAX_WIDTH),
  });
  const thumbnailDataUrl = thumb.toDataURL();

  let vision = { attempted: false, status: 0, ok: false, body: null };
  if (sendToBackend && apiUrl) {
    vision = await postToVision(apiUrl, { sessionId, imageBase64: fullBase64, token });
    if (!vision.ok) {
      console.warn(
        `[desktop] Vision POST ${vision.status || 'failed'} — thumbnail still returned. ` +
          `The backend vision endpoint may not exist yet (backend batch, F13).`
      );
    }
  }

  const size = fullImage.getSize();
  return {
    ok: true,
    thumbnailDataUrl,
    width: size.width,
    height: size.height,
    displayId: source.display_id || null,
    displayName: source.name || null,
    sourceId: source.id,
    sourceKind: source.id.startsWith('window:') ? 'window' : 'screen',
    region: appliedRegion,
    vision,
  };
}

/** List the available screen sources (for a future display picker). */
async function listScreenSources() {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 320, height: 180 },
  });
  return sources.map((s) => ({
    id: s.id,
    kind: 'screen',
    name: s.name,
    displayId: s.display_id || null,
    thumbnailDataUrl: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : null,
  }));
}

/** List the available window sources (for the window-capture picker). */
async function listWindowSources() {
  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 320, height: 180 },
  });
  return sources.map((s) => ({
    id: s.id,
    kind: 'window',
    name: s.name,
    displayId: s.display_id || null,
    thumbnailDataUrl: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : null,
  }));
}

/** List screens and windows together, each tagged with `kind`. */
async function listCaptureSources() {
  const [screens, windows] = await Promise.all([listScreenSources(), listWindowSources()]);
  return [...screens, ...windows];
}

module.exports = { captureScreen, listScreenSources, listWindowSources, listCaptureSources, postToVision };
