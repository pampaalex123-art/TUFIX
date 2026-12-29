import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Invoice, Worker } from '../../types';
import { formatCurrency } from '../../constants';
import PlatformFeeLine from './PlatformFeeLine';
import { Check, X, ChevronRight, Copy, Download, RefreshCw } from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../../firebase';
import { documentIdOrNull } from '../../utils/firestoreSafe';
import { apiUrl, authorizedJsonHeaders } from '../../utils/api';
import { downloadDataUrl } from '../../lib/payments/qrImage';
import { loadTufixReceivingQr, type StoredPaymentQr } from '../../lib/payments/qrStore';
import { liveExpiryStatus, validateQrPayload } from '../../lib/payments/qrPayload';

interface BoliviaPaymentModalProps {
  invoice: Invoice;
  worker?: Worker;
  job?: any;
  onClose: () => void;
  onConfirm: () => void;
  t: (key: string, replacements?: Record<string, string | number>) => string;
}

const PAYMENT_WINDOW_SECONDS = 5 * 60;

const BoliviaPaymentModal: React.FC<BoliviaPaymentModalProps> = ({
  invoice, onClose, onConfirm, t
}) => {
  const [step, setStep] = useState<'qr' | 'confirm' | 'success' | 'pending'>(
    invoice.boliviaPaymentStatus === 'pending_verification' ? 'pending' : 'qr'
  );
  const [copied, setCopied] = useState(false);
  const [paymentVerified, setPaymentVerified] = useState(false);
  const [polling, setPolling] = useState(false);
  const [qrDownloading, setQrDownloading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [centralQr, setCentralQr] = useState<StoredPaymentQr | null>(null);
  const [qrLoadError, setQrLoadError] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(true);
  const [secondsLeft, setSecondsLeft] = useState(PAYMENT_WINDOW_SECONDS);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const amount = invoice.total;
  const reference = `TUFIX-${invoice.jobId?.slice(-6) || invoice.id.slice(-6)}`;
  const liveExpiry = centralQr ? liveExpiryStatus(centralQr) : { present: false as const, readable: true };
  const qrExpiredOnFile = Boolean(liveExpiry.present && liveExpiry.expired);
  const payloadCheck = centralQr?.payload
    ? validateQrPayload({ payload: centralQr.payload, providedExpiry: centralQr.providedExpiry })
    : null;
  const qrReady = Boolean(centralQr?.imageDataUrl) && !qrExpiredOnFile && payloadCheck?.ok !== false;
  const timerExpired = secondsLeft <= 0;

  useEffect(() => {
    let cancelled = false;
    setQrLoading(true);
    loadTufixReceivingQr()
      .then((record) => {
        if (cancelled) return;
        setCentralQr(record);
        setQrLoadError(record?.imageDataUrl ? null : t('qr central rollout'));
      })
      .catch(() => {
        if (!cancelled) setQrLoadError(t('qr central load failed'));
      })
      .finally(() => {
        if (!cancelled) setQrLoading(false);
      });
    return () => { cancelled = true; };
  }, [t]);

  useEffect(() => {
    if (step !== 'qr') return;
    setSecondsLeft(PAYMENT_WINDOW_SECONDS);
    const timer = setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [step]);

  useEffect(() => {
    const invoiceId = documentIdOrNull(invoice?.id);
    if (step !== 'qr' || !invoiceId) return;
    const invoiceRef = doc(db, 'invoices', invoiceId);
    const unsub = onSnapshot(invoiceRef, (snap) => {
      const data = snap.data();
      if (data?.status === 'held' || data?.status === 'released' || data?.boliviaPaymentConfirmed) {
        setPaymentVerified(true);
        setPolling(false);
        if (pollingRef.current) clearInterval(pollingRef.current);
      }
    });
    return () => unsub();
  }, [step, invoice?.id]);

  const startPolling = useCallback(async () => {
    setPolling(true);
    pollingRef.current = setInterval(async () => {
      // Snapshot is handled by onSnapshot above
    }, 8000);
  }, []);

  useEffect(() => {
    return () => { if (pollingRef.current) clearInterval(pollingRef.current); };
  }, []);

  const handleDownloadQR = async () => {
    if (!centralQr?.imageDataUrl) return;
    setQrDownloading(true);
    try {
      downloadDataUrl(centralQr.imageDataUrl, `TUFIX-QR-${reference}.jpg`);
    } finally {
      setQrDownloading(false);
    }
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleMarkAsPaid = async () => {
    if (submitting) return;
    setSubmitError(null);
    const invoiceId = documentIdOrNull(invoice?.id);
    if (!invoiceId) {
      setSubmitError(t('qr invoice missing'));
      return;
    }
    if (!qrReady) {
      setSubmitError(t('qr central rollout'));
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch(apiUrl('/api/payments/escrow'), {
        method: 'POST',
        headers: await authorizedJsonHeaders(),
        body: JSON.stringify({
          action: 'submit_bolivia',
          invoiceId,
          method: 'simple_qr',
          reference,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || t('qr submit failed'));
      setStep('confirm');
    } catch (e: any) {
      console.error('Error marking as paid:', e);
      setSubmitError(e?.message || t('qr submit failed'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleFinalConfirm = async () => {
    setStep('pending');
    setTimeout(() => {
      onConfirm();
    }, 2000);
  };

  const minutes = Math.floor(secondsLeft / 60);
  const seconds = String(secondsLeft % 60).padStart(2, '0');

  if (step === 'qr') return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm modal-overlay flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full max-w-md rounded-t-[24px] sm:rounded-[24px] shadow-2xl flex flex-col modal-sheet overflow-hidden">
        <div className="p-5 border-b border-gray-100 flex items-center justify-between flex-shrink-0">
          <div>
            <h2 className="text-lg font-bold text-gray-900">{t('qr pay title')}</h2>
            <p className="text-xs text-gray-500">{t('qr pay subtitle')} · Bs. {amount.toFixed(2)}</p>
          </div>
          <button onClick={onClose} className="p-2 bg-gray-50 rounded-full text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="bg-green-50 border border-green-200 rounded-2xl p-4 text-center">
            <p className="text-xs text-green-600 font-medium">{t('qr exact amount')}</p>
            <p className="text-4xl font-bold text-green-700 mt-1">Bs. {amount.toFixed(2)}</p>
            <div className="mt-3 flex justify-center">
              <PlatformFeeLine
                subtotal={invoice.subtotal}
                platformFee={invoice.platformFee}
                currency={invoice.currency}
                t={t}
                showNote
                labelClassName="text-xs text-green-700"
                amountClassName="text-xs text-green-800"
              />
            </div>
            <div className="flex items-center justify-center gap-2 mt-2">
              <p className="text-xs font-mono text-green-600">{t('qr reference')}: {reference}</p>
              <button onClick={() => handleCopy(reference)} className="text-green-500 hover:text-green-700">
                {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              </button>
            </div>
          </div>

          <div className={`rounded-xl px-3 py-2 text-center text-sm font-bold ${timerExpired ? 'bg-red-50 text-red-700' : 'bg-slate-50 text-slate-700'}`}>
            {timerExpired ? t('qr timer expired') : t('qr timer remaining', { time: `${minutes}:${seconds}` })}
          </div>

          <div className="flex flex-col items-center space-y-3">
            <div className="bg-white border-2 border-gray-200 rounded-2xl p-4 shadow-sm min-h-[16rem] min-w-[16rem] flex items-center justify-center">
              {qrLoading ? (
                <p className="text-sm text-gray-500">{t('qr loading')}</p>
              ) : qrReady && centralQr?.imageDataUrl ? (
                <img
                  src={centralQr.imageDataUrl}
                  alt={t('qr image alt')}
                  className="w-56 h-56 mx-auto object-contain"
                />
              ) : (
                <p className="text-sm text-red-600 text-center px-4">{qrLoadError || t('qr central rollout')}</p>
              )}
            </div>

            {paymentVerified ? (
              <div className="flex items-center gap-2 bg-green-100 text-green-700 px-4 py-2 rounded-full">
                <Check className="w-4 h-4" />
                <span className="text-sm font-bold">{t('qr payment detected')}</span>
              </div>
            ) : polling ? (
              <div className="flex items-center gap-2 text-gray-400 text-xs">
                <RefreshCw className="w-3 h-3 animate-spin" />
                <span>{t('qr waiting confirmation')}</span>
              </div>
            ) : null}

            <button onClick={handleDownloadQR} disabled={qrDownloading || !qrReady}
              className="flex items-center gap-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold py-2 px-5 rounded-xl transition-all text-sm disabled:opacity-50">
              <Download className="w-4 h-4" />
              {qrDownloading ? t('qr downloading') : t('qr download')}
            </button>
          </div>

          <div className="bg-blue-50 rounded-xl p-4 space-y-2">
            <p className="text-xs font-bold text-blue-700 uppercase tracking-wider">{t('qr instructions title')}</p>
            {[
              t('qr instruction open bank'),
              t('qr instruction scan or download'),
              t('qr instruction exact amount', { amount: amount.toFixed(2) }),
              t('qr instruction reference', { reference }),
              t('qr instruction confirm bank'),
              t('qr instruction return'),
            ].map((instruction, i) => (
              <div key={instruction} className="flex gap-2 items-start">
                <div className="w-5 h-5 rounded-full bg-blue-200 text-blue-700 text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5">{i + 1}</div>
                <p className="text-xs text-blue-800">{instruction}</p>
              </div>
            ))}
          </div>

          <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3">
            <p className="text-xs text-yellow-800">{t('qr simple note')}</p>
          </div>
        </div>

        <div className="p-5 border-t border-gray-100 space-y-2 flex-shrink-0 modal-footer-safe">
          {submitError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              {submitError}
            </div>
          )}
          {timerExpired && (
            <button onClick={() => setSecondsLeft(PAYMENT_WINDOW_SECONDS)}
              className="w-full py-3 rounded-2xl border border-slate-200 text-slate-700 font-bold">
              {t('qr timer restart')}
            </button>
          )}
          {paymentVerified ? (
            <button onClick={handleMarkAsPaid} disabled={submitting || !qrReady}
              className="w-full bg-green-600 text-white font-bold py-4 rounded-2xl hover:bg-green-700 disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg shadow-green-200">
              <Check className="w-5 h-5" />
              {submitting ? t('qr submitting') : t('qr payment detected continue')}
            </button>
          ) : (
            <button onClick={() => { startPolling(); handleMarkAsPaid(); }} disabled={submitting || !qrReady}
              className="w-full bg-green-600 text-white font-bold py-4 rounded-2xl hover:bg-green-700 disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg shadow-green-200">
              <Check className="w-5 h-5" />
              {submitting ? t('qr submitting') : t('qr already paid')}
            </button>
          )}
        </div>
      </div>
    </div>
  );

  if (step === 'confirm') return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm modal-overlay flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full max-w-md rounded-t-[24px] sm:rounded-[24px] shadow-2xl flex flex-col modal-sheet overflow-hidden">
        <div className="p-5 border-b border-gray-100 flex items-center justify-between flex-shrink-0">
          <h2 className="text-lg font-bold text-gray-900">{t('qr confirm title')}</h2>
          <button onClick={onClose} className="p-2 bg-gray-50 rounded-full text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="text-center py-6">
            <div className="w-20 h-20 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <Check className="w-10 h-10 text-green-600" />
            </div>
            <h3 className="text-xl font-bold text-gray-900">{t('qr confirm question')}</h3>
            <p className="text-sm text-gray-500 mt-2">{t('qr confirm body')}</p>
          </div>

          <div className="rounded-xl border border-gray-100 bg-white p-3">
            <PlatformFeeLine
              subtotal={invoice.subtotal}
              platformFee={invoice.platformFee}
              currency={invoice.currency}
              t={t}
              showNote
              labelClassName="text-sm text-gray-500"
              amountClassName="text-sm text-gray-900"
            />
          </div>

          <div className="bg-gray-50 rounded-2xl p-4 space-y-3">
            {[
              [t('qr method label'), t('qr method simple')],
              [t('qr amount label'), `Bs. ${amount.toFixed(2)}`],
              [t('qr reference'), reference],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between items-center">
                <span className="text-sm text-gray-500">{label}</span>
                <span className="text-sm font-bold text-gray-900">{value}</span>
              </div>
            ))}
          </div>

          <div className="bg-blue-50 border border-blue-200 rounded-xl p-3">
            <p className="text-xs text-blue-800">{t('qr confirm verification note')}</p>
          </div>

          <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3">
            <p className="text-xs text-yellow-800">{t('qr confirm warning')}</p>
          </div>
        </div>

        <div className="p-5 border-t border-gray-100 space-y-2 flex-shrink-0 modal-footer-safe">
          <button onClick={handleFinalConfirm}
            className="w-full bg-green-600 text-white font-bold py-4 rounded-2xl hover:bg-green-700 flex items-center justify-center gap-2 shadow-lg shadow-green-200">
            <Check className="w-5 h-5" />
            {t('qr confirm paid')}
          </button>
          <button onClick={() => setStep('qr')}
            className="w-full py-2 text-gray-400 text-sm font-medium hover:text-gray-600">
            {t('qr back to qr')}
          </button>
        </div>
      </div>
    </div>
  );

  if (step === 'pending') return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm modal-overlay flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-sm rounded-[24px] shadow-2xl p-8 text-center">
        <div className="w-24 h-24 bg-yellow-100 rounded-full flex items-center justify-center mx-auto mb-6">
          <Check className="w-12 h-12 text-yellow-600" />
        </div>
        <h2 className="text-2xl font-bold text-gray-900">{t('qr pending title')}</h2>
        <p className="text-gray-500 mt-2 text-sm">
          {t('qr pending body', { amount: amount.toFixed(2) })}
        </p>
        <div className="mt-6 bg-yellow-50 rounded-2xl p-4">
          <p className="text-xs text-yellow-800 font-bold">{t('qr reference')}: {reference}</p>
          <p className="text-xs text-yellow-700 mt-1">{t('qr pending invoice note')}</p>
        </div>
        <button onClick={onClose} className="mt-6 w-full py-3 rounded-xl bg-gray-100 text-gray-700 font-medium">
          {t('close')}
        </button>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm modal-overlay flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-sm rounded-[24px] shadow-2xl p-8 text-center">
        <div className="w-24 h-24 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6 animate-bounce">
          <Check className="w-12 h-12 text-green-600" />
        </div>
        <h2 className="text-2xl font-bold text-gray-900">{t('qr success title')}</h2>
        <p className="text-gray-500 mt-2 text-sm">{t('qr success body', { amount: amount.toFixed(2) })}</p>
        <div className="mt-6 bg-green-50 rounded-2xl p-4">
          <p className="text-xs text-green-700 font-bold">{t('qr reference')}: {reference}</p>
          <p className="text-xs text-green-600 mt-1">{t('qr success keep reference')}</p>
        </div>
      </div>
    </div>
  );
};

export default BoliviaPaymentModal;
