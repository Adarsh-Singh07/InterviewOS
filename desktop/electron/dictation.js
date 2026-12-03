'use strict';

/**
 * Dictation mode (F27).
 *
 * When enabled, final transcript text is written to the system
 * clipboard instead of only being shown in the transcript: the user
 * dictates, the text lands on the clipboard, and they paste it
 * wherever they need it with Ctrl/Cmd+V.
 *
 * The web app owns transcription (the existing `/audio` WebSocket +
 * Deepgram path). It calls `window.interviewos.dictation.appendText`
 * with each final segment; the main process appends it to an internal
 * buffer and writes the whole buffer to the clipboard, so the clipboard
 * always holds the full dictated text so far.
 *
 * `autoPaste` (settings flag, default off): after each clipboard
 * write, the main process also simulates a paste keystroke in the
 * currently focused app, so the text lands without a manual Ctrl+V.
 * No native module is involved — the paste is a small OS helper
 * spawned per paste, and each platform has its own honest limits:
 *   - macOS: `osascript` + System Events `keystroke "v" using command
 *     down`. Requires the app to hold Accessibility permission
 *     (System Settings → Privacy & Security → Accessibility); without
 *     it the paste fails with a clear error and the clipboard text is
 *     still there for a manual paste.
 *   - Windows: PowerShell `SendKeys.SendWait('^v')` (System.Windows.
 *     Forms). Works in most apps; some elevated / secure-input windows
 *     ignore synthetic keys.
 *   - Linux: `xdotool key ctrl+v`. Requires xdotool to be installed;
 *     if it is missing the paste fails with a clear error.
 * The paste always goes to whichever app currently has keyboard focus
 * — focus the target app first. If the overlay itself is focused, the
 * text is pasted into the overlay's focused input instead. A failed
 * paste never fails the dictation append: the clipboard write already
 * succeeded, and the failure is reported in `lastPaste` / the append
 * result so the UI can say "copied, paste with Ctrl+V".
 */

const { clipboard } = require('electron');
const { execFile } = require('child_process');

const SEPARATOR = ' ';

/**
 * Simulate Ctrl/Cmd+V in the foreground app. Resolves (never rejects)
 * with { ok, method, error? }.
 */
function pasteIntoForegroundApp() {
  return new Promise((resolve) => {
    const done = (err, method) => {
      if (err) resolve({ ok: false, method, error: String((err && err.message) || err) });
      else resolve({ ok: true, method });
    };
    if (process.platform === 'darwin') {
      execFile(
        'osascript',
        ['-e', 'tell application "System Events" to keystroke "v" using command down'],
        { timeout: 10000 },
        (err) => done(err, 'osascript')
      );
    } else if (process.platform === 'win32') {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('^v')",
        ],
        { timeout: 10000 },
        (err) => done(err, 'powershell-sendkeys')
      );
    } else {
      execFile('xdotool', ['key', 'ctrl+v'], { timeout: 10000 }, (err) => {
        if (err && err.code === 'ENOENT') {
          resolve({
            ok: false,
            method: 'xdotool',
            error: 'xdotool is not installed (install it to enable auto-paste on Linux)',
          });
        } else done(err, 'xdotool');
      });
    }
  });
}

class Dictation {
  constructor({ autoPaste = false } = {}) {
    this.enabled = false;
    this.buffer = '';
    this.autoPaste = Boolean(autoPaste);
    this.lastPaste = null; // { ok, method, error?, at } of the last paste attempt
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) this.buffer = '';
    return this.enabled;
  }

  isEnabled() {
    return this.enabled;
  }

  setAutoPaste(autoPaste) {
    this.autoPaste = Boolean(autoPaste);
    return this.autoPaste;
  }

  isAutoPaste() {
    return this.autoPaste;
  }

  getLastPaste() {
    return this.lastPaste;
  }

  /** Paste the current clipboard into the foreground app (manual trigger). */
  async pasteNow() {
    const result = await pasteIntoForegroundApp();
    this.lastPaste = { ...result, at: new Date().toISOString() };
    return this.lastPaste;
  }

  async _afterClipboardWrite() {
    if (!this.autoPaste) return null;
    const result = await pasteIntoForegroundApp();
    this.lastPaste = { ...result, at: new Date().toISOString() };
    return this.lastPaste;
  }

  /**
   * Append final transcript text and write the full buffer to the
   * clipboard. With autoPaste on, also pastes into the foreground app.
   * Returns { ok, length, autoPaste } — autoPaste is null when the
   * flag is off, otherwise the paste attempt result. ok:false when
   * dictation is off, so the caller can ignore segments instead of
   * failing. A failed paste never makes the append fail.
   */
  async appendText(text) {
    if (!this.enabled) return { ok: false, reason: 'dictation disabled', length: this.buffer.length, autoPaste: null };
    const clean = String(text || '').trim();
    if (!clean) return { ok: true, length: this.buffer.length, autoPaste: null };
    this.buffer = this.buffer ? this.buffer + SEPARATOR + clean : clean;
    try {
      clipboard.writeText(this.buffer);
    } catch (err) {
      return { ok: false, reason: `clipboard write failed: ${err.message}`, length: this.buffer.length, autoPaste: null };
    }
    const paste = await this._afterClipboardWrite();
    return { ok: true, length: this.buffer.length, autoPaste: paste };
  }

  /** Replace the whole buffer (used when the UI owns accumulation). */
  async writeText(text) {
    if (!this.enabled) return { ok: false, reason: 'dictation disabled', length: this.buffer.length, autoPaste: null };
    this.buffer = String(text || '');
    try {
      clipboard.writeText(this.buffer);
    } catch (err) {
      return { ok: false, reason: `clipboard write failed: ${err.message}`, length: this.buffer.length, autoPaste: null };
    }
    const paste = await this._afterClipboardWrite();
    return { ok: true, length: this.buffer.length, autoPaste: paste };
  }

  clear() {
    this.buffer = '';
    return { ok: true, length: 0 };
  }

  getText() {
    return this.buffer;
  }
}

module.exports = { Dictation, pasteIntoForegroundApp };
