/**
 * Local payment-QR payload checks.
 *
 * What can actually be verified:
 * - A successful QR decode means the ISO/IEC 18004 symbol was readable and its
 *   Reed-Solomon error correction accepted the image. That is the QR checksum.
 * - If the decoded text is an EMVCo merchant-presented payload (starts with
 *   000201 and ends with tag 63), the CRC-16/CCITT-FALSE value is checked.
 * - Bolivia QR Simple / $imple payloads are often encrypted. A generic decoder
 *   can recover the QR bytes, but it cannot read bank fields or an expiry that
 *   is not present in the decoded text.
 * - Expiry is enforced only when a date is actually present: an optional date
 *   supplied at upload, or a known expiry field inside a JSON payload. Random
 *   dates are not treated as expiry.
 */

export type PaymentCrcStatus = 'valid' | 'invalid' | 'not_present';

export type QrExpiryFinding =
  | { present: false }
  | { present: true; value: string; expired: boolean; source: 'provided' | 'payload' };

export interface QrPayloadValidation {
  ok: boolean;
  payload: string;
  looksLikeEmv: boolean;
  paymentCrc: PaymentCrcStatus;
  expiry: QrExpiryFinding;
  errors: string[];
  notes: string[];
}

const EMV_CRC_TAG = '6304';
const JSON_EXPIRY_KEYS = [
  'expiry',
  'expiresAt',
  'expires_at',
  'expiration',
  'expirationDate',
  'fechaExpiracion',
  'fecha_expiracion',
] as const;

export function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i += 1) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if (crc & 0x8000) crc = ((crc << 1) ^ 0x1021) & 0xffff;
      else crc = (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function looksLikeEmvPayload(payload: string): boolean {
  const trimmed = payload.trim();
  return trimmed.startsWith('000201') && /6304[0-9A-Fa-f]{4}$/.test(trimmed);
}

export function verifyEmvCrc(payload: string): PaymentCrcStatus {
  const trimmed = payload.trim();
  if (!looksLikeEmvPayload(trimmed)) return 'not_present';
  const body = trimmed.slice(0, -4);
  const expected = trimmed.slice(-4).toUpperCase();
  if (!body.endsWith(EMV_CRC_TAG)) return 'invalid';
  return crc16CcittFalse(body) === expected ? 'valid' : 'invalid';
}

function parseExpiryInstant(raw: string): Date | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const endOfDay = new Date(`${value}T23:59:59.999`);
    return Number.isNaN(endOfDay.getTime()) ? null : endOfDay;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function expiryFromJsonPayload(payload: string): string | null {
  const trimmed = payload.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    for (const key of JSON_EXPIRY_KEYS) {
      const value = parsed[key];
      if (typeof value === 'string' && parseExpiryInstant(value)) return value.trim();
      if (typeof value === 'number' && Number.isFinite(value)) {
        const asDate = new Date(value > 1e12 ? value : value * 1000);
        if (!Number.isNaN(asDate.getTime())) return asDate.toISOString();
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function resolveExpiry(input: {
  payload: string;
  providedExpiry?: string | null;
  now?: Date;
}): QrExpiryFinding {
  const now = input.now ?? new Date();
  const provided = typeof input.providedExpiry === 'string' ? input.providedExpiry.trim() : '';
  if (provided) {
    const instant = parseExpiryInstant(provided);
    if (!instant) {
      return { present: true, value: provided, expired: true, source: 'provided' };
    }
    return { present: true, value: provided, expired: instant.getTime() < now.getTime(), source: 'provided' };
  }

  const fromPayload = expiryFromJsonPayload(input.payload);
  if (fromPayload) {
    const instant = parseExpiryInstant(fromPayload);
    return {
      present: true,
      value: fromPayload,
      expired: !instant || instant.getTime() < now.getTime(),
      source: 'payload',
    };
  }

  return { present: false };
}

export function validateQrPayload(input: {
  payload: string;
  providedExpiry?: string | null;
  now?: Date;
}): QrPayloadValidation {
  const payload = (input.payload || '').trim();
  const errors: string[] = [];
  const notes: string[] = [];

  if (!payload) {
    errors.push('empty_payload');
  }

  const looksLikeEmv = looksLikeEmvPayload(payload);
  const paymentCrc = payload ? verifyEmvCrc(payload) : 'not_present';
  if (paymentCrc === 'invalid') errors.push('invalid_payment_crc');
  if (paymentCrc === 'valid') notes.push('emv_crc_valid');
  if (paymentCrc === 'not_present' && payload) notes.push('payment_crc_not_present');

  const expiry = resolveExpiry({
    payload,
    providedExpiry: input.providedExpiry,
    now: input.now,
  });
  if (!expiry.present) notes.push('no_expiry_found');
  if (expiry.present && expiry.expired) errors.push('qr_expired');
  if (expiry.present && !expiry.expired) notes.push('expiry_valid');

  return {
    ok: errors.length === 0,
    payload,
    looksLikeEmv,
    paymentCrc,
    expiry,
    errors,
    notes,
  };
}

export function buildEmvPayloadForTests(merchantName = 'TUFIX'): string {
  const name = merchantName.slice(0, 25);
  const body =
    '000201' +
    '010211' +
    '52045812' +
    '5303068' +
    '5802BO' +
    `59${String(name.length).padStart(2, '0')}${name}` +
    '6006La Paz' +
    '6304';
  return body + crc16CcittFalse(body);
}
