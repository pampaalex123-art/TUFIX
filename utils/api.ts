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

export async function authorizedJsonHeaders(): Promise<Record<string, string>> {
  // Loaded on demand so dashboard render checks do not initialize the Firebase app.
  const { auth } = await import('../firebase');
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Not authenticated');
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}
