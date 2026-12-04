'use strict';

/**
 * Stealth / undetectable behaviour (F1).
 *
 * What this does:
 *   - Content protection on the window, following the undetectable
 *     toggle (`setContentProtection(undetectable)`), re-applied every
 *     time the window is shown while undetectable is on — protection
 *     can be dropped by the OS when a window is hidden and reshown,
 *     so re-applying on `show` is the point. When undetectable is
 *     off, protection is explicitly disabled.
 *   - macOS: hide/show the Dock icon (`app.dock.hide()` /
 *     `app.dock.show()`) while undetectable is on.
 *   - Taskbar: the overlay window skips the taskbar via
 *     `win.setSkipTaskbar(true)` (applied in window.js).
 *   - Tray: the app creates a system-tray icon ONLY when
 *     `stealth.hideTray` is false. With the default (`hideTray: true`)
 *     no tray icon exists at all, so "hiding" it means never creating
 *     it — destroying the icon when the setting flips to true is the
 *     real hide. There is no Electron API to hide another app's tray
 *     icons, and no API to hide a tray icon other than destroying the
 *     `Tray` instance the app itself owns, so this is the complete
 *     honest implementation: the setting controls whether the app has
 *     a tray presence, with a Show/Hide + Quit menu while it exists.
 *
 * What it does not do: it does not hide the app from the OS itself
 * (task manager, window list, accessibility tools) and it is not a
 * security boundary. See desktop/README.md for the honest limits.
 */

const { Tray, Menu, nativeImage } = require('electron');
const { buildTrayIconPng } = require('./trayIcon');

let tray = null;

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
 * Create the tray icon when `stealth.hideTray` is false; destroy it
 * when true. Returns true when a tray icon is present afterwards.
 * `actions` is optional: { onToggleVisibility, onQuit } for the menu.
 */
function applyTrayVisibility(app, win, settings, actions) {
  const hideTray = settings.stealth ? settings.stealth.hideTray !== false : true;
  if (hideTray) {
    destroyTray();
    return false;
  }
  if (tray) return true;
  try {
    const image = nativeImage.createFromBuffer(buildTrayIconPng());
    tray = new Tray(image);
    tray.setToolTip('InterviewOS');
    const rebuildMenu = () => {
      const visible = win && !win.isDestroyed() ? win.isVisible() : false;
      tray.setContextMenu(
        Menu.buildFromTemplate([
          {
            label: visible ? 'Hide overlay' : 'Show overlay',
            click: () => {
              if (actions && typeof actions.onToggleVisibility === 'function') {
                actions.onToggleVisibility();
              }
              // Refresh the label after the toggle lands.
              setTimeout(rebuildMenu, 50);
            },
          },
          { type: 'separator' },
          {
            label: 'Quit InterviewOS',
            click: () => {
              if (actions && typeof actions.onQuit === 'function') actions.onQuit();
              else if (app && typeof app.quit === 'function') app.quit();
            },
          },
        ])
      );
    };
    rebuildMenu();
    tray.on('click', () => {
      if (actions && typeof actions.onToggleVisibility === 'function') {
        actions.onToggleVisibility();
        setTimeout(rebuildMenu, 50);
      }
    });
    return true;
  } catch (err) {
    console.warn(`[desktop] Could not create tray icon: ${err.message}`);
    tray = null;
    return false;
  }
}

function destroyTray() {
  if (!tray) return false;
  try {
    tray.destroy();
  } catch (err) {
    console.warn(`[desktop] Could not destroy tray icon: ${err.message}`);
  }
  tray = null;
  return true;
}

function hasTray() {
  return tray !== null;
}

/**
 * Apply the stealth settings to an overlay window. Call once at window
 * creation and again whenever the settings change. The `show` listener
 * re-applies content protection on every show, which is the part that
 * actually matters at runtime. `actions` (optional) wires the tray
 * menu: { onToggleVisibility, onQuit }.
 */
function applyStealthToWindow(app, win, settings, actions) {
  const undetectable = Boolean(settings.stealth && settings.stealth.undetectable);
  // Content protection follows the undetectable toggle exactly: on
  // when stealth is on, OFF when it is off. Previously this was forced
  // on unconditionally, which hid the window from screen sharing even
  // for users who never asked for stealth. On Windows this maps to
  // SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE): screenshots and
  // most screen-sharing (Teams/Zoom/OBS display capture) show the
  // window black on Win10 2004+, but it is not a guarantee against
  // kernel-level capture — see desktop/README.md.
  try {
    win.setContentProtection(undetectable);
  } catch (err) {
    console.warn(`[desktop] setContentProtection failed: ${err.message}`);
  }
  if (!win._stealthShowListenerAttached) {
    win.on('show', () => {
      // Re-apply on show only while undetectable is on — the OS can
      // drop protection when a window is hidden and reshown.
      if (win._stealthUndetectable) {
        try {
          win.setContentProtection(true);
        } catch (err) {
          console.warn(`[desktop] setContentProtection on show failed: ${err.message}`);
        }
      }
    });
    win._stealthShowListenerAttached = true;
  }
  win._stealthUndetectable = undetectable;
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
  // Tray presence follows hideTray regardless of undetectable: the
  // setting is the switch, and the default (true) creates no icon.
  applyTrayVisibility(app, win, settings, actions);
  return undetectable;
}

module.exports = { applyStealthToWindow, applyDockVisibility, applyTrayVisibility, destroyTray, hasTray };
