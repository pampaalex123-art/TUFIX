import jsQR from 'jsqr';

export interface DecodedQrImage {
  payload: string;
  width: number;
  height: number;
}

/**
 * Decode a QR from raw RGBA pixels. A non-null result means the QR symbol was
 * located and its Reed-Solomon error correction accepted the image.
 */
export function decodeQrFromRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): DecodedQrImage | null {
  if (!data || width <= 0 || height <= 0) return null;
  const result = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' });
  if (!result || typeof result.data !== 'string' || !result.data.trim()) return null;
  return { payload: result.data, width, height };
}
