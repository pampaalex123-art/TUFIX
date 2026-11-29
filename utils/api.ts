import { Capacitor } from '@capacitor/core';

const DEFAULT_API_BASE = 'https://tufix.vercel.app';

/**
 * Relative `/api/*` calls hit the Vite host in the browser.
 * The Capacitor WebView origin is `https://localhost`, which has no API routes,
 * so native builds send those calls to the deployed host.
 */
export function apiUrl(path: string): string {
  if (!Capacitor.isNativePlatform() || !path.startsWith('/api')) {
    return path;
  }
  const configured = import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE;
  const base = configured.replace(/\/$/, '');
  return `${base}${path}`;
}
