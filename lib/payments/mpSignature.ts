import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Mercado Pago webhook signature.
 * Header `x-signature` is `ts=<unix>,v1=<hex>`.
 * Manifest: `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`
 */
export function parseMercadoPagoSignature(header: string | undefined): { ts: string; v1: string } | null {
  if (!header) return null;
  const parts = Object.fromEntries(
    header.split(',').map((part) => {
      const [key, ...rest] = part.trim().split('=');
      return [key, rest.join('=')];
    }),
  );
  if (!parts.ts || !parts.v1) return null;
  return { ts: parts.ts, v1: parts.v1 };
}

export function mercadoPagoSignatureManifest(dataId: string, requestId: string, ts: string): string {
  return `id:${dataId};request-id:${requestId};ts:${ts};`;
}

export function mercadoPagoSignatureHex(secret: string, manifest: string): string {
  return createHmac('sha256', secret).update(manifest, 'utf8').digest('hex');
}

export function mercadoPagoSignaturesMatch(provided: string, expected: string): boolean {
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  if (left.length !== right.length) {
    timingSafeEqual(right, right);
    return false;
  }
  return timingSafeEqual(left, right);
}

export function verifyMercadoPagoSignature(input: {
  secret: string | undefined;
  signatureHeader: string | undefined;
  requestId: string | undefined;
  dataId: string;
}): { ok: true; skipped: boolean } | { ok: false; error: string } {
  if (!input.secret) return { ok: true, skipped: true };
  const parsed = parseMercadoPagoSignature(input.signatureHeader);
  if (!parsed || !input.requestId || !input.dataId) {
    return { ok: false, error: 'Missing Mercado Pago signature' };
  }
  const expected = mercadoPagoSignatureHex(
    input.secret,
    mercadoPagoSignatureManifest(input.dataId, input.requestId, parsed.ts),
  );
  if (!mercadoPagoSignaturesMatch(parsed.v1, expected)) {
    return { ok: false, error: 'Invalid Mercado Pago signature' };
  }
  return { ok: true, skipped: false };
}
