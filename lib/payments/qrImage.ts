import { decodeQrFromRgba, type DecodedQrImage } from './qrDecode.js';
import { validateQrPayload, type QrPayloadValidation } from './qrPayload.js';

export const MAX_QR_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_STORED_QR_CHARS = 700_000;
const MAX_EDGE = 900;

export interface QrImageValidation extends QrPayloadValidation {
  scannable: boolean;
  qrChecksum: 'valid' | 'invalid';
  imageDataUrl: string | null;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('unreadable_image'));
    image.src = src;
  });
}

function canvasToDataUrl(canvas: HTMLCanvasElement): string {
  const jpeg = canvas.toDataURL('image/jpeg', 0.86);
  if (jpeg.length <= MAX_STORED_QR_CHARS) return jpeg;
  return canvas.toDataURL('image/jpeg', 0.7);
}

async function rasterize(src: string): Promise<{
  imageData: ImageData;
  dataUrl: string;
}> {
  const image = await loadImage(src);
  const scale = Math.min(1, MAX_EDGE / Math.max(image.width, image.height, 1));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas_unavailable');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
  return {
    imageData: ctx.getImageData(0, 0, width, height),
    dataUrl: canvasToDataUrl(canvas),
  };
}

export async function decodeQrFromImageSource(src: string): Promise<DecodedQrImage | null> {
  const { imageData } = await rasterize(src);
  return decodeQrFromRgba(imageData.data, imageData.width, imageData.height);
}

async function decodeStoredImage(dataUrl: string): Promise<DecodedQrImage | null> {
  return decodeQrFromImageSource(dataUrl);
}

export async function validateQrImageFile(
  file: File,
  providedExpiry?: string | null,
): Promise<QrImageValidation> {
  const errors: string[] = [];
  if (!file || !file.type.startsWith('image/')) {
    return {
      ok: false,
      scannable: false,
      qrChecksum: 'invalid',
      payload: '',
      format: 'rejected',
      looksLikeEmv: false,
      paymentCrc: 'not_present',
      expiry: { present: false, readable: true },
      errors: ['not_an_image'],
      notes: [],
      imageDataUrl: null,
    };
  }
  if (file.size > MAX_QR_IMAGE_BYTES) {
    errors.push('image_too_large');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const { imageData, dataUrl } = await rasterize(objectUrl);
    const decoded = decodeQrFromRgba(imageData.data, imageData.width, imageData.height);
    if (!decoded) {
      return {
        ok: false,
        scannable: false,
        qrChecksum: 'invalid',
        payload: '',
        format: 'rejected',
        looksLikeEmv: false,
        paymentCrc: 'not_present',
        expiry: { present: false, readable: true },
        errors: [...errors, 'qr_not_scannable'],
        notes: [],
        imageDataUrl: dataUrl,
      };
    }

    const stored = await decodeStoredImage(dataUrl);
    if (!stored || stored.payload !== decoded.payload) {
      errors.push('stored_image_unreadable');
    }
    if (dataUrl.length > MAX_STORED_QR_CHARS) errors.push('stored_image_too_large');

    const payloadCheck = validateQrPayload({
      payload: decoded.payload,
      providedExpiry,
    });
    return {
      ...payloadCheck,
      ok: payloadCheck.ok && errors.length === 0,
      scannable: true,
      qrChecksum: 'valid',
      errors: [...errors, ...payloadCheck.errors],
      notes: ['qr_checksum_valid', 'stored_image_rescanned', ...payloadCheck.notes],
      imageDataUrl: dataUrl,
    };
  } catch {
    return {
      ok: false,
      scannable: false,
      qrChecksum: 'invalid',
      payload: '',
      format: 'rejected',
      looksLikeEmv: false,
      paymentCrc: 'not_present',
      expiry: { present: false, readable: true },
      errors: [...errors, 'unreadable_image'],
      notes: [],
      imageDataUrl: null,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function downloadDataUrl(dataUrl: string, filename: string) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
