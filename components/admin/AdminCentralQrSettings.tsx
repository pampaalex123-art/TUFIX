import React, { useEffect, useState } from 'react';
import PaymentQrUpload from '../shared/PaymentQrUpload';
import { loadTufixReceivingQr, saveTufixReceivingQr, type StoredPaymentQr } from '../../lib/payments/qrStore';
import { validateQrPayload } from '../../lib/payments/qrPayload';

interface AdminCentralQrSettingsProps {
  t: (key: string, replacements?: Record<string, string | number>) => string;
}

const AdminCentralQrSettings: React.FC<AdminCentralQrSettingsProps> = ({ t }) => {
  const [existing, setExisting] = useState<StoredPaymentQr | null>(null);
  const [pending, setPending] = useState<{
    imageDataUrl: string;
    payload: string;
    paymentCrc: StoredPaymentQr['paymentCrc'];
    expiry: StoredPaymentQr['expiry'];
    providedExpiry: string | null;
  } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    loadTufixReceivingQr()
      .then((record) => {
        setExisting(record);
        if (record) {
          setPending({
            imageDataUrl: record.imageDataUrl,
            payload: record.payload,
            paymentCrc: record.paymentCrc,
            expiry: record.expiry,
            providedExpiry: record.providedExpiry,
          });
        }
      })
      .catch(() => setExisting(null));
  }, []);

  const handleSave = async () => {
    setMessage(null);
    const { auth } = await import('../../firebase');
    const uid = auth.currentUser?.uid;
    if (!uid) {
      setMessage(t('qr admin auth required'));
      return;
    }
    if (!pending?.imageDataUrl || !pending.payload) {
      setMessage(t('qr admin required'));
      return;
    }
    const liveCheck = validateQrPayload({ payload: pending.payload, providedExpiry: pending.providedExpiry });
    if (!liveCheck.ok) {
      setMessage(t('qr save blocked expired'));
      return;
    }
    setSaving(true);
    try {
      const record: StoredPaymentQr = {
        ownerId: 'tufix',
        imageDataUrl: pending.imageDataUrl,
        payload: pending.payload,
        qrChecksum: 'valid',
        paymentCrc: pending.paymentCrc,
        expiry: pending.expiry,
        providedExpiry: pending.providedExpiry,
        updatedAt: new Date().toISOString(),
      };
      await saveTufixReceivingQr(record);
      setExisting(record);
      setMessage(t('qr admin saved'));
    } catch (error: any) {
      setMessage(error?.message || t('qr save failed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-slate-50 p-6 rounded-xl border border-slate-200 space-y-4">
      <div>
        <h3 className="text-lg font-bold text-black">{t('qr admin title')}</h3>
        <p className="text-sm text-slate-600 max-w-xl">{t('qr admin hint')}</p>
      </div>
      <PaymentQrUpload t={t} existing={existing} onValidated={setPending} />
      {message && <p className="text-sm text-slate-700">{message}</p>}
      <button
        type="button"
        onClick={() => void handleSave()}
        disabled={saving}
        className="bg-green-600 text-white font-bold py-2 px-4 rounded-lg hover:bg-green-700 disabled:opacity-50"
      >
        {saving ? t('qr saving') : t('qr admin save')}
      </button>
    </div>
  );
};

export default AdminCentralQrSettings;
