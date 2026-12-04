# InterviewOS Desktop

Framed, normal Electron window that hosts the InterviewOS web
frontend (React + Vite). Microphone capture reuses the existing web Copilot
flow (`getUserMedia` + `MediaRecorder` in the renderer); the desktop app
adds opt-in stealth, global shortcuts, system-audio capture, screen capture,
dictation, meeting detection, a phone mirror, and a configurable backend URL.

The window is a normal window on purpose: native title bar, taskbar
entry, movable, resizable, closable with the X or Alt+F4. Stealth
(hide from screen capture / sharing) is an opt-in Settings toggle,
off by default — it never traps the user in a hidden window.

No code signing, no auto-updater, no analytics or telemetry.

## Layout

```
desktop/
  package.json                  # scripts (dev, build, start), electron-builder config
  electron/
    main.js                     # main-process entry: orchestrates everything below
    config.js                   # backend + UI URL resolution (env, desktop-config.json, default)
    settings.js                 # desktop-config.json store: defaults, merge, save (F1/F18/F19/F23/F27/F28)
    window.js                   # framed, normal main window (title bar, taskbar entry)
    stealth.js                  # undetectable toggle, Dock hiding, tray icon lifecycle, protection re-apply (F1)
    trayIcon.js                 # generated 16x16 tray-icon PNG (no asset file) (F1)
    shortcuts.js                # settings-driven global shortcut table (F19)
    capture.js                  # screen capture + backend vision POST (F13)
    systemAudio.js              # loopback source listing (capture runs in preload) (F4)
    dictation.js                # clipboard dictation mode (F27)
    meetingDetector.js          # meeting-window polling + banners (F23)
    phoneMirror.js              # LAN phone-mirror server (F28)
    qr.js                       # dependency-free QR encoder for phone pairing (F28)
    mirrorGuard.js              # mirrored-display heuristic (F2, best-effort)
    loginItem.js                # open at login (F18)
    protocol.js                 # app:// scheme serving the bundled frontend
    preload.js                  # contextBridge: minimal safe renderer API
  renderer/
    index.html                  # shell: loading / error screen
    bootstrap.js                # navigates the shell to the UI (dev server or bundled build)
  desktop-config.example.json   # example backend + feature config
```

One module per feature, so later features can be added as new modules
without touching the existing ones.

```bash
cd desktop
npm install
```

> The build also needs the frontend dependencies installed
> (`npm install --prefix ../frontend`), because `npm run build` builds
> the frontend first (including its TypeScript typecheck, `tsc -b`).

## Run (development)

Start the Vite dev server first, then the Electron app in a second terminal:

```bash
# terminal 1 — from the repo root
npm run dev --prefix frontend        # serves http://localhost:5173

# terminal 2 — from desktop/
npm run dev                          # electron .
```

In dev mode the app first loads the renderer shell (`renderer/index.html`),
which checks the Vite dev server answers and then navigates to
`http://localhost:5173`. If the dev server is not running, the shell shows
a friendly error with a Retry button instead of Chromium's bare error
page. The production build loads the bundled frontend instead — served
over a custom `app://` scheme (see `electron/protocol.js`), because the
Vite build emits absolute asset paths (`/assets/...`) that break under
plain `file://` and would render a blank page.

## Build (packaged app)

```bash
cd desktop
npm run build
```

This builds the frontend (`npm run build` in `../frontend`), copies
`../frontend/dist` into `desktop/frontend-dist/`, and packages the app
with electron-builder into `desktop/release/`.

`npm run pack` produces an unpackaged directory build (`release/`) for a
quick check without creating an installer.

## Settings (`desktop-config.json`)

All desktop feature flags live in one JSON file. Read precedence:
user-data copy wins over the app-directory copy, both merge over
built-in defaults. Writes (from the settings UI over IPC, or
`window.interviewos.settings.set`) always go to the user-data copy:

- Linux: `~/.config/InterviewOS/desktop-config.json`
- macOS: `~/Library/Application Support/InterviewOS/desktop-config.json`
- Windows: `%APPDATA%\InterviewOS\desktop-config.json`

