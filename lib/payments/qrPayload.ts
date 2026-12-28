/**
 * Local payment-QR payload checks.
 *
 * What can actually be verified:
 * - A successful QR decode means the ISO/IEC 18004 symbol was readable and its
 *   Reed-Solomon error correction accepted the image. That is the QR checksum.
 * - EMVCo merchant-presented payloads start with 000201. Bolivia codes must use
 *   country BO and currency 068, and must end with a hex CRC-16/CCITT-FALSE.
 * - Some Bolivian providers encode an encrypted QR Simple envelope as
 *   `<base64>|<hex>`. That envelope is accepted. Encrypted payloads hide bank
 *   fields, including expiry.
 * - Unrelated QR text such as URLs, Wi-Fi configs, and contact cards is rejected.
 * - Expiry is enforced only when a date is actually present in the payload or,
 *   if the payload has no encoded expiry, in the optional upload date.
 */

export type PaymentCrcStatus = 'valid' | 'invalid' | 'not_present';
export type QrPayloadFormat = 'emv_bo' | 'simple_envelope' | 'opaque_bo' | 'rejected';

export type QrExpiryFinding =
  | { present: false; readable: boolean }
  | { present: true; value: string; expired: boolean; source: 'provided' | 'payload'; readable: true };

export interface QrPayloadValidation {
  ok: boolean;
  payload: string;
  format: QrPayloadFormat;
  looksLikeEmv: boolean;
  paymentCrc: PaymentCrcStatus;
  expiry: QrExpiryFinding;
  errors: string[];
  notes: string[];
}

const JSON_EXPIRY_KEYS = [
  'expiry',
  'expiresAt',
  'expires_at',
  'expiration',
  'expirationDate',
  'fechaExpiracion',
  'fecha_expiracion',
  'fechaVencimiento',
  'fecha_vencimiento',
  'vencimiento',
] as const;

const URL_EXPIRY_KEYS = [
  'expiry',
  'expires',
  'expiresAt',
  'expires_at',
  'expiration',
  'fechaExpiracion',
  'fechaVencimiento',
  'vencimiento',
] as const;

const UNRELATED_PREFIXES = [
  'http://',
  'https://',
  'wifi:',
  'mailto:',
  'tel:',
  'sms:',
  'smsto:',
  'geo:',
  'bitcoin:',
  'otpauth:',
  'begin:vcard',
  'begin:vevent',
  'mecard:',
  'matmsg:',
];

