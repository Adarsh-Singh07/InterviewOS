'use strict';

/**
 * Phone Mirror (F28, desktop half).
 *
 * A small LAN HTTP server in the main process (no dependency — plain
 * Node `http`). Default OFF; enabled by the `phoneMirror.enabled`
 * settings flag, on a configurable port (default 8931).
 *
 * Pairing: the server generates a random per-start token. The desktop
 * UI shows a QR code (dependency-free encoder in qr.js) for
 * `http://<lan-ip>:<port>/?token=<token>`; the phone page requires
 * that token on every request (compared in constant time). The LAN IP
 * is the first non-virtual interface address (Docker / VPN / VM
 * interfaces are skipped when a real LAN interface exists); when no
 * LAN address exists at all, `getState().lanReachable` is false and
 * the pairing URL is a localhost URL no phone can reach — the UI
 * should warn instead of showing a QR that can never scan.
 *
 * Phone page capabilities:
 *   - shows the latest answer text streamed from the desktop session
 *     (the renderer pushes it via `desktop:phone-mirror-latest-answer`),
 *   - toggles overlay visibility (`POST /api/toggle`),
 *   - polls `/api/state` for fresh answers.
 *
 * Security notes (also in README): LAN-only by design — the server
 * binds 0.0.0.0 so phones on the same Wi-Fi can reach it, which means
 * anyone on the same network who guesses the URL still needs the
 * 128-bit token. The token rotates on every app start. Nothing is
 * exposed to the internet, there is no account, and the server is off
 * unless the user enables it. Do not enable it on untrusted networks.
 */

const http = require('http');
const os = require('os');
const crypto = require('crypto');
const { encodeQr, qrToSvg } = require('./qr');

// Interface names that are (almost) never the Wi-Fi/LAN the phone is
// on: Docker, VMs, VPN tunnels, bridges. getLanIp() prefers a
// non-virtual interface and only falls back to these when nothing
// else exists — previously it returned the first non-internal IPv4
// address, which on a machine with Docker/VPN running was often a
// virtual interface the phone cannot reach.
const VIRTUAL_IFACE_RE = /^(docker|veth|br-|tun|tap|vmnet|vboxnet|virbr|wg|tailscale|utun|ppp)/i;

/** All non-internal IPv4 interfaces, each tagged virtual or not. */
function getLanIpCandidates() {
  const out = [];
  const interfaces = os.networkInterfaces();
  for (const [name, list] of Object.entries(interfaces)) {
    for (const entry of list || []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        out.push({ address: entry.address, name, virtual: VIRTUAL_IFACE_RE.test(name) });
      }
    }
  }
  return out;
}

function getLanIp() {
  const candidates = getLanIpCandidates();
  const pick = candidates.find((c) => !c.virtual) || candidates[0];
  return pick ? pick.address : '127.0.0.1';
}

