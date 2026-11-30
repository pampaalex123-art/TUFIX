export const KYC_MAX_BYTES = 5 * 1024 * 1024;

export const KYC_SLOTS = ['id', 'selfie', 'id-back'] as const;
export type KycSlot = (typeof KYC_SLOTS)[number];

const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;
const OBJECT_PATH = /^kyc\/([A-Za-z0-9_-]{1,128})\/(id|selfie|id-back)\.(jpg|png|webp)$/;

export interface ParsedKycImage {
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  ext: 'jpg' | 'png' | 'webp';
  bytes: Uint8Array;
}

export function kycExtension(contentType: string): 'jpg' | 'png' | 'webp' | null {
  if (contentType === 'image/jpeg') return 'jpg';
  if (contentType === 'image/png') return 'png';
  if (contentType === 'image/webp') return 'webp';
  return null;
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Accept only the image types and size cap enforced by storage.rules. */
export function parseKycDataUrl(dataUrl: string): ParsedKycImage {
  const match = DATA_URL.exec(dataUrl.trim());
  if (!match) {
    throw new Error('La foto debe ser JPEG, PNG o WebP.');
  }
  const contentType = match[1] as ParsedKycImage['contentType'];
  const ext = kycExtension(contentType);
  if (!ext) throw new Error('La foto debe ser JPEG, PNG o WebP.');
  const bytes = decodeBase64(match[2]);
  if (bytes.length === 0 || bytes.length > KYC_MAX_BYTES) {
    throw new Error('La foto debe pesar 5 MB o menos.');
  }
  return { contentType, ext, bytes };
}

export function kycObjectPath(uid: string, slot: KycSlot, ext: 'jpg' | 'png' | 'webp'): string {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw new Error('Identificador de cuenta inválido.');
  return `kyc/${uid}/${slot}.${ext}`;
}

export function isKycObjectPath(uid: string, path: string): boolean {
  const match = OBJECT_PATH.exec(path);
  return !!match && match[1] === uid;
}