export function crc16CcittFalse(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if (crc & 0x8000) crc = ((crc << 1) ^ 0x1021) & 0xffff;
      else crc = (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function looksLikeEmvPayload(payload: string): boolean {
  return payload.trim().startsWith('000201');
}

function parseEmvTags(payload: string): Map<string, string> | null {
  const tags = new Map<string, string>();
  let index = 0;
  while (index + 4 <= payload.length) {
    const id = payload.slice(index, index + 2);
    const length = Number(payload.slice(index + 2, index + 4));
    if (!/^\d{2}$/.test(id) || !Number.isInteger(length) || length < 0) return null;
    const start = index + 4;
    const end = start + length;
    if (end > payload.length) return null;
    tags.set(id, payload.slice(start, end));
    index = end;
  }
  return index === payload.length ? tags : null;
}

export function verifyEmvCrc(payload: string): PaymentCrcStatus {
  const trimmed = payload.trim();
  if (!looksLikeEmvPayload(trimmed)) return 'not_present';
  if (trimmed.length < 8) return 'invalid';
  const crcTag = trimmed.slice(-8, -4);
  const expected = trimmed.slice(-4);
  if (crcTag !== '6304' || !/^[0-9A-Fa-f]{4}$/.test(expected)) return 'invalid';
  const body = trimmed.slice(0, -4);
  return crc16CcittFalse(body) === expected.toUpperCase() ? 'valid' : 'invalid';
}

export function isSimpleEnvelope(payload: string): boolean {
  return /^[A-Za-z0-9+/]+={0,2}\|[0-9A-Fa-f]+$/.test(payload.trim());
}

export function isUnrelatedQrPayload(payload: string): boolean {
  const normalized = payload.trim().toLowerCase();
  if (!normalized) return true;
  if (UNRELATED_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return true;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(payload.trim()) && !normalized.includes('bolivia') && !normalized.includes('tufix')) {
    return true;
  }
  return false;
}

function parseExpiryInstant(raw: string): Date | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const endOfDay = new Date(`${value}T23:59:59.999`);
    return Number.isNaN(endOfDay.getTime()) ? null : endOfDay;
  }
  const dayFirst = value.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (dayFirst) {
    const day = Number(dayFirst[1]);
    const month = Number(dayFirst[2]);
    const year = Number(dayFirst[3]);
    const hour = Number(dayFirst[4] || '23');
    const minute = Number(dayFirst[5] || '59');
    const second = Number(dayFirst[6] || '59');
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const parsed = new Date(year, month - 1, day, hour, minute, second, 999);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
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

function expiryFromUrlPayload(payload: string): string | null {
  const trimmed = payload.trim();
  try {
    const url = new URL(trimmed);
    for (const key of URL_EXPIRY_KEYS) {
      const value = url.searchParams.get(key);
      if (value && parseExpiryInstant(value)) return value.trim();
    }
  } catch {
    const queryIndex = trimmed.indexOf('?');
    if (queryIndex >= 0) {
      const params = new URLSearchParams(trimmed.slice(queryIndex + 1));
      for (const key of URL_EXPIRY_KEYS) {
        const value = params.get(key);
        if (value && parseExpiryInstant(value)) return value.trim();
      }
    }
  }
  return null;
}

export function expiryFromPayload(payload: string): string | null {
  return expiryFromJsonPayload(payload) || expiryFromUrlPayload(payload);
}

export function classifyQrPayload(payload: string): QrPayloadFormat {
  const trimmed = payload.trim();
  if (!trimmed || isUnrelatedQrPayload(trimmed)) return 'rejected';
  if (looksLikeEmvPayload(trimmed)) {
    if (verifyEmvCrc(trimmed) !== 'valid') return 'rejected';
    const tags = parseEmvTags(trimmed);
    if (!tags) return 'rejected';
    if (tags.get('58') !== 'BO' || tags.get('53') !== '068') return 'rejected';
    return 'emv_bo';
  }
  if (isSimpleEnvelope(trimmed)) return 'simple_envelope';
  if (isEncodedBankPayload(trimmed)) return 'opaque_bo';
  return 'rejected';
}

export function isEncodedBankPayload(payload: string): boolean {
  const trimmed = payload.trim();
  if (trimmed.startsWith('TUFIX|')) return false;
  if (trimmed.length < 24 || /\s/.test(trimmed)) return false;
  return /^[A-Za-z0-9+/=._-]+$/.test(trimmed);
}

export function resolveExpiry(input: {
  payload: string;
  providedExpiry?: string | null;
  now?: Date;
}): QrExpiryFinding {
  const now = input.now ?? new Date();
  const encoded = expiryFromPayload(input.payload);
  if (encoded) {
    const instant = parseExpiryInstant(encoded);
    return {
      present: true,
      value: encoded,
      expired: !instant || instant.getTime() < now.getTime(),
      source: 'payload',
      readable: true,
    };
  }

  const provided = typeof input.providedExpiry === 'string' ? input.providedExpiry.trim() : '';
  if (provided) {
    const instant = parseExpiryInstant(provided);
    if (!instant) {
      return { present: true, value: provided, expired: true, source: 'provided', readable: true };
    }
    return { present: true, value: provided, expired: instant.getTime() < now.getTime(), source: 'provided', readable: true };
  }

  const format = classifyQrPayload(input.payload);
  const readable = format === 'emv_bo' || Boolean(expiryFromPayload(input.payload));
  return { present: false, readable: format === 'simple_envelope' || format === 'opaque_bo' ? false : readable };
}

export function validateQrPayload(input: {
  payload: string;
  providedExpiry?: string | null;
  now?: Date;
}): QrPayloadValidation {
  const payload = (input.payload || '').trim();
  const errors: string[] = [];
  const notes: string[] = [];

  if (!payload) errors.push('empty_payload');

  const looksLikeEmv = looksLikeEmvPayload(payload);
  const paymentCrc = payload ? verifyEmvCrc(payload) : 'not_present';
  const format = payload ? classifyQrPayload(payload) : 'rejected';

  if (looksLikeEmv && paymentCrc !== 'valid') errors.push('invalid_payment_crc');
  if (looksLikeEmv && paymentCrc === 'valid') {
    const tags = parseEmvTags(payload);
    if (!tags || tags.get('58') !== 'BO' || tags.get('53') !== '068') errors.push('foreign_emv');
    else notes.push('emv_crc_valid');
  }
  if (format === 'simple_envelope') notes.push('simple_envelope');
  if (format === 'rejected' && payload && !errors.includes('invalid_payment_crc')) {
    errors.push(isUnrelatedQrPayload(payload) ? 'unrelated_qr' : 'unsupported_qr');
  }
  if (paymentCrc === 'not_present' && payload && format !== 'rejected') notes.push('payment_crc_not_present');

  const expiry = resolveExpiry({
    payload,
    providedExpiry: input.providedExpiry,
    now: input.now,
  });
  if (!expiry.present && expiry.readable === false) notes.push('expiry_unreadable');
  if (!expiry.present && expiry.readable !== false) notes.push('no_expiry_found');
  if (expiry.present && expiry.expired) errors.push('qr_expired');
  if (expiry.present && !expiry.expired) notes.push('expiry_valid');

  return {
    ok: errors.length === 0,
    payload,
    format,
    looksLikeEmv,
    paymentCrc,
    expiry,
    errors,
    notes,
  };
}

export function liveExpiryStatus(record: {
  payload?: string;
  providedExpiry?: string | null;
}, now: Date = new Date()): QrExpiryFinding {
  return resolveExpiry({
    payload: record.payload || '',
    providedExpiry: record.providedExpiry,
    now,
  });
}

export function buildEmvPayloadForTests(merchantName = 'TUFIX', country = 'BO', currency = '068'): string {
  const name = merchantName.slice(0, 25);
  const body =
    '000201' +
    '010211' +
    '52045812' +
    `5303${currency}` +
    `5802${country}` +
    `59${String(name.length).padStart(2, '0')}${name}` +
    '6006La Paz' +
    '6304';
  return body + crc16CcittFalse(body);
}
