import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAdminDb } from '../../lib/firebaseAdmin.js';
import { firstQueryValue } from '../../lib/http.js';
import {
  isOAuthNonce,
  oauthTokenWriteTarget,
  outcomeFromStoredState,
  type OAuthConsumeResult,
  type OAuthStateRecord,
} from '../../lib/security/oauthState.js';

export interface MercadoPagoTokens {
  accessToken: string;
  refreshToken: string | null;
  userId: string | number | null;
  linkedAt: string;
}

export interface CallbackDeps {
  consume: (nonce: string, now: number) => Promise<OAuthConsumeResult>;
  now: () => number;
  exchangeCode: (code: string) => Promise<MercadoPagoTokens | null>;
  writeHolding: (tokens: MercadoPagoTokens) => Promise<void>;
  writeWorker: (uid: string, tokens: MercadoPagoTokens) => Promise<void>;
  baseUrl: string;
}

async function consumeFirestoreState(nonce: string, now: number): Promise<OAuthConsumeResult> {
  if (!isOAuthNonce(nonce)) return { ok: false, reason: 'missing' };
  const db = getAdminDb();
  const ref = db.collection('oauthStates').doc(nonce);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false as const, reason: 'missing' as const };
    const record = snap.data() as OAuthStateRecord;
    tx.delete(ref);
    const outcome = outcomeFromStoredState(record, now);
    if (outcome.ok === false && outcome.reason === 'expired') return outcome;
    if (outcome.ok === false) return { ok: false as const, reason: 'missing' as const };
    return outcome;
  });
}

export function productionCallbackDeps(): CallbackDeps {
  return {
    consume: consumeFirestoreState,
    now: () => Date.now(),
    exchangeCode: async (code) => {
      const tokenResponse = await fetch('https://api.mercadopago.com/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: process.env.MERCADO_PAGO_CLIENT_ID,
          client_secret: process.env.MERCADO_PAGO_CLIENT_SECRET,
          grant_type: 'authorization_code',
          code,
          redirect_uri: process.env.MERCADO_PAGO_REDIRECT_URI,
        }),
      });
      const tokenData = await tokenResponse.json() as {
        access_token?: string;
        refresh_token?: string;
        user_id?: string | number;
      };
      if (!tokenData.access_token) return null;
      return {
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token || null,
        userId: tokenData.user_id ?? null,
        linkedAt: new Date().toISOString(),
      };
    },
    writeHolding: async (tokens) => {
      await getAdminDb().collection('config').doc('mercadopago').set({
        holdingAccount: tokens,
      }, { merge: true });
    },
    writeWorker: async (uid, tokens) => {
      await getAdminDb().collection('workers').doc(uid).update({
        'payoutDetails.mercadoPago': tokens,
      });
    },
    baseUrl: process.env.APP_URL || 'https://tufix.vercel.app',
  };
}

export async function handleMercadoPagoCallback(
  req: VercelRequest,
  res: VercelResponse,
  deps: CallbackDeps = productionCallbackDeps(),
) {
  const code = firstQueryValue(req.query?.code);
  const state = firstQueryValue(req.query?.state);
  if (!code || !state) {
    return res.redirect(`${deps.baseUrl}?mp_error=missing_params`);
  }

  try {
    const consumed = await deps.consume(state, deps.now());
    if (consumed.ok === false) {
      const reason = consumed.reason === 'expired' ? 'expired_state' : 'invalid_state';
      return res.redirect(`${deps.baseUrl}?mp_error=${reason}`);
    }

    const tokens = await deps.exchangeCode(code);
    if (!tokens) return res.redirect(`${deps.baseUrl}?mp_error=token_failed`);

    const target = oauthTokenWriteTarget(consumed);
    if (target.kind === 'holding') {
      await deps.writeHolding(tokens);
      return res.redirect(`${deps.baseUrl}?mp_success=admin`);
    }
    await deps.writeWorker(target.id, tokens);
    return res.redirect(`${deps.baseUrl}?mp_success=worker`);
  } catch (error) {
    console.error('OAuth Callback Error:', error instanceof Error ? error.message : 'unknown');
    return res.redirect(`${deps.baseUrl}?mp_error=callback_failed`);
  }
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  return handleMercadoPagoCallback(req, res);
}
