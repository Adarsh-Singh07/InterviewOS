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
 * `autoPaste` (settings flag) is accepted and stored, but typing the
 * text into the foreground app is NOT implemented: synthesising
 * keystrokes needs a native key sender, which this app deliberately
 * does not ship. Clipboard + manual paste is the mechanism; see README.
 */

const { clipboard } = require('electron');

const SEPARATOR = ' ';

class Dictation {
  constructor() {
    this.enabled = false;
    this.buffer = '';
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) this.buffer = '';
    return this.enabled;
  }

  isEnabled() {
    return this.enabled;
  }

  /**
   * Append final transcript text and write the full buffer to the
   * clipboard. Returns { ok, length } — ok:false when dictation is
   * off, so the caller can ignore segments instead of failing.
   */
  appendText(text) {
    if (!this.enabled) return { ok: false, reason: 'dictation disabled', length: this.buffer.length };
    const clean = String(text || '').trim();
    if (!clean) return { ok: true, length: this.buffer.length };
    this.buffer = this.buffer ? this.buffer + SEPARATOR + clean : clean;
    try {
      clipboard.writeText(this.buffer);
    } catch (err) {
      return { ok: false, reason: `clipboard write failed: ${err.message}`, length: this.buffer.length };
    }
    return { ok: true, length: this.buffer.length };
  }

  /** Replace the whole buffer (used when the UI owns accumulation). */
  writeText(text) {
    if (!this.enabled) return { ok: false, reason: 'dictation disabled', length: this.buffer.length };
    this.buffer = String(text || '');
    try {
      clipboard.writeText(this.buffer);
    } catch (err) {
      return { ok: false, reason: `clipboard write failed: ${err.message}`, length: this.buffer.length };
    }
    return { ok: true, length: this.buffer.length };
  }

  clear() {
    this.buffer = '';
    return { ok: true, length: 0 };
  }

  getText() {
    return this.buffer;
  }
}

module.exports = { Dictation };
