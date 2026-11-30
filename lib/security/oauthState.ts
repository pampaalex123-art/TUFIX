import { randomBytes } from 'node:crypto';

export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export interface OAuthStateRecord {
  uid: string;
  isAdmin: boolean;
  createdAt: number;
  expiresAt: number;
}

export type OAuthConsumeResult =
  | { ok: false; reason: 'missing' | 'expired' | 'reused' }
  | { ok: true; uid: string; isAdmin: boolean };

export function createOAuthNonce(bytes: (size: number) => Buffer = randomBytes): string {
  return bytes(32).toString('hex');
}

export function isOAuthNonce(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}

export function buildOAuthState(uid: string, isAdmin: boolean, now: number): OAuthStateRecord {
  return {
    uid,
    isAdmin: isAdmin === true,
    createdAt: now,
    expiresAt: now + OAUTH_STATE_TTL_MS,
  };
}

export function authorizeOAuthStart(input: { requestedHolding: boolean; isAdminClaim: boolean }):
  | { ok: true; isAdmin: boolean }
  | { ok: false; status: 403; error: string } {
  if (input.requestedHolding && !input.isAdminClaim) {
    return { ok: false, status: 403, error: 'Admin claim required to link the holding account' };
  }
  return { ok: true, isAdmin: input.requestedHolding === true };
}

/** Where the callback may write tokens. The boolean on the stored nonce is the only switch. */
export function oauthTokenWriteTarget(state: { uid: string; isAdmin: boolean }):
  | { kind: 'holding'; collection: 'config'; id: 'mercadopago' }
  | { kind: 'worker'; collection: 'workers'; id: string } {
  if (state.isAdmin === true) {
    return { kind: 'holding', collection: 'config', id: 'mercadopago' };
  }
  return { kind: 'worker', collection: 'workers', id: state.uid };
}

export function outcomeFromStoredState(record: OAuthStateRecord | null, now: number): OAuthConsumeResult {
  if (!record || typeof record.uid !== 'string' || record.uid.length === 0) {
    return { ok: false, reason: 'missing' };
  }
  if (typeof record.expiresAt !== 'number' || record.expiresAt <= now) {
    return { ok: false, reason: 'expired' };
  }
  return { ok: true, uid: record.uid, isAdmin: record.isAdmin === true };
}

/**
 * Single-threaded stand-in for the Firestore transaction: read, delete, then decide.
 * A second consume of the same nonce is `reused`. Production maps a missing doc to
 * `missing`, which also rejects a replay after the transaction deletes it.
 */
export class MemoryOAuthStates {
  private docs = new Map<string, OAuthStateRecord>();
  private consumed = new Set<string>();

  put(nonce: string, record: OAuthStateRecord): void {
    this.docs.set(nonce, record);
    this.consumed.delete(nonce);
  }

  async consume(nonce: string, now: number): Promise<OAuthConsumeResult> {
    if (!isOAuthNonce(nonce)) return { ok: false, reason: 'missing' };
    if (this.consumed.has(nonce) && !this.docs.has(nonce)) {
      return { ok: false, reason: 'reused' };
    }
    const record = this.docs.get(nonce) ?? null;
    if (!record) return { ok: false, reason: 'missing' };
    this.docs.delete(nonce);
    this.consumed.add(nonce);
    return outcomeFromStoredState(record, now);
  }
}

export function mercadoPagoAuthorizationUrl(input: {
  clientId: string;
  redirectUri: string;
  nonce: string;
}): string {
  if (!isOAuthNonce(input.nonce)) {
    throw new Error('OAuth state must be a 32-byte nonce');
  }
  const params = new URLSearchParams({
    client_id: input.clientId,
    response_type: 'code',
    platform_id: 'mp',
    redirect_uri: input.redirectUri,
    state: input.nonce,
  });
  return `https://auth.mercadopago.com/authorization?${params.toString()}`;
}
