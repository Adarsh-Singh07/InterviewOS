'use strict';

/**
 * Global shortcuts (F19).
 *
 * A shortcut table lives in the desktop settings (`shortcuts` section
 * of desktop-config.json): action -> accelerator. It is read at
 * startup; the settings page (or the settings IPC channel) can change
 * a binding, which unregisters everything and re-registers from the
 * table.
 *
 * Registration is guarded and never crashes the app: an invalid or
 * already-taken accelerator logs a warning and falls back to the
 * built-in default for that action (and retries that default once).
 * A failed default is reported, not retried — the app keeps running
 * without that shortcut.
 *
 * Actions:
 *   toggle-visibility  show / hide the overlay
 *   focus-ask          show the overlay and focus the ask / input box
 *   capture-screen     capture the screen (F13) and send it to the renderer
 *   cancel-stop        stop the current answer / capture / dictation (renderer event)
 *   toggle-dictation   toggle dictation mode (F27)
 */

const { globalShortcut } = require('electron');

const DEFAULT_SHORTCUTS = Object.freeze({
  'toggle-visibility': 'CommandOrControl+Alt+I',
  'focus-ask': 'CommandOrControl+Alt+A',
  'capture-screen': 'CommandOrControl+Alt+S',
  'cancel-stop': 'CommandOrControl+Alt+X',
  'toggle-dictation': 'CommandOrControl+Alt+D',
});

// Action -> handler key in the `handlers` object passed to registerGlobalShortcuts.
const ACTION_HANDLERS = Object.freeze({
  'toggle-visibility': 'onToggleVisibility',
  'focus-ask': 'onFocusAskBox',
  'capture-screen': 'onCaptureScreen',
  'cancel-stop': 'onCancelStop',
  'toggle-dictation': 'onToggleDictation',
});

function registerOne(accelerator, handler, label) {
  try {
    const ok = globalShortcut.register(accelerator, handler);
    if (!ok) {
      console.warn(
        `[desktop] Global shortcut ${accelerator} (${label}) could not be registered — it may already be in use.`
      );
    }
    return ok;
  } catch (err) {
    console.warn(`[desktop] Failed to register global shortcut ${accelerator} (${label}): ${err.message}`);
    return false;
  }
}

/**
 * Register every action in the table.
 *
 * @param {object} shortcuts  action -> accelerator (from settings; may be partial)
 * @param {object} handlers   action-handler functions, keyed as in ACTION_HANDLERS
 * @returns {object} action -> { accelerator, registered, fellBack }
 */
function registerGlobalShortcuts(shortcuts, handlers) {
  const result = {};
  const table = { ...DEFAULT_SHORTCUTS, ...(shortcuts || {}) };
  for (const [action, handlerKey] of Object.entries(ACTION_HANDLERS)) {
    const handler = handlers[handlerKey];
    if (typeof handler !== 'function') {
      result[action] = { accelerator: table[action], registered: false, fellBack: false };
      continue;
    }
    const wanted = table[action];
    let registered = registerOne(wanted, handler, action);
    let fellBack = false;
    if (!registered && wanted !== DEFAULT_SHORTCUTS[action]) {
      console.warn(
        `[desktop] Shortcut for ${action}: falling back to default ${DEFAULT_SHORTCUTS[action]} (wanted ${wanted}).`
      );
      registered = registerOne(DEFAULT_SHORTCUTS[action], handler, `${action} (default)`);
      fellBack = registered;
    }
    result[action] = {
      accelerator: fellBack ? DEFAULT_SHORTCUTS[action] : wanted,
      registered,
      fellBack,
    };
  }
  return result;
}

/** Re-read the table and re-register (used after a remap via IPC). */
function reregisterGlobalShortcuts(shortcuts, handlers) {
  globalShortcut.unregisterAll();
  return registerGlobalShortcuts(shortcuts, handlers);
}

function unregisterGlobalShortcuts() {
  globalShortcut.unregisterAll();
}

module.exports = {
  registerGlobalShortcuts,
  reregisterGlobalShortcuts,
  unregisterGlobalShortcuts,
  DEFAULT_SHORTCUTS,
  ACTION_HANDLERS,
};
