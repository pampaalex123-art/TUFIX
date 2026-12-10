import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAdminAuth, getAdminDb } from '../../lib/firebaseAdmin.js';
import { applyCors, bearerToken, firstQueryValue } from '../../lib/http.js';
import { hasAdminClaim } from '../../lib/security/adminClaim.js';
import {
  authorizeOAuthStart,
  buildOAuthState,
  createOAuthNonce,
  mercadoPagoAuthorizationUrl,
  type OAuthStateRecord,
} from '../../lib/security/oauthState.js';

export interface AuthUrlDeps {
  verifyIdToken: (token: string) => Promise<{ uid: string; admin?: unknown }>;
  saveState: (nonce: string, record: OAuthStateRecord) => Promise<void>;
  now: () => number;
  randomNonce: () => string;
  clientId: string | undefined;
  redirectUri: string | undefined;
}

export function productionAuthUrlDeps(): AuthUrlDeps {
  return {
    verifyIdToken: async (token) => {
      const decoded = await getAdminAuth().verifyIdToken(token);
      return { uid: decoded.uid, admin: decoded.admin };
    },
    saveState: async (nonce, record) => {
      await getAdminDb().collection('oauthStates').doc(nonce).set(record);
    },
    now: () => Date.now(),
    randomNonce: () => createOAuthNonce(),
    clientId: process.env.MERCADO_PAGO_CLIENT_ID,
    redirectUri: process.env.MERCADO_PAGO_REDIRECT_URI,
  };
}

export async function handleMercadoPagoAuthUrl(
  req: VercelRequest,
  res: VercelResponse,
  deps: AuthUrlDeps = productionAuthUrlDeps(),
) {
  applyCors(req, res, ['GET', 'OPTIONS']);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const token = bearerToken(req);
  if (!token) return res.status(401).json({ error: 'Unauthorized' });

  let decoded: { uid: string; admin?: unknown };
  try {
    decoded = await deps.verifyIdToken(token);
  } catch {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (!decoded.uid) return res.status(401).json({ error: 'Unauthorized' });

  if (!deps.clientId || !deps.redirectUri) {
    return res.status(500).json({ error: 'Mercado Pago configuration missing' });
  }

  const requestedHolding = firstQueryValue(req.query?.isAdmin) === 'true';
  const decision = authorizeOAuthStart({
    requestedHolding,
    isAdminClaim: hasAdminClaim(decoded),
  });
  if (decision.ok === false) return res.status(decision.status).json({ error: decision.error });

  const nonce = deps.randomNonce();
  const record = buildOAuthState(decoded.uid, decision.isAdmin, deps.now());
  await deps.saveState(nonce, record);
  const url = mercadoPagoAuthorizationUrl({
    clientId: deps.clientId,
    redirectUri: deps.redirectUri,
    nonce,
  });
  return res.status(200).json({ url });
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  return handleMercadoPagoAuthUrl(req, res);
}
