'use strict';

/**
 * Mirror guard (F2, best-effort only).
 *
 * Detects a mirrored / duplicated display arrangement using Electron's
 * `screen` module: two displays reporting identical bounds (same
 * position and size) are very likely the same image shown twice — the
 * classic projector / TV mirror setup. When detected, the main process
 * sends `desktop:mirror-detected` to the renderer so it can show a
 * warning banner; with `mirrorGuard.mode === 'hide'` the overlay is
 * also hidden until the mirror clears (and re-shown on clear — see
 * main.js, which owns the window).
 *
 * Honest limits (see README): this is a heuristic, not a guarantee.
 * Electron exposes no mirror flag, so a mirror that the OS reports as
 * two distinct displays with different bounds will NOT be detected.
 * Two defences against false positives are built in, and neither
 * removes the risk entirely:
 *   - the bounds key includes the display scale factor, so two
 *     displays that share geometry but run at different DPI (e.g. a
 *     Retina laptop panel and an external display at the same logical
 *     size) do NOT count as mirrored;
 *   - a display that reports identical bounds AND scale factor to
 *     another can still be a genuine separate display (stacked
 *     virtual displays, some docking stations), so a detection is a
 *     warning, never proof.
 * A manual Toggle Visibility press always wins over the guard.
 *
 * Foreign-window capture exclusion is NOT attempted here: no Electron
 * API covers it, and native modules are forbidden. That half of F2 is
 * a permanent gap.
 */

const { screen } = require('electron');

function displayKey(display) {
  const bounds = display.bounds || {};
  const scale = display.scaleFactor || 1;
  return `${bounds.x},${bounds.y},${bounds.width}x${bounds.height}@${scale}`;
}

function displaysAreMirrored(displays) {
  const seen = new Map();
  for (const display of displays) {
    const key = displayKey(display);
    if (seen.has(key)) {
      return { mirrored: true, displays: [seen.get(key), display] };
    }
    seen.set(key, display);
  }
  return { mirrored: false, displays: [] };
}

class MirrorGuard {
  /**
   * @param {object} opts
   * @param {function} opts.onMirrored      called with { displays } when a mirror appears
   * @param {function} opts.onMirrorCleared called when the mirror arrangement goes away
   * @param {number} [opts.pollIntervalMs=10000]
   */
  constructor({ onMirrored, onMirrorCleared, pollIntervalMs = 10000 }) {
    this.onMirrored = onMirrored;
    this.onMirrorCleared = onMirrorCleared;
    this.pollIntervalMs = pollIntervalMs;
    this.timer = null;
    this.mirrored = false;
    this.running = false;
    this.lastError = null;
    // Bound listeners, so stop() can actually remove them. (Previously
    // stop() only cleared the timer and the screen listeners leaked:
    // every restart added three more.)
    this._onDisplayChanged = () => this.check();
  }

  check() {
    let displays = [];
    try {
      displays = screen.getAllDisplays();
    } catch (err) {
      // Do NOT report "not mirrored" on an error: the previous state
      // is the honest answer, and the caller gets the error.
      this.lastError = err.message;
      console.warn(`[desktop] Mirror guard could not list displays: ${err.message}`);
      return { mirrored: this.mirrored, displays: [], displayCount: 0, error: err.message };
    }
    this.lastError = null;
    const result = displaysAreMirrored(displays);
    result.displayCount = displays.length;
    if (result.mirrored && !this.mirrored) {
      this.mirrored = true;
      if (typeof this.onMirrored === 'function') this.onMirrored(result);
    } else if (!result.mirrored && this.mirrored) {
      this.mirrored = false;
      if (typeof this.onMirrorCleared === 'function') this.onMirrorCleared();
    }
    return result;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.check();
    this.timer = setInterval(() => this.check(), this.pollIntervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
    screen.on('display-added', this._onDisplayChanged);
    screen.on('display-removed', this._onDisplayChanged);
    screen.on('display-metrics-changed', this._onDisplayChanged);
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (typeof screen.removeListener === 'function') {
      screen.removeListener('display-added', this._onDisplayChanged);
      screen.removeListener('display-removed', this._onDisplayChanged);
      screen.removeListener('display-metrics-changed', this._onDisplayChanged);
    }
  }

  isMirrored() {
    return this.mirrored;
  }

  getState() {
    return { mirrored: this.mirrored, running: this.running, lastError: this.lastError };
  }
}

module.exports = { MirrorGuard, displaysAreMirrored, displayKey };
