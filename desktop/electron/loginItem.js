'use strict';

/**
 * Open at login (F18, desktop half).
 *
 * Wraps `app.setLoginItemSettings` / `app.getLoginItemSettings` behind
 * a settings toggle (`loginItem.openAtLogin` in desktop-config.json)
 * exposed over IPC, so the settings page can offer "Start InterviewOS
 * when I log in".
 *
 * Platform notes:
 *   - macOS / Windows: fully supported by Electron. On macOS the app
 *     must be packaged for the login item to survive (an unpackaged
 *     dev run registers the dev path, which is fine for testing).
 *   - Linux: Electron supports this via the XDG autostart entry
 *     (~/.config/autostart) on recent versions; if the platform
 *     reports the setting as not applied, `applyLoginItem` returns
 *     ok:false with the reason instead of throwing.
 *   - The default is OFF: the reference app defaults it on, but
 *     silently adding a login item is the kind of thing a user should
 *     choose. The setting is one toggle in the settings UI.
 */

function applyLoginItem(app, openAtLogin) {
  const wanted = Boolean(openAtLogin);
  try {
    app.setLoginItemSettings({ openAtLogin: wanted });
  } catch (err) {
    console.warn(`[desktop] setLoginItemSettings failed: ${err.message}`);
    return { ok: false, openAtLogin: getLoginItem(app).openAtLogin, error: err.message };
  }
  const current = getLoginItem(app);
  if (current.openAtLogin !== wanted) {
    return {
      ok: false,
      openAtLogin: current.openAtLogin,
      error: `OS did not apply openAtLogin=${wanted} (platform may not support it)`,
    };
  }
  return { ok: true, openAtLogin: current.openAtLogin };
}

function getLoginItem(app) {
  try {
    const settings = app.getLoginItemSettings();
    return { openAtLogin: Boolean(settings && settings.openAtLogin) };
  } catch (err) {
    console.warn(`[desktop] getLoginItemSettings failed: ${err.message}`);
    return { openAtLogin: false, error: err.message };
  }
}

module.exports = { applyLoginItem, getLoginItem };
