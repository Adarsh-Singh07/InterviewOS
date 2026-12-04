/**
 * Backend URLs.
 *
 * Resolution order:
 *   1. The desktop app's runtime bridge (`window.interviewos.config`),
 *      resolved by the Electron main process from the env var, then
 *      desktop-config.json, then the live Render backend default.
 *      This wins so the backend is switchable without a rebuild.
 *   2. The values baked in at build time (`VITE_API_URL` /
 *      `VITE_WS_URL`) — the fallback for the web app running outside
 *      the desktop shell.
 *   3. Localhost (local development).
 *
 * Do NOT point the baked-in default at the Vercel frontend
 * (interviewos.adarshsingh.in): it serves the SPA, so login POSTs to
 * it fail with 405. The real backend is the Render service
 * (interviewos-backend-uk7p.onrender.com).
 */

interface DesktopBridgeConfig {
  apiUrl?: string;
  wsUrl?: string;
}

function runtimeBridgeConfig(): DesktopBridgeConfig | undefined {
  try {
    if (typeof window === 'undefined') return undefined;
    const bridge = (window as unknown as { interviewos?: { config?: DesktopBridgeConfig } }).interviewos;
    return bridge?.config;
  } catch {
    return undefined;
  }
}

const bridgeConfig = runtimeBridgeConfig();

export const API_BASE_URL =
  bridgeConfig?.apiUrl || import.meta.env.VITE_API_URL || 'http://localhost:8000';
export const WS_BASE_URL =
  bridgeConfig?.wsUrl || import.meta.env.VITE_WS_URL || 'ws://localhost:8000';

/** True when the app runs inside the Electron desktop shell. */
export const IS_DESKTOP = typeof window !== 'undefined' && Boolean(
  (window as unknown as { interviewos?: unknown }).interviewos,
);
