import { ref, uploadBytes } from 'firebase/storage';
import { storage } from '../firebase';
import { kycObjectPath, parseKycDataUrl, type KycSlot } from '../lib/security/kycImage';

/** Upload one KYC image. Returns the storage path, never a download URL or data URL. */
export async function uploadKycImage(uid: string, slot: KycSlot, dataUrl: string): Promise<string> {
  const image = parseKycDataUrl(dataUrl);
  const path = kycObjectPath(uid, slot, image.ext);
  const blob = new Blob([image.bytes], { type: image.contentType });
  await uploadBytes(ref(storage, path), blob, { contentType: image.contentType });
  return path;
}
