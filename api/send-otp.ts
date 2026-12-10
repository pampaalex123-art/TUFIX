import type { VercelRequest, VercelResponse } from '@vercel/node';
import twilio from 'twilio';
import { getAdminAuth, getAdminDb } from '../lib/firebaseAdmin.js';
import { applyCors, bearerToken } from '../lib/http.js';
import {
  argentinaEnabledFromEnv,
  buildOtpChallenge,
  generateOtpCode,
  reserveOtpSend,
  validatePhone,
  type OtpChallenge,
  type RateWindow,
} from '../lib/security/otp.js';

export interface SendOtpDeps {
  verifyIdToken: (token: string) => Promise<{ uid: string }>;
  now: () => number;
  argentinaEnabled: boolean;
  pepper: string;
  loadRate: (key: string) => Promise<RateWindow | null>;
  saveRate: (key: string, window: RateWindow) => Promise<void>;
  saveChallenge: (challenge: OtpChallenge) => Promise<void>;
  deleteChallenge: (uid: string) => Promise<void>;
  nextCode: () => string;
  sendSms: (to: string, code: string) => Promise<void>;
}

function rateKey(kind: 'uid' | 'phone', value: string): string {
  return kind === 'uid' ? `uid_${value}` : `phone_${value.replace(/\D/g, '')}`;
}

export function productionSendOtpDeps(): SendOtpDeps {
  const pepper = process.env.OTP_HASH_PEPPER || process.env.FIREBASE_SERVICE_ACCOUNT || '';
  return {
    verifyIdToken: async (token) => {
      const decoded = await getAdminAuth().verifyIdToken(token);
      return { uid: decoded.uid };
    },
    now: () => Date.now(),
    argentinaEnabled: argentinaEnabledFromEnv(),
    pepper,
    loadRate: async (key) => {
      const snap = await getAdminDb().collection('otpRateLimits').doc(key).get();
      return snap.exists ? snap.data() as RateWindow : null;
    },
    saveRate: async (key, window) => {
      await getAdminDb().collection('otpRateLimits').doc(key).set(window);
    },
    saveChallenge: async (challenge) => {
      await getAdminDb().collection('otpChallenges').doc(challenge.uid).set(challenge);
    },
    deleteChallenge: async (uid) => {
      await getAdminDb().collection('otpChallenges').doc(uid).delete();
    },
    nextCode: () => generateOtpCode(),
    sendSms: async (to, code) => {
      const sid = process.env.TWILIO_ACCOUNT_SID;
      const token = process.env.TWILIO_AUTH_TOKEN;
      const from = process.env.TWILIO_PHONE_NUMBER;
      if (!sid || !token || !from) throw new Error('SMS provider is not configured');
      await twilio(sid, token).messages.create({
        body: `TUFIX Verification Code: ${code}`,
        from,
        to,
      });
    },
  };
}

export async function handleSendOtp(
  req: VercelRequest,
  res: VercelResponse,
  deps: SendOtpDeps = productionSendOtpDeps(),
) {
  applyCors(req, res, ['POST', 'OPTIONS']);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const token = bearerToken(req);
  if (!token) return res.status(401).json({ error: 'Unauthorized' });

  let uid: string;
  try {
    uid = (await deps.verifyIdToken(token)).uid;
  } catch {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (!uid) return res.status(401).json({ error: 'Unauthorized' });
  if (!deps.pepper) return res.status(500).json({ error: 'OTP storage is not configured' });

  const phoneInput = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber : '';
  const phone = validatePhone(phoneInput, deps.argentinaEnabled);
  if (phone.ok === false) return res.status(400).json({ error: phone.error });

  const now = deps.now();
  const uidWindow = await deps.loadRate(rateKey('uid', uid));
  const phoneWindow = await deps.loadRate(rateKey('phone', phone.e164));
  const uidSlot = reserveOtpSend(uidWindow, now);
  const phoneSlot = reserveOtpSend(phoneWindow, now);
  if (!uidSlot.ok || !phoneSlot.ok) {
    return res.status(429).json({ error: 'Too many verification codes. Try again later.' });
  }

  const code = deps.nextCode();
  const challenge = buildOtpChallenge(uid, phone.e164, code, deps.pepper, now);
  await deps.saveRate(rateKey('uid', uid), uidSlot.next);
  await deps.saveRate(rateKey('phone', phone.e164), phoneSlot.next);
  await deps.saveChallenge(challenge);

  try {
    await deps.sendSms(phone.e164, code);
  } catch (error) {
    await deps.deleteChallenge(uid).catch(() => undefined);
    console.error('SMS send failed:', error instanceof Error ? error.message : 'unknown');
    return res.status(502).json({ error: 'Failed to send SMS' });
  }

  return res.status(200).json({ success: true });
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  return handleSendOtp(req, res);
}
