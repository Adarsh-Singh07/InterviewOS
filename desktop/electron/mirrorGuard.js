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
 * also hidden until the mirror clears.
 *
 * Honest limits (see README): this is a heuristic, not a guarantee.
 * Electron exposes no mirror flag, so a mirror that the OS reports as
 * two distinct displays with different bounds will NOT be detected,
 * and two genuinely separate displays that happen to share bounds
 * (e.g. stacked virtual displays) can false-positive. A manual
 * Toggle Visibility press always wins over the guard.
 *
 * Foreign-window capture exclusion is NOT attempted here: no Electron
 * API covers it, and native modules are forbidden. That half of F2 is
 * a permanent gap.
 */

const { screen } = require('electron');

function displaysAreMirrored(displays) {
  const seen = new Map();
  for (const display of displays) {
    const bounds = display.bounds || {};
    const key = `${bounds.x},${bounds.y},${bounds.width}x${bounds.height}`;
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
  }

  check() {
    let displays = [];
    try {
      displays = screen.getAllDisplays();
    } catch (err) {
      console.warn(`[desktop] Mirror guard could not list displays: ${err.message}`);
      return { mirrored: false, displays: [] };
    }
    const result = displaysAreMirrored(displays);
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
    screen.on('display-added', () => this.check());
    screen.on('display-removed', () => this.check());
    screen.on('display-metrics-changed', () => this.check());
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isMirrored() {
    return this.mirrored;
  }
}

module.exports = { MirrorGuard, displaysAreMirrored };
