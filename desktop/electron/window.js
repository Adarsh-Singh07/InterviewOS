'use strict';

/**
 * Main window for the InterviewOS desktop app.
 *
 * A NORMAL framed window: native title bar with minimise / maximise /
 * close, a taskbar entry, movable and resizable, closable with the X
 * or Alt+F4, and quitting fully exits the app. It never opens
 * fullscreen or maximised, and it never traps the user: the OS chrome
 * is always there, even if the web UI inside fails to load (the
 * renderer shell also has its own Close button — see
 * renderer/index.html).
 *
 * Stealth (hide from screen capture / sharing) is OPT-IN, via
 * settings.stealth.undetectable, and is OFF by default. When it is on,
 * content protection is applied (see stealth.js); when it is off, the
 * window behaves like any ordinary app window. The window is
 * deliberately NOT always-on-top by default: the user can still choose
 * to keep it visible during a call, but it never covers the screen
 * uninvited.
 *
 * Content protection hides the window from *most* screen-capture
 * paths; it is not a guarantee against all capture methods — see
 * desktop/README.md.
 */

const path = require('path');
const { BrowserWindow } = require('electron');

function createOverlayWindow(settings) {
  const undetectable = Boolean(settings && settings.stealth && settings.stealth.undetectable);

  const win = new BrowserWindow({
    width: 420,
    height: 640,
    minWidth: 360,
    minHeight: 480,
    center: true,
    frame: true,
    alwaysOnTop: false,
    resizable: true,
    movable: true,
    minimizable: true,
    maximizable: true,
    fullscreenable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // Taskbar entry: present unless undetectable mode explicitly hides it.
  // The default is a normal window with a taskbar entry.
  if (typeof win.setSkipTaskbar === 'function') {
    win.setSkipTaskbar(undetectable);
  }

  // Content protection is owned by stealth.js (applyStealthToWindow),
  // which applies it only while undetectable is on. Nothing here forces
  // it on: a framed window with no protection is the default.
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());

  return win;
}

module.exports = { createOverlayWindow };
