'use strict';

/**
 * System / loopback audio (F4, desktop half).
 *
 * How it works:
 *   1. Main process: `desktop:get-system-audio-sources` returns the
 *      screen sources `desktopCapturer` sees. Each one is a loopback
 *      audio source (the audio playing on that display).
 *   2. Renderer (preload): `window.interviewos.systemAudio.start(sourceId)`
 *      calls `getUserMedia` with `chromeMediaSource: 'desktop'` and
 *      records the audio track with MediaRecorder. Chromium requires a
 *      video track alongside a desktop audio request, so the video
 *      track is requested and stopped immediately — only audio is kept.
 *   3. Chunks are delivered to the web app in-page via
 *      `window.interviewos.systemAudio.onChunk(cb)` as
 *      `{ channel: 'system', mimeType, data }` (base64), and the web
 *      app forwards them over the existing `/audio` WebSocket.
 *
 * Wire format agreed with the backend batch (documented in README):
 * the `/audio` WebSocket today accepts raw binary `audio/webm` frames
 * for the MIC. System-audio chunks are sent as JSON text frames on the
 * SAME socket so the backend can tell them apart without a second
 * connection:
 *
 *   {"type":"audio-chunk","channel":"system","mimeType":"audio/webm","data":"<base64>"}
 *
 * The mic path is unchanged (raw binary frames, channel implied
 * `mic`). The backend batch must accept JSON frames on `/audio` and
 * route by `channel` (F4/F3 backend work); until it does, the desktop
 * still captures and hands the chunks to the UI, and the UI can hold
 * them or drop them — the mic-only path keeps working.
 *
 * OS permission steps and limits are in desktop/README.md.
 * macOS needs Screen Recording permission; without it
 * `getSources` returns nothing and capture fails with a clear error.
 */

const { desktopCapturer } = require('electron');

/** Screen sources usable as loopback audio sources. */
async function getSystemAudioSources() {
  const sources = await desktopCapturer.getSources({ types: ['screen'] });
  return sources.map((s) => ({
    id: s.id,
    name: s.name,
    displayId: s.display_id || null,
  }));
}

module.exports = { getSystemAudioSources };
