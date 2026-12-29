import React, { useEffect, useState } from 'react';
import { nextQrExpiryOnNewImage } from '../../lib/payments/disputeFunds';
import { validateQrImageFile, type QrImageValidation } from '../../lib/payments/qrImage';
import { validateQrPayload } from '../../lib/payments/qrPayload';
import type { StoredPaymentQr } from '../../lib/payments/qrStore';

interface PaymentQrUploadProps {
  t: (key: string, replacements?: Record<string, string | number>) => string;
  existing?: StoredPaymentQr | null;
  disabled?: boolean;
  onValidated: (record: {
    imageDataUrl: string;
    payload: string;
    paymentCrc: QrImageValidation['paymentCrc'];
    expiry: QrImageValidation['expiry'];
    providedExpiry: string | null;
  } | null) => void;
}

function errorLabel(code: string, t: PaymentQrUploadProps['t']): string {
  const key = `qr error ${code}`;
  const translated = t(key);
  return translated === key ? t('qr error generic') : translated;
}

const PaymentQrUpload: React.FC<PaymentQrUploadProps> = ({ t, existing, disabled, onValidated }) => {
  const [preview, setPreview] = useState<string | null>(existing?.imageDataUrl || null);
  const [expiryDate, setExpiryDate] = useState(existing?.providedExpiry || '');
  const [status, setStatus] = useState<QrImageValidation | null>(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);

  useEffect(() => {
    setPreview(existing?.imageDataUrl || null);
    setExpiryDate(existing?.providedExpiry || '');
  }, [existing?.imageDataUrl, existing?.providedExpiry]);

  const runValidation = async (nextFile: File | null, nextExpiry: string) => {
    if (!nextFile) {
      if (existing?.imageDataUrl && existing.payload) {
        const payloadCheck = validateQrPayload({
          payload: existing.payload,
          providedExpiry: nextExpiry || null,
        });
        setStatus({
          ...payloadCheck,
          scannable: true,
          qrChecksum: 'valid',
          notes: ['qr_checksum_valid', ...payloadCheck.notes],
          imageDataUrl: existing.imageDataUrl,
        });
        if (payloadCheck.ok) {
          onValidated({
            imageDataUrl: existing.imageDataUrl,
            payload: existing.payload,
            paymentCrc: payloadCheck.paymentCrc,
            expiry: payloadCheck.expiry,
            providedExpiry: nextExpiry || null,
          });
        } else {
          onValidated(null);
        }
      }
      return;
    }
    setBusy(true);
    try {
      const result = await validateQrImageFile(nextFile, nextExpiry || null);
      setStatus(result);
      setPreview(result.imageDataUrl);
      if (result.ok && result.imageDataUrl) {
        onValidated({
          imageDataUrl: result.imageDataUrl,
          payload: result.payload,
          paymentCrc: result.paymentCrc,
          expiry: result.expiry,
          providedExpiry: nextExpiry || null,
        });
      } else {
        onValidated(null);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div>
        <p className="text-sm font-semibold text-slate-800">{t('qr upload title')}</p>
        <p className="text-xs text-slate-500 mt-1">{t('qr upload hint')}</p>
      </div>

      {preview && (
        <img src={preview} alt={t('qr preview alt')} className="w-40 h-40 object-contain bg-white border rounded-lg mx-auto" />
      )}

      <label className="flex items-center justify-center gap-2 cursor-pointer w-full border-2 border-dashed border-slate-300 hover:border-purple-400 rounded-lg p-3 transition">
        <span className="text-sm text-slate-600">{busy ? t('qr validating') : t('qr choose image')}</span>
        <input
          type="file"
          accept="image/*"
          className="hidden"
          disabled={disabled || busy}
          onChange={(event) => {
            const next = event.target.files?.[0] || null;
            const nextExpiry = nextQrExpiryOnNewImage();
            setFile(next);
            setExpiryDate(nextExpiry);
            void runValidation(next, nextExpiry);
          }}
        />
      </label>

      <div>
        <label className="block text-xs font-medium text-slate-600 mb-1">{t('qr expiry optional')}</label>
        <input
          type="date"
          value={expiryDate}
          disabled={disabled || busy}
          onChange={(event) => {
            const next = event.target.value;
            setExpiryDate(next);
            void runValidation(file, next);
          }}
          className="block w-full p-2 bg-white border border-slate-200 rounded-lg text-sm"
        />
        <p className="text-[11px] text-slate-500 mt-1">{t('qr expiry hint')}</p>
      </div>

      {status && (
        <div className={`rounded-lg p-3 text-xs space-y-1 ${status.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}>
          <p className="font-semibold">{status.ok ? t('qr validation passed') : t('qr validation failed')}</p>
          <p>{status.scannable ? t('qr scannable yes') : t('qr scannable no')}</p>
          <p>{status.qrChecksum === 'valid' ? t('qr checksum valid') : t('qr checksum invalid')}</p>
          {status.paymentCrc === 'valid' && <p>{t('qr crc valid')}</p>}
          {status.paymentCrc === 'invalid' && <p>{t('qr crc invalid')}</p>}
          {status.paymentCrc === 'not_present' && status.scannable && <p>{t('qr crc not present')}</p>}
          {status.expiry.present ? (
            <p>{status.expiry.expired ? t('qr expiry expired', { date: status.expiry.value }) : t('qr expiry valid', { date: status.expiry.value })}</p>
          ) : (
            status.scannable && <p>{!status.expiry.present && status.expiry.readable === false ? t('qr expiry unreadable') : t('qr expiry not found')}</p>
          )}
          {(status.errors || []).map((code) => (
            <p key={code}>{errorLabel(code, t)}</p>
          ))}
        </div>
      )}

      {!status && existing?.imageDataUrl && (
        <p className="text-xs text-green-700">{t('qr existing saved')}</p>
      )}
    </div>
  );
};

export default PaymentQrUpload;
