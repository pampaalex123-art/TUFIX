import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_SENDS = 3;
export const OTP_WINDOW_MS = 15 * 60 * 1000;

export interface OtpChallenge {
  uid: string;
  phone: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  maxAttempts: number;
}

export interface RateWindow {
  windowStart: number;
  count: number;
}

export function argentinaEnabledFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.ARGENTINA_ENABLED ?? env.VITE_ARGENTINA_ENABLED ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1';
}

export function allowedDialPrefixes(argentinaEnabled: boolean): string[] {
  return argentinaEnabled ? ['+591', '+54'] : ['+591'];
}

/** Keep a leading plus and digits. Spaces and punctuation are removed. */
export function normalizePhone(input: string): string {
  const digits = input.trim().replace(/\D/g, '');
  if (!digits) return '';
  return `+${digits}`;
}

export function validatePhone(input: string, argentinaEnabled: boolean):
  | { ok: true; e164: string }
  | { ok: false; error: string } {
  const e164 = normalizePhone(input);
  if (!/^\+[1-9]\d{7,14}$/.test(e164)) {
    return { ok: false, error: 'A valid phone number is required' };
  }
  const allowed = allowedDialPrefixes(argentinaEnabled).some((prefix) => e164.startsWith(prefix));
  if (!allowed) {
    return { ok: false, error: 'Phone country code is not supported' };
  }
  return { ok: true, e164 };
}

export function generateOtpCode(nextInt: (max: number) => number = (max) => randomInt(0, max)): string {
  return String(nextInt(10000)).padStart(4, '0');
}

export function hashOtp(code: string, pepper: string): string {
  return createHash('sha256').update(`${pepper}:${code}`).digest('hex');
}

export function hashesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function reserveOtpSend(
  existing: RateWindow | null,
  now: number,
  limit = OTP_MAX_SENDS,
  windowMs = OTP_WINDOW_MS,
): { ok: true; next: RateWindow } | { ok: false; retryAfterMs: number } {
  if (!existing || now - existing.windowStart >= windowMs) {
    return { ok: true, next: { windowStart: now, count: 1 } };
  }
  if (existing.count >= limit) {
    return { ok: false, retryAfterMs: Math.max(0, windowMs - (now - existing.windowStart)) };
  }
  return { ok: true, next: { windowStart: existing.windowStart, count: existing.count + 1 } };
}

export function buildOtpChallenge(uid: string, phone: string, code: string, pepper: string, now: number): OtpChallenge {
  return {
    uid,
    phone,
    codeHash: hashOtp(code, pepper),
    expiresAt: now + OTP_TTL_MS,
    attempts: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
  };
}

export type OtpCheck =
  | { status: 'ok' }
  | { status: 'missing' | 'expired' | 'locked' | 'mismatch'; next: OtpChallenge | null };

/** A challenge only verifies the uid and phone it was issued for. */
export function challengeForCaller(challenge: OtpChallenge | null, uid: string, phone: string): OtpChallenge | null {
  if (!challenge || challenge.uid !== uid || challenge.phone !== phone) return null;
  return challenge;
}

export function checkOtp(challenge: OtpChallenge | null, code: string, pepper: string, now: number): OtpCheck {
  if (!challenge) return { status: 'missing', next: null };
  if (challenge.expiresAt <= now) return { status: 'expired', next: null };
  if (challenge.attempts >= challenge.maxAttempts) return { status: 'locked', next: challenge };
  if (!/^\d{4}$/.test(code)) {
    const attempts = challenge.attempts + 1;
    const locked = attempts >= challenge.maxAttempts;
    return { status: locked ? 'locked' : 'mismatch', next: { ...challenge, attempts } };
  }
  if (hashesMatch(challenge.codeHash, hashOtp(code, pepper))) return { status: 'ok' };
  const attempts = challenge.attempts + 1;
  const locked = attempts >= challenge.maxAttempts;
  return { status: locked ? 'locked' : 'mismatch', next: { ...challenge, attempts } };
}

/** Public verify errors. The code itself is never included. */
export function otpVerifyError(status: Exclude<OtpCheck['status'], 'ok'>): { statusCode: number; error: string } {
  if (status === 'locked') return { statusCode: 429, error: 'Too many attempts' };
  return { statusCode: 400, error: 'Invalid or expired code' };
}
