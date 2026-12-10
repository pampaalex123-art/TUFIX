import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAdminAuth, getAdminDb } from '../lib/firebaseAdmin.js';
import { applyCors, bearerToken } from '../lib/http.js';
import {
  argentinaEnabledFromEnv,
  challengeForCaller,
  checkOtp,
  otpVerifyError,
  validatePhone,
  type OtpChallenge,
} from '../lib/security/otp.js';

export interface VerifyOtpDeps {
  verifyIdToken: (token: string) => Promise<{ uid: string }>;
  now: () => number;
  argentinaEnabled: boolean;
  pepper: string;
  loadChallenge: (uid: string) => Promise<OtpChallenge | null>;
  saveChallenge: (challenge: OtpChallenge) => Promise<void>;
  deleteChallenge: (uid: string) => Promise<void>;
}

export function productionVerifyOtpDeps(): VerifyOtpDeps {
  const pepper = process.env.OTP_HASH_PEPPER || process.env.FIREBASE_SERVICE_ACCOUNT || '';
  return {
    verifyIdToken: async (token) => {
      const decoded = await getAdminAuth().verifyIdToken(token);
      return { uid: decoded.uid };
    },
    now: () => Date.now(),
    argentinaEnabled: argentinaEnabledFromEnv(),
    pepper,
    loadChallenge: async (uid) => {
      const snap = await getAdminDb().collection('otpChallenges').doc(uid).get();
      return snap.exists ? snap.data() as OtpChallenge : null;
    },
    saveChallenge: async (challenge) => {
      await getAdminDb().collection('otpChallenges').doc(challenge.uid).set(challenge);
    },
    deleteChallenge: async (uid) => {
      await getAdminDb().collection('otpChallenges').doc(uid).delete();
    },
  };
}

export async function handleVerifyOtp(
  req: VercelRequest,
  res: VercelResponse,
  deps: VerifyOtpDeps = productionVerifyOtpDeps(),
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
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const phone = validatePhone(phoneInput, deps.argentinaEnabled);
  if (phone.ok === false) return res.status(400).json({ error: phone.error });

  const stored = await deps.loadChallenge(uid);
  const applicable = challengeForCaller(stored, uid, phone.e164);
  const result = checkOtp(applicable, code, deps.pepper, deps.now());

  if (applicable) {
    if (result.status === 'ok' || result.status === 'expired') {
      await deps.deleteChallenge(uid);
    } else if (result.next) {
      await deps.saveChallenge(result.next);
    }
  }

  if (result.status === 'ok') return res.status(200).json({ success: true });
  const error = otpVerifyError(result.status);
  return res.status(error.statusCode).json({ error: error.error });
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  return handleVerifyOtp(req, res);
}
