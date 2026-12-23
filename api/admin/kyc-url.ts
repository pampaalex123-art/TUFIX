import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAdminAuth, getAdminBucket, getAdminDb } from '../../lib/firebaseAdmin';
import { applyCors, bearerToken } from '../../lib/http';
import { hasAdminClaim } from '../../lib/security/adminClaim';
import { isKycObjectPath } from '../../lib/security/kycImage';
import type { KycStoragePaths } from '../../types';

const SIGNED_URL_MS = 10 * 60 * 1000;

const SLOT_KEYS = {
  id: 'id',
  selfie: 'selfie',
  idBack: 'idBack',
} as const;

type KycSlotKey = keyof typeof SLOT_KEYS;

export interface KycUrlDeps {
  verifyIdToken: (token: string) => Promise<{ uid: string; admin?: unknown }>;
  loadKycPaths: (uid: string) => Promise<KycStoragePaths | null>;
  signReadUrl: (path: string) => Promise<string>;
}

function isSlot(value: unknown): value is KycSlotKey {
  return value === 'id' || value === 'selfie' || value === 'idBack';
}

export function productionKycUrlDeps(): KycUrlDeps {
  const db = () => getAdminDb();
  return {
    verifyIdToken: async (token) => {
      const decoded = await getAdminAuth().verifyIdToken(token);
      return { uid: decoded.uid, admin: decoded.admin };
    },
    loadKycPaths: async (uid) => {
      for (const collectionName of ['users', 'workers'] as const) {
        const snap = await db().collection(collectionName).doc(uid).get();
        const paths = snap.data()?.kycStoragePaths;
        if (paths && typeof paths === 'object') return paths as KycStoragePaths;
      }
      return null;
    },
    signReadUrl: async (path) => {
      const [url] = await getAdminBucket().file(path).getSignedUrl({
        action: 'read',
        expires: Date.now() + SIGNED_URL_MS,
      });
      return url;
    },
  };
}

export async function handleKycUrl(
  req: VercelRequest,
  res: VercelResponse,
  deps: KycUrlDeps = productionKycUrlDeps(),
) {
  applyCors(req, res, ['POST', 'OPTIONS']);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const token = bearerToken(req);
  if (!token) return res.status(401).json({ error: 'Unauthorized' });

  let caller: { uid: string; admin?: unknown };
  try {
    caller = await deps.verifyIdToken(token);
  } catch {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (!hasAdminClaim(caller)) return res.status(403).json({ error: 'Forbidden' });

  const body = req.body || {};
  const uid = typeof body.uid === 'string' ? body.uid.trim() : '';
  if (!uid || !isSlot(body.slot)) {
    return res.status(400).json({ error: 'uid and slot are required' });
  }

  const paths = await deps.loadKycPaths(uid);
  const stored = paths?.[SLOT_KEYS[body.slot]];
  if (!stored || !isKycObjectPath(uid, stored)) {
    return res.status(404).json({ error: 'KYC file is not available' });
  }

  const url = await deps.signReadUrl(stored);
  return res.status(200).json({ url, expiresInSeconds: SIGNED_URL_MS / 1000 });
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  return handleKycUrl(req, res);
}
