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
 * Capture the primary screen.
 *
 * @param {object} opts
 * @param {string} opts.apiUrl    backend base URL (for the vision POST)
 * @param {string} [opts.sessionId] current InterviewOS session id
 * @param {string} [opts.token]   user JWT, forwarded as Bearer if given
 * @param {boolean} [opts.sendToBackend=true] set false to skip the vision POST
 * @returns {Promise<object>} { ok, thumbnailDataUrl, width, height,
 *   displayId, vision } — ok:false with `error` when no screen source
 *   could be captured at all.
 */
async function captureScreen({ apiUrl, sessionId, token, sendToBackend = true }) {
  let sources;
  try {
    sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: FULL_MAX_WIDTH, height: FULL_MAX_HEIGHT },
    });
  } catch (err) {
    return { ok: false, error: `desktopCapturer failed: ${err.message}` };
  }
  if (!sources || sources.length === 0) {
    return { ok: false, error: 'No screen source available (Screen Recording permission may be missing).' };
  }
  // First source is the primary display in practice; sources carry a
  // display_id the caller can use to pick a different display later.
  const source = sources[0];
  const fullImage = source.thumbnail;
  if (!fullImage || fullImage.isEmpty()) {
    return { ok: false, error: 'Captured screen image is empty.' };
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
    name: s.name,
    displayId: s.display_id || null,
    thumbnailDataUrl: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : null,
  }));
}

module.exports = { captureScreen, listScreenSources, postToVision };
