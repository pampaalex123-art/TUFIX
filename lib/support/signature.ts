import { createHmac, timingSafeEqual } from 'node:crypto';

/** Sent on the webhook POST. Header names are case-insensitive on the wire. */
export const SUPPORT_TIMESTAMP_HEADER = 'X-TUFIX-Timestamp';
export const SUPPORT_SIGNATURE_HEADER = 'X-TUFIX-Signature';
export const SUPPORT_SIGNATURE_VERSION_HEADER = 'X-TUFIX-Signature-Version';
export const SUPPORT_SIGNATURE_VERSION = 'v1';

/**
 * HMAC-SHA256 over `${timestamp}.${rawBody}` using SUPPORT_AGENT_WEBHOOK_SECRET.
 * `rawBody` is the exact UTF-8 JSON string that is posted, not a re-serialized object.
 * The header value is `sha256=` plus the lowercase hex digest.
 * Receivers should reject timestamps more than 5 minutes from their clock.
 */
export function supportSignature(secret: string, timestamp: string, rawBody: string): string {
  const hex = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex');
  return `sha256=${hex}`;
}

export function supportSignaturesMatch(provided: string, expected: string): boolean {
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  if (left.length !== right.length) {
    timingSafeEqual(right, right);
    return false;
  }
  return timingSafeEqual(left, right);
}