/** Constant-time token comparison (avoids leaking the token by timing). */
function tokensMatch(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function phonePageHtml({ latestAnswer }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>InterviewOS — Phone Mirror</title>
<style>
  body { margin: 0; font-family: system-ui, sans-serif; background: #0b0f14; color: #e6edf3; padding: 16px; }
  h1 { font-size: 17px; margin: 0 0 4px; }
  p { font-size: 13px; color: #9aa7b4; line-height: 1.5; }
  #answer { background: #161b22; border: 1px solid #30363d; border-radius: 8px; padding: 14px; font-size: 15px; line-height: 1.6; white-space: pre-wrap; min-height: 120px; }
  button { font: inherit; font-size: 15px; padding: 12px 20px; border-radius: 8px; border: 1px solid #30363d; background: #1f6feb; color: #fff; width: 100%; margin: 12px 0; }
  button:active { background: #1a5fd0; }
  .meta { font-size: 12px; color: #6e7681; }
</style>
</head>
<body>
  <h1>InterviewOS — Phone Mirror</h1>
  <p>Mirrored from your desktop. The latest answer appears below.</p>
  <button id="toggle" type="button">Show / hide desktop overlay</button>
  <div id="answer">${escapeHtml(latestAnswer || 'Waiting for the first answer…')}</div>
  <p class="meta">Paired to this desktop session. Leave this page to unpair — the token rotates every time the desktop app restarts.</p>
  <script>
    var token = new URLSearchParams(location.search).get('token') || '';
    function refresh() {
      fetch('/api/state?token=' + encodeURIComponent(token))
        .then(function (r) { return r.json(); })
        .then(function (s) {
          document.getElementById('answer').textContent = s.latestAnswer || 'Waiting for the first answer…';
        })
        .catch(function () {});
    }
    document.getElementById('toggle').addEventListener('click', function () {
      fetch('/api/toggle?token=' + encodeURIComponent(token), { method: 'POST' })
        .then(function (r) { return r.json(); })
        .then(function (s) { refresh(); })
        .catch(function () {});
    });
    setInterval(refresh, 2000);
  </script>
</body>
</html>`;
}

class PhoneMirror {
  /**
   * @param {object} opts
   * @param {number} opts.port
   * @param {function} opts.onToggleVisibility  called when the phone toggles the overlay
   * @param {function} opts.isOverlayVisible    returns current overlay visibility
   */
  constructor({ port, onToggleVisibility, isOverlayVisible }) {
    this.port = port;
    this.onToggleVisibility = onToggleVisibility;
    this.isOverlayVisible = isOverlayVisible || (() => null);
    this.token = crypto.randomBytes(16).toString('hex');
    this.latestAnswer = '';
    this.sessionId = null;
    this.server = null;
    this.running = false;
  }

  getPairingUrl() {
    return `http://${getLanIp()}:${this.port}/?token=${this.token}`;
  }

  getPairingQrSvg() {
    try {
      return qrToSvg(encodeQr(this.getPairingUrl()));
    } catch (err) {
      console.warn(`[desktop] QR encode failed (${err.message}); phone page will show the URL as text.`);
      return null;
    }
  }

  setLatestAnswer(text, sessionId) {
    if (typeof text === 'string') this.latestAnswer = text;
    if (sessionId) this.sessionId = sessionId;
  }

  getState() {
    const lanIp = getLanIp();
    return {
      running: this.running,
      port: this.port,
      pairingUrl: this.getPairingUrl(),
      hasQr: this.getPairingQrSvg() !== null,
      // False when no LAN address exists: the pairing URL is then a
      // localhost URL no phone can reach, and the UI should say so
      // instead of showing a QR that can never scan.
      lanReachable: lanIp !== '127.0.0.1',
      lanIp,
      lanIpCandidates: getLanIpCandidates(),
      latestAnswerLength: this.latestAnswer.length,
      sessionId: this.sessionId,
    };
  }

  start() {
    if (this.running) return Promise.resolve(true);
    const server = http.createServer((req, res) => this.handleRequest(req, res));
    this.server = server;
    return new Promise((resolve) => {
      server.on('error', (err) => {
        console.warn(`[desktop] Phone mirror server failed to start on port ${this.port}: ${err.message}`);
        this.server = null;
        this.running = false;
        resolve(false);
      });
      server.listen(this.port, '0.0.0.0', () => {
        this.running = true;
        console.log(`[desktop] Phone mirror listening on http://0.0.0.0:${this.port} (LAN only, token required)`);
        resolve(true);
      });
    });
  }

  stop() {
    return new Promise((resolve) => {
      if (!this.server) {
        this.running = false;
        resolve(true);
        return;
      }
      this.server.close(() => {
        this.server = null;
        this.running = false;
        resolve(true);
      });
    });
  }

  handleRequest(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('token');
    if (!tokensMatch(token, this.token)) {
      res.writeHead(401, { 'Content-Type': 'text/plain' });
      res.end('Unauthorized — pair from the desktop app to get a fresh link.');
      return;
    }
    if (url.pathname === '/' && req.method === 'GET') {
      const html = phonePageHtml({ latestAnswer: this.latestAnswer });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    if (url.pathname === '/api/state' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        visible: this.isOverlayVisible(),
        latestAnswer: this.latestAnswer,
        sessionId: this.sessionId,
      }));
      return;
    }
    if (url.pathname === '/api/toggle' && req.method === 'POST') {
      if (typeof this.onToggleVisibility === 'function') this.onToggleVisibility();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, visible: this.isOverlayVisible() }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}

module.exports = { PhoneMirror, getLanIp, getLanIpCandidates, tokensMatch };
