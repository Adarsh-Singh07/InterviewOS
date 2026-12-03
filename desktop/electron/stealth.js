'use strict';

/**
 * Stealth / undetectable behaviour (F1).
 *
 * What this does:
 *   - Content protection on the overlay window
 *     (`setContentProtection(true)`), re-applied every time the window
 *     is shown — protection can be dropped by the OS when a window is
 *     hidden and reshown, so re-applying on `show` is the point.
 *   - macOS: hide/show the Dock icon (`app.dock.hide()` /
 *     `app.dock.show()`) while undetectable is on.
 *   - Windows: the taskbar entry is skipped via
 *     `win.setSkipTaskbar(true)` (applied in window.js). This app
 *     creates no tray icon of its own, so there is no tray icon to
 *     hide; the `stealth.hideTray` setting is accepted and stored for
 *     a future tray icon, and is a no-op beyond skip-taskbar today.
 *
 * What it does not do: it does not hide the app from the OS itself
 * (task manager, window list, accessibility tools) and it is not a
 * security boundary. See desktop/README.md for the honest limits.
 */

function applyDockVisibility(app, settings) {
  if (process.platform !== 'darwin') return false;
  if (!app.dock || typeof app.dock.hide !== 'function') return false;
  const hide = Boolean(settings.stealth && settings.stealth.undetectable && settings.stealth.hideDock);
  try {
    if (hide) app.dock.hide();
    else app.dock.show();
    return true;
  } catch (err) {
    console.warn(`[desktop] Could not ${hide ? 'hide' : 'show'} Dock icon: ${err.message}`);
    return false;
  }
}

/**
 * Apply the stealth settings to an overlay window. Call once at window
 * creation and again whenever the settings change. The `show` listener
 * re-applies content protection on every show, which is the part that
 * actually matters at runtime.
 */
function applyStealthToWindow(app, win, settings) {
  const undetectable = Boolean(settings.stealth && settings.stealth.undetectable);
  try {
    // Content protection stays on for the overlay even when
    // undetectable is off — it is the base behaviour from phase 1.
    // The toggle controls the Dock/tray visibility, not protection.
    win.setContentProtection(true);
  } catch (err) {
    console.warn(`[desktop] setContentProtection failed: ${err.message}`);
  }
  if (!win._stealthShowListenerAttached) {
    win.on('show', () => {
      try {
        win.setContentProtection(true);
      } catch (err) {
        console.warn(`[desktop] setContentProtection on show failed: ${err.message}`);
      }
    });
    win._stealthShowListenerAttached = true;
  }
  if (undetectable) {
    applyDockVisibility(app, settings);
  } else if (process.platform === 'darwin' && app.dock && typeof app.dock.show === 'function') {
    // Undetectable off: behave like a normal app — Dock icon visible.
    try {
      app.dock.show();
    } catch (err) {
      console.warn(`[desktop] Could not show Dock icon: ${err.message}`);
    }
  }
  return undetectable;
}

module.exports = { applyStealthToWindow, applyDockVisibility };
