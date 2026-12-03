'use strict';

/**
 * Custom `app://` protocol for serving the bundled frontend.
 *
 * Why this exists: Vite emits absolute asset paths in the built
 * index.html (`/assets/index-*.js`, `/logo.png`). Loaded via `file://`
 * those resolve to `file:///assets/...`, which does not exist, so the
 * production build renders a blank page. Serving the same files over a
 * standard custom scheme (`app://index.html`) makes `/assets/...`
 * resolve against the app origin, exactly like http:// would — without
 * touching the frontend build or running a local HTTP server.
 *
 * Security: requests are confined to the frontend directory (path
 * traversal is rejected), and unknown paths fall back to index.html for
 * client-side routing (SPA fallback).
 */

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { protocol, net } = require('electron');

const SCHEME = 'app';

// Must run before the app is ready.
protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

function registerAppProtocol(frontendDir) {
  protocol.handle(SCHEME, (request) => {
    const url = new URL(request.url);
    const requested = decodeURIComponent(url.pathname);
    const resolved = path.normalize(path.join(frontendDir, requested));

    // Confine every request to the frontend directory.
    if (!resolved.startsWith(frontendDir + path.sep) && resolved !== frontendDir) {
      return new Response('Forbidden', { status: 403 });
    }

    let filePath = resolved;
    try {
      const stat = fs.statSync(filePath);
      if (stat.isDirectory()) filePath = path.join(filePath, 'index.html');
    } catch (_err) {
      // SPA fallback: unknown paths serve the app shell so client-side
      // routing can take over.
      filePath = path.join(frontendDir, 'index.html');
    }

    if (!fs.existsSync(filePath)) {
      return new Response('Not found', { status: 404 });
    }
    return net.fetch(pathToFileURL(filePath).href);
  });
}

module.exports = { registerAppProtocol, SCHEME };