Copy the example to get started:

```bash
cp desktop-config.example.json desktop-config.json
# then edit the values
```

Sections (see `desktop-config.example.json` for the full file):

| Section | What it controls |
| --- | --- |
| `apiUrl` | Backend URL override (env var `INTERVIEWOS_API_URL` still wins) |
| `stealth` | `undetectable`, `hideDock` (macOS), `hideTray` (Windows) — F1 |
| `shortcuts` | Action → accelerator table — F19 |
| `dictation` | `enabled`, `autoPaste` (paste into the focused app — F27) |
| `meetingDetection` | `enabled`, `pollIntervalMs`, `autoStartListening` (default off) — F23 |
| `phoneMirror` | `enabled` (default off), `port` (default 8931) — F28 |
| `mirrorGuard` | `enabled`, `mode` (`warn` default, or `hide`) — F2 |
| `loginItem` | `openAtLogin` (default off) — F18 |
| `systemAudio` | `enabled` — F4 |

A malformed or unreadable file never crashes the app: a warning is
logged and defaults are used.

## Pointing at the backend

The backend URL is resolved in this order:

1. `INTERVIEWOS_API_URL` environment variable, e.g.
   `INTERVIEWOS_API_URL=https://api.example.com npm run dev`
2. `desktop-config.json` in the Electron user data directory
   (e.g. `~/.config/InterviewOS/desktop-config.json` on Linux,
   `~/Library/Application Support/InterviewOS/` on macOS,
   `%APPDATA%\InterviewOS\` on Windows)
3. `desktop-config.json` next to the app (in `desktop/` during dev)
4. Default: `https://interviewos-backend-uk7p.onrender.com` (live Render backend)

The resolved URL (and the matching `ws://` / `wss://` websocket URL) is
exposed to the renderer as `window.interviewos.config.apiUrl` /
`window.interviewos.config.wsUrl` via the preload bridge.

### Important: the web frontend bakes its backend URL in at build time

`frontend/src/config.ts` reads `VITE_API_URL` / `VITE_WS_URL` at **build**
time, so a frontend built with the default values talks to
`http://localhost:8000` no matter what the desktop config says.

**Chosen mechanism:** the desktop app passes the resolved backend URL
through the preload bridge (`window.interviewos.config`). The web
frontend prefers that bridge value over its baked-in `VITE_API_URL`
(see `frontend/src/config.ts`), so the backend is switchable without
a rebuild — set `apiUrl` in `desktop-config.json` or from the
Settings page (desktop only). The baked-in values from
`npm run build:win` are only the fallback for the web app running
outside the desktop shell:

```bash
VITE_API_URL=https://interviewos-backend-uk7p.onrender.com VITE_WS_URL=wss://interviewos-backend-uk7p.onrender.com \
  npm run build --prefix frontend
```

Then run `npm run build` in `desktop/` as usual.

The packaged app defaults to the live Render backend
(`https://interviewos-backend-uk7p.onrender.com`) on both sides: `DEFAULT_API_URL` in
`electron/config.js` and `npm run build:win`, which rebuilds the frontend
with `VITE_API_URL=https://interviewos-backend-uk7p.onrender.com` and
`VITE_WS_URL=wss://interviewos-backend-uk7p.onrender.com` before packaging the
Windows NSIS installer and portable exe. Local development still
overrides it with `INTERVIEWOS_API_URL` or a `desktop-config.json`
pointing at `http://localhost:8000`.

Do NOT point the backend at the Vercel frontend
(`https://interviewos.adarshsingh.in`): it serves the SPA, so login
POSTs to it fail with 405.

## Global shortcuts (F19)

| Shortcut | Action |
| --- | --- |
| `Ctrl+Alt+I` (`Cmd+Alt+I` on macOS) | Toggle overlay visibility (show / hide) |
| `Ctrl+Alt+A` (`Cmd+Alt+A` on macOS) | Show the overlay and focus the ask / input box |
| `Ctrl+Alt+S` (`Cmd+Alt+S` on macOS) | Capture the screen (F13) |
| `Ctrl+Alt+X` (`Cmd+Alt+X` on macOS) | Cancel / stop the current answer or capture |
| `Ctrl+Alt+D` (`Cmd+Alt+D` on macOS) | Toggle dictation mode (F27) |

The table lives in the `shortcuts` section of `desktop-config.json`
and is read at startup. Remap it there or over IPC
(`window.interviewos.shortcuts.set({ 'capture-screen': 'Ctrl+Shift+C' })`);
the app unregisters everything and re-registers from the table. An
invalid or already-taken accelerator logs a warning and falls back to
the built-in default for that action — registration failure never
crashes the app.

The focus-ask shortcut sends `desktop:focus-ask` to the renderer; the
preload script focuses the first visible text input / textarea on the
page, and the web app can also listen via
`window.interviewos.onFocusAsk(callback)` to focus its own ask box.
Cancel/stop sends `desktop:cancel` (the web app stops its answer
stream / listening); the preload also stops any in-progress system
audio capture on this event.

## Window controls

The window is framed, so it has a native title bar with minimise /
maximise / close, appears in the taskbar, and closes with the X or
Alt+F4. Quitting fully exits the app (the tray menu also has Quit).
The renderer shell (`renderer/index.html`) additionally has its own
Close button, so the window can be closed even if the web UI fails
to load. The renderer can also control the window through the preload
bridge:

```js
window.interviewos.window.minimize();
window.interviewos.window.close();
window.interviewos.window.toggleVisibility();
```

The preload bridge (`window.interviewos`) exposes: the backend config,
the app version, these window controls, `focusAskBox()`, `onFocusAsk()`,
and the phase-2 surfaces below (`settings`, `stealth`, `shortcuts`,
`capture`, `systemAudio`, `dictation`, `meeting`, `phoneMirror`,
`mirrorGuard`, `loginItem`, `onCancel`). Context isolation is on and
Node.js integration is off — no Node or Electron internals leak into
the renderer.

## Stealth mode (F1)

Stealth is opt-in and OFF by default. When `stealth.undetectable` is
on, the window:

- skips the taskbar / Dock where the platform supports it
  (`win.setSkipTaskbar(true)`),
- hides itself from screen capture and screen sharing via
  `win.setContentProtection(true)`, **re-applied every time the window
  is shown** (the OS can drop protection when a window is hidden and
  reshown — `electron/stealth.js`). On Windows this is
  `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`: screenshots and
  most screen-sharing show the window black on Win10 2004+, but it is
  not a guarantee against kernel-level capture.

When stealth is off, the window is an ordinary framed window with
content protection explicitly disabled, a taskbar entry, and a tray
icon with Show/Hide + Quit — so the app can always be closed.

The `stealth.undetectable` setting (default off) is the master toggle,
persisted in `desktop-config.json` and changeable over IPC:

```js
await window.interviewos.stealth.set({ undetectable: false });
window.interviewos.stealth.onChanged((stealth) => { /* update UI */ });
```

Every change broadcasts `desktop:undetectable-changed` to all windows
so the renderer can reflect the state. While undetectable is on,
macOS also hides the Dock icon (`app.dock.hide()` / `show()` on
toggle). On Windows the taskbar entry is skipped via
`setSkipTaskbar(true)`, and the tray icon exists only when
`stealth.hideTray` is false: with the default (`false`) the app has
a tray icon (Show/Hide + Quit menu, generated icon — no asset file),
and flipping the flag creates/destroys the icon live. There is
no Electron API to hide another app's tray icons, and destroying the
app's own `Tray` instance is the only way to hide one, so owning the
icon's existence is the complete implementation.

**Limits — read this before relying on it:**

- Content protection hides the window from *most* screen-capture and
  screen-sharing paths (e.g. Zoom/Meet/Teams capture, screenshots on
  macOS and Windows). It is **not a guarantee against all capture
  methods**: some recorders, display-level capture, and platform
  quirks can still see the window, and behaviour varies by OS and
  graphics driver.
- It does not hide the app from the OS itself (task manager, window
  list, accessibility tools) and it is not a security boundary.
- The window is still visible on your own screen whenever it is shown;
  use the toggle shortcut (`Ctrl/Cmd+Alt+I`) to hide it when needed.

## Audio

- **Microphone:** works as in the web app — the Copilot page captures
  the mic with `getUserMedia` + `MediaRecorder` in the renderer. Grant
  microphone permission when the OS / Electron prompts for it.

### System audio (F4) — what the other side says

System / loopback audio is captured in the desktop app via
`desktopCapturer`: the main process lists screen sources
(`window.interviewos.systemAudio.getSources()`), and the preload
captures the chosen source's loopback audio with `getUserMedia`
(`chromeMediaSource: 'desktop'`). Chromium requires a video track
alongside a desktop audio request, so the video track is requested
and stopped immediately — only audio is recorded.

```js
const sources = await window.interviewos.systemAudio.getSources();
await window.interviewos.systemAudio.start(sources[0].id);
window.interviewos.systemAudio.onChunk((chunk) => {
  // chunk = { channel: 'system', mimeType: 'audio/webm', data: '<base64>' }
  // forward it over the /audio WebSocket (see wire format below)
});
await window.interviewos.systemAudio.stop();
```

**Agreed wire format (backend batch must implement the receiving
half):** the `/audio` WebSocket today accepts raw binary `audio/webm`
frames for the MIC. System-audio chunks are sent as **JSON text
frames on the same socket** so the backend can tell them apart
without a second connection:

```json
{"type": "audio-chunk", "channel": "system", "mimeType": "audio/webm", "data": "<base64>"}
```

The mic path is unchanged (raw binary frames, channel implied `mic`).
The backend batch (F4/F3) must accept JSON frames on `/audio` and
route by `channel`. Until it does, the desktop still captures and
hands the chunks to the UI; the mic-only path keeps working. Mic
capture stays the primary path.

**OS permission steps and limits:**

- **macOS:** the app needs **Screen Recording** permission
  (System Settings → Privacy & Security → Screen Recording → enable
  InterviewOS, then restart the app). Without it, `getSources`
  returns nothing and capture fails with a clear error. Loopback
  quality is good; this is the supported path.
- **Windows:** loopback capture works through the same
  `desktopCapturer` path, but quality varies by audio driver and
  some systems need the meeting app to be actually producing audio
  before a source appears. No native module is involved.
- **Linux:** loopback depends on the PipeWire / PulseAudio setup;
  the `desktopCapturer` screen source usually carries the monitor
  audio where the compositor exposes it. Behaviour varies by distro
  and desktop environment.

Manual fallback (still valid): route meeting audio through a virtual
device (BlackHole on macOS, VB-CABLE on Windows, a PipeWire monitor
source on Linux) and pick that device as the mic input.

## Screen capture (F13)

`desktop:capture-screen` (IPC): the renderer asks, the main process
captures the primary display and

1. returns a downscaled thumbnail data URL to the renderer, and
2. POSTs the full image to the backend vision endpoint
   `POST {apiUrl}/api/v1/stream/vision` with the current session id,
   so the backend can OCR / answer questions about the screen.

```js
const result = await window.interviewos.capture.captureScreen({
  sessionId,            // current InterviewOS session id
  token,                // user JWT, forwarded as Bearer if given
  sendToBackend: true,  // false = thumbnail only, no POST
});
// result = { ok, thumbnailDataUrl, width, height, displayId,
//            displayName, vision: { attempted, status, ok, body } }
```

The capture shortcut (`Ctrl/Cmd+Alt+S`) runs the same flow and pushes
the result to the renderer as a `desktop:capture-result` event (also
exposed as `window.interviewos.capture.onCaptureResult(cb)`), so the
web Copilot's capture button can call
`window.interviewos.capture.captureScreen()` and show the thumbnail.

**Notes:**

- The vision endpoint is the backend batch's F13 item. If it does not
  exist yet (or the backend is unreachable) the POST fails gracefully:
  the capture still succeeds, the thumbnail is still returned, and
  the vision error is reported in `result.vision` instead of throwing.
- **Window capture:** `listWindows()` (IPC
  `desktop:capture-list-windows`) lists open windows; pass a window's
  `id` as `sourceId` to `captureScreen` to capture that window instead
  of the primary screen. `result.sourceKind` reports `'screen'` or
  `'window'`. Window capture needs the same Screen Recording
  permission on macOS; on some Linux compositors window thumbnails
  may come back empty, in which case capture returns `ok: false`
  with a clear error instead of a blank image.
- **Region crop:** pass `region: { x, y, width, height }` (in
  captured-image pixels — scale from the thumbnail you displayed) to
  crop the capture; out-of-bounds values are clamped and a region
  with no overlap fails with a clear error. `result.region` reports
  the crop actually applied.
- Screen Recording permission is required on macOS (same as system
  audio above).

## Dictation (F27)

When dictation mode is on, final transcript text is written to the
system clipboard instead of only being shown in the transcript: dictate,
and the text lands on the clipboard ready to paste anywhere with
Ctrl/Cmd+V.

```js
await window.interviewos.dictation.setEnabled(true); // or the Ctrl/Cmd+Alt+D shortcut
await window.interviewos.dictation.appendText(finalSegmentText);
window.interviewos.dictation.onChanged(({ enabled }) => { /* update UI */ });
```

The main process accumulates segments into one buffer and writes the
whole buffer to the clipboard on every append, so the clipboard always
holds the full dictated text so far. `clear()` resets the buffer;
disabling dictation also clears it.

**`autoPaste` is implemented:** when `dictation.autoPaste` is true
(set it in `desktop-config.json` or via
`window.interviewos.dictation.setAutoPaste(true)`), every clipboard
write is followed by a simulated paste keystroke in the currently
focused app — `osascript` + System Events on macOS, PowerShell
`SendKeys` on Windows, `xdotool key ctrl+v` on Linux — so the text
lands without a manual Ctrl/Cmd+V. Limits, stated honestly: the paste
goes to whichever app has keyboard focus, so focus the target app
first (if the overlay itself is focused, the text lands in the
overlay's input); macOS needs Accessibility permission for the app,
Linux needs xdotool installed, and some elevated/secure-input windows
ignore synthetic keys. A failed paste never fails the append — the
clipboard text is still there for a manual paste, and the failure is
reported in the append result and via
`window.interviewos.dictation.getAutoPaste()` (`lastPaste`).
`pasteNow()` pastes the clipboard once on demand.

## Meeting detection (F23)

The main process polls the OS window list every 5 s (configurable via
`meetingDetection.pollIntervalMs`) and matches window titles against
known meeting apps — Zoom, Google Meet, Microsoft Teams. When a
meeting window appears the renderer gets `desktop:meeting-detected`
(`{ app, title }`) and can show a start banner; when it disappears,
`desktop:meeting-ended` fires and the UI can offer to stop and
generate notes.

```js
window.interviewos.meeting.onDetected((m) => showBanner(`Meeting detected: ${m.app}`));
window.interviewos.meeting.onEnded(() => hideBanner());
window.interviewos.meeting.onAutoStart(() => startListening());
```

Auto-start is behind `meetingDetection.autoStartListening` and
**defaults off**: when on, detection also fires
`desktop:auto-start-listening` so the UI can start listening without a
tap. By default the banner is an offer, not an action — starting
capture is always the user's explicit choice unless they opt in.

Limits: title matching is a heuristic. A browser tab titled
"Zoom Meeting" matches; a meeting in a tab with an unrelated title
does not. This does not read calendar events (F25) and does not track
mute / screen-share state.

## Phone mirror (F28)

A small LAN HTTP server in the main process (plain Node `http`, no
dependency) that mirrors the overlay to the user's phone. **Off by
default** — enable it with `phoneMirror.enabled: true` in
`desktop-config.json` or over IPC:

```js
await window.interviewos.phoneMirror.setEnabled(true);
const { pairingUrl, qrSvg } = await window.interviewos.phoneMirror.getPairing();
// show qrSvg in the settings UI; the phone scans it
```

- **Pairing:** the server generates a random 128-bit token on every
  app start. The pairing URL is
  `http://<lan-ip>:<port>/?token=<token>` (default port 8931); the QR
  code is generated by a dependency-free encoder
  (`electron/qr.js`, byte mode, EC level L, versions 1–5 — verified
  against a reference encoder and decoded with OpenCV). The phone
  page requires the token on every request (compared in constant
  time). The LAN IP is the first *non-virtual* interface address —
  Docker / VPN / VM interfaces are skipped when a real LAN interface
  exists, so the QR no longer encodes an address the phone cannot
  reach; `getState()` also reports `lanReachable` and the candidate
  addresses, and is false (localhost URL) when no LAN address exists
  at all — the UI should warn instead of showing a QR that can never
  scan. Enabling/disabling the mirror or changing its port over IPC
  takes effect immediately, without a restart.
- **Phone page:** shows the latest answer text (the renderer pushes
  it via `window.interviewos.phoneMirror.setLatestAnswer(text,
  sessionId)`), polls `/api/state` every 2 s, and has a button to
  show / hide the desktop overlay (`POST /api/toggle`).
- **Security:** LAN-only by design — the server binds `0.0.0.0` so
  phones on the same Wi-Fi can reach it, which means anyone on the
  same network who guesses the URL still needs the token, and the
  token rotates on every app start. Nothing is exposed to the
  internet, there is no account, and the server is off unless the
  user enables it. Do not enable it on untrusted networks.

## Mirror guard (F2, best-effort)

When a mirrored / duplicated display arrangement is detected, the
renderer gets `desktop:mirror-detected` and can show a warning banner;
with `mirrorGuard.mode: 'hide'` the overlay is also hidden until the
mirror clears. A manual Toggle Visibility press always wins over the
guard.

Detection is a heuristic over Electron's `screen` module: two displays
reporting identical bounds (same position and size) *and the same
scale factor* are very likely the same image shown twice — the classic
projector / TV mirror setup. The scale-factor check avoids flagging
two displays that share geometry but run at different DPI. A display
that matches on both can still be a genuine separate display (stacked
virtual displays, some docking stations), so a detection is a warning,
never proof. In `hide` mode the overlay is hidden while the mirror is
seen and re-shown when it clears (and disabling the guard while hidden
restores the overlay too); a manual Toggle Visibility press always
wins over the guard. A `screen` listing error never reports "not
mirrored" — the previous state stands and the error is surfaced in
the guard state. Starting/stopping the guard no longer leaks its
`screen` event listeners.

**Limits, stated honestly:** Electron exposes no mirror flag, so a
mirror the OS reports as two distinct displays with different bounds
will NOT be detected, and two genuinely separate displays that happen
to share bounds *and* scale factor can false-positive. This is a
warning aid, not a guarantee. Foreign-window capture exclusion is NOT
attempted: no Electron API covers it, and native modules are
forbidden — that half of F2 is a permanent gap.

## Open at login (F18)

`app.setLoginItemSettings` wired to the `loginItem.openAtLogin`
setting (default off) and exposed over IPC:

```js
await window.interviewos.loginItem.set(true);
const { openAtLogin } = await window.interviewos.loginItem.get();
```

The stored preference is applied at startup. macOS / Windows are
fully supported; on Linux, Electron applies it via the XDG autostart
entry where supported, and if the OS reports the setting as not
applied the IPC call returns `ok: false` with the reason instead of
throwing. The default is off on purpose: silently adding a login item
is something the user should choose.

## Unsigned app, no auto-updater

- The packaged app is **unsigned**. Expect OS warnings on first launch:
  macOS Gatekeeper ("cannot be opened because the developer cannot be
  verified" — right-click → Open, or remove the quarantine attribute),
  Windows SmartScreen ("Windows protected your PC" — More info → Run
  anyway).
- There is **no auto-updater**. To update, rebuild and reinstall.
- There is **no analytics or telemetry** of any kind.
