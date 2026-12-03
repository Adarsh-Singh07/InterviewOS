'use strict';

/**
 * Meeting detection (F23, desktop half).
 *
 * Polls the OS window list via `desktopCapturer.getSources({ types:
 * ['window'] })` on an interval and matches window titles against
 * known meeting apps (Zoom, Google Meet, Microsoft Teams). When a
 * meeting window appears, the main process sends
 * `desktop:meeting-detected` to the renderer; when it disappears,
 * `desktop:meeting-ended`.
 *
 * Auto-start is behind a settings flag and defaults OFF: when
 * `autoStartListening` is true, detection also fires
 * `desktop:auto-start-listening` so the UI can start listening
 * without a tap. By default the banner is an offer, not an action —
 * starting capture is always the user's explicit choice unless they
 * opt in.
 *
 * Limits: title matching is a heuristic. A browser tab titled
 * "Zoom Meeting" matches; a meeting in a tab with an unrelated title
 * does not. This does not read calendar events (F25) and does not
 * track mute / screen-share state. The reference implementation's
 * native process signals are out of scope — no native modules.
 */

const { desktopCapturer } = require('electron');

// app name -> title keywords (lowercase, substring match).
const MEETING_APPS = [
  { app: 'Zoom', keywords: ['zoom meeting', 'zoom webinar', 'zoom'] },
  { app: 'Google Meet', keywords: ['google meet', 'meet.google.com', 'meet - '] },
  { app: 'Microsoft Teams', keywords: ['microsoft teams', 'teams meeting', '| microsoft teams'] },
];

function matchMeetingTitle(title) {
  if (!title) return null;
  const lower = String(title).toLowerCase();
  for (const entry of MEETING_APPS) {
    for (const keyword of entry.keywords) {
      if (lower.includes(keyword)) return { app: entry.app, title: String(title) };
    }
  }
  return null;
}

class MeetingDetector {
  constructor({ onDetected, onEnded, onAutoStart, pollIntervalMs = 5000, autoStartListening = false }) {
    this.onDetected = onDetected;
    this.onEnded = onEnded;
    this.onAutoStart = onAutoStart;
    this.pollIntervalMs = pollIntervalMs;
    this.autoStartListening = Boolean(autoStartListening);
    this.timer = null;
    this.current = null; // { app, title } while a meeting window is visible
    this.running = false;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.poll();
    this.timer = setInterval(() => this.poll(), this.pollIntervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.current) {
      const ended = this.current;
      this.current = null;
      if (typeof this.onEnded === 'function') this.onEnded(ended);
    }
  }

  async poll() {
    let sources;
    try {
      sources = await desktopCapturer.getSources({ types: ['window'] });
    } catch (err) {
      console.warn(`[desktop] Meeting detection poll failed: ${err.message}`);
      return;
    }
    let found = null;
    for (const source of sources) {
      found = matchMeetingTitle(source.name);
      if (found) break;
    }
    if (found && !this.current) {
      this.current = found;
      if (typeof this.onDetected === 'function') this.onDetected(found);
      if (this.autoStartListening && typeof this.onAutoStart === 'function') {
        this.onAutoStart(found);
      }
    } else if (!found && this.current) {
      const ended = this.current;
      this.current = null;
      if (typeof this.onEnded === 'function') this.onEnded(ended);
    } else if (found && this.current && found.app !== this.current.app) {
      // Meeting app changed (e.g. Zoom ended, Teams started).
      const ended = this.current;
      this.current = found;
      if (typeof this.onEnded === 'function') this.onEnded(ended);
      if (typeof this.onDetected === 'function') this.onDetected(found);
    }
  }
}

module.exports = { MeetingDetector, matchMeetingTitle, MEETING_APPS };
