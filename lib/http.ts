/**
 * Browser calls use the Authorization header, not cookies.
 * Never combine Access-Control-Allow-Origin: * with credentials.
 */

const DEFAULT_ORIGINS = [
  'https://tufix.vercel.app',
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
];

export function configuredOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const fromList = (env.APP_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  const appUrl = env.APP_URL?.trim();
  return [...new Set([...DEFAULT_ORIGINS, ...fromList, ...(appUrl ? [appUrl] : [])])];
}

export function isAllowedOrigin(origin: string | undefined, allowed: string[] = configuredOrigins()): boolean {
  if (!origin) return false;
  if (allowed.includes(origin)) return true;
  try {
    const url = new URL(origin);
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export interface HeaderSource {
  headers: { origin?: string | string[] | undefined; authorization?: string | string[] | undefined };
}

export interface HeaderSink {
  setHeader(name: string, value: string): unknown;
}

export function applyCors(req: HeaderSource, res: HeaderSink, methods: string[]): void {
  const originHeader = req.headers.origin;
  const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  if (isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin as string);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', methods.join(','));
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

export function bearerToken(req: HeaderSource): string | null {
  const raw = req.headers.authorization;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value?.startsWith('Bearer ')) return null;
  const token = value.slice('Bearer '.length).trim();
  return token || null;
}

export function firstQueryValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] || '';
  return value || '';
}
