'use strict';

/**
 * Overlay window for the InterviewOS desktop app.
 *
 * Frameless, always-on-top, hidden from screen capture / sharing via
 * content protection, and skipped from the taskbar where the platform
 * supports it. The window loads the renderer shell (renderer/index.html),
 * which bootstraps the actual UI (Vite dev server in dev, bundled
 * frontend in production).
 *
 * Content protection hides the window from *most* screen-capture paths;
 * it is not a guarantee against all capture methods — see
 * desktop/README.md.
 */

const path = require('path');
const { BrowserWindow } = require('electron');

function createOverlayWindow() {
  const win = new BrowserWindow({
    width: 420,
    height: 640,
    frame: false,
    alwaysOnTop: true,
    resizable: true,
    movable: true,
    minimizable: true,
    maximizable: false,
    fullscreenable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // Stealth: hide the window from screen capture / screen sharing on
  // platforms that support it. Best-effort, not a guarantee. The
  // protection is re-applied on every `show` (see stealth.js) because
  // the OS can drop it when a window is hidden and reshown.
  win.setContentProtection(true);
  win.on('show', () => {
    try {
      win.setContentProtection(true);
    } catch (err) {
      console.warn(`[desktop] setContentProtection on show failed: ${err.message}`);
    }
  });

  // Keep the overlay out of the taskbar / Dock where supported.
  if (typeof win.setSkipTaskbar === 'function') {
    win.setSkipTaskbar(true);
  }

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());

  return win;
}

module.exports = { createOverlayWindow };
