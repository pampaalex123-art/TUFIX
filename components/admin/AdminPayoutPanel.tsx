import React, { useEffect, useMemo, useState } from 'react';
import { JobRequest, Worker, User, Invoice, Dispute, DisputeSettlement } from '../../types';
import { settlementAuthorizesWorkerPayout } from '../../lib/payments/disputeSettlement';
import { formatCurrency, splitPayoutFromInvoice } from '../../constants';
import { liveExpiryStatus } from '../../lib/payments/qrPayload';
import { WaivedFeeAmount } from '../shared/PlatformFeeLine';
import { apiUrl } from '../../utils/api';
import { downloadDataUrl } from '../../lib/payments/qrImage';
import { loadWorkerPaymentQr, type StoredPaymentQr } from '../../lib/payments/qrStore';

interface AdminPayoutPanelProps {
  jobs: JobRequest[];
  workers: Worker[];
  users: User[];
  invoices: Invoice[];
  disputes?: Dispute[];
  settlements?: DisputeSettlement[];
  t: (key: string, replacements?: Record<string, string | number>) => string;
}

function disputeBlocksPayout(job: JobRequest, disputes: Dispute[]): boolean {
  const related = disputes.filter(item => item.jobId === job.id || item.id === job.disputeId);
  if (related.some(item => item.status !== 'resolved')) return true;
  if (job.disputeId && !disputes.find(item => item.id === job.disputeId)) return true;
  return false;
}

const JobCard: React.FC<{
  job: JobRequest;
  showActions: boolean;
  worker?: Worker;
  invoice?: Invoice;
  workerQr?: StoredPaymentQr | null;
  bankRef: string;
  result?: string;
  loading: string | null;
  t: AdminPayoutPanelProps['t'];
  onBankRef: (jobId: string, value: string) => void;
  settlement?: DisputeSettlement;
  onAction: (jobId: string, action: 'record_manual' | 'reject' | 'reopen') => void;
  showReopen?: boolean;
}> = ({ job, showActions, worker, invoice, workerQr, bankRef, result, loading, t, onBankRef, onAction, settlement, showReopen }) => {
  const split = settlement && settlementAuthorizesWorkerPayout(settlement, job.id)
    ? { workerAmount: settlement.workerPayoutAmount, tufixFee: settlement.tufixFee }
    : invoice ? splitPayoutFromInvoice(invoice.total, invoice.platformFee) : { workerAmount: 0, tufixFee: 0 };
  const workerAmount = split.workerAmount;
  const tufixFee = split.tufixFee;
  const feeWaived = Boolean(invoice && !(invoice.platformFee > 0));
  const standardTufixFee = invoice ? Math.round(invoice.total * 0.1 * 100) / 100 : 0;
  const liveExpiry = workerQr ? liveExpiryStatus(workerQr) : null;

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs text-gray-400 font-mono">#{job.id.slice(-8)}</p>
          <p className="font-bold text-gray-900">{job.service}</p>
          <p className="text-sm text-gray-500">{new Date(job.createdAt).toLocaleDateString()}</p>
        </div>
        {invoice && (
          <div className="text-right">
            <p className="text-xs text-gray-400">{t('qr amount label')}</p>
            <p className="text-lg font-bold text-purple-600">
              {formatCurrency(invoice.total, invoice.currency)}
            </p>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="bg-blue-50 rounded-xl p-3">
          <p className="text-xs text-blue-400 font-medium">{t('client')}</p>
          <p className="text-sm font-bold text-blue-900">{job.user.name}</p>
          <p className="text-xs text-blue-600">{job.user.email}</p>
        </div>
        <div className="bg-purple-50 rounded-xl p-3">
          <p className="text-xs text-purple-400 font-medium">{t('provider')}</p>
          <p className="text-sm font-bold text-purple-900">{worker?.name || 'N/A'}</p>
          <p className="text-xs text-purple-600">{worker?.email || ''}</p>
        </div>
      </div>

      {invoice && (
        <div className="bg-gray-50 rounded-xl p-3 flex justify-between text-sm">
          <div>
            <p className="text-gray-400 text-xs">{feeWaived ? t('payout worker receives promo') : t('payout worker receives standard')}</p>
            <p className="font-bold text-green-600">{formatCurrency(workerAmount, invoice.currency)}</p>
          </div>
          <div className="text-right">
            <p className="text-gray-400 text-xs">{t('payout tufix fee')}</p>
            {feeWaived ? (
              <WaivedFeeAmount
                currency={invoice.currency}
                standardFee={standardTufixFee}
                t={t}
                showNote
              />
            ) : (
              <p className="font-bold text-purple-600">{formatCurrency(tufixFee, invoice.currency)}</p>
            )}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 p-3 space-y-2">
        <p className="text-xs font-bold text-slate-500 uppercase">{t('payout worker qr title')}</p>
        {workerQr?.imageDataUrl ? (
          <>
            <img src={workerQr.imageDataUrl} alt={t('qr preview alt')} className="w-36 h-36 object-contain mx-auto bg-white border rounded-lg" />
            <p className="text-xs text-slate-600">{t('payout manual transfer hint', { amount: invoice ? formatCurrency(workerAmount, invoice.currency) : String(workerAmount) })}</p>
            {liveExpiry?.present ? (
              <p className="text-xs text-slate-500">{liveExpiry.expired ? t('qr expiry expired', { date: liveExpiry.value }) : t('qr expiry valid', { date: liveExpiry.value })}</p>
            ) : (
              <p className="text-xs text-slate-500">{liveExpiry && !liveExpiry.present && liveExpiry.readable === false ? t('qr expiry unreadable') : t('qr expiry not found')}</p>
            )}
            <button
              type="button"
              onClick={() => downloadDataUrl(workerQr.imageDataUrl, `worker-qr-${job.workerId.slice(-6)}.jpg`)}
              className="w-full py-2 rounded-xl bg-slate-100 text-slate-800 text-sm font-bold"
            >
              {t('payout download worker qr')}
            </button>
          </>
        ) : (
          <p className="text-xs text-red-600">{t('payout worker qr missing')}</p>
        )}
        <label className="block text-xs text-slate-600">
          {t('payout bank reference')}
          <input
            type="text"
            value={bankRef}
            onChange={(event) => onBankRef(job.id, event.target.value)}
            className="mt-1 block w-full p-2 border border-slate-200 rounded-lg text-sm"
            maxLength={80}
          />
        </label>
      </div>

      {result && (
        <p className="text-xs bg-yellow-50 border border-yellow-200 rounded-lg p-2 text-yellow-800">
          {result}
        </p>
      )}

      {settlement && (
        <p className="text-xs text-slate-600">{t('payout authorized by dispute decision')}</p>
      )}
      {job.payoutRejectReason && (
        <p className="text-xs text-red-700">{t('payout reject reason')}: {job.payoutRejectReason}</p>
      )}

      {showActions && !result && (
        <div className="flex flex-col sm:flex-row gap-3">
          <button
            onClick={() => onAction(job.id, 'reject')}
            disabled={loading !== null}
            className="flex-1 py-2 rounded-xl border-2 border-red-200 text-red-600 font-bold text-sm hover:bg-red-50 disabled:opacity-50 transition"
          >
            {loading === job.id + 'reject' ? '...' : t('payout reject')}
          </button>
          <button
            onClick={() => onAction(job.id, 'record_manual')}
            disabled={loading !== null}
            className="flex-1 py-2 rounded-xl bg-green-600 text-white font-bold text-sm hover:bg-green-700 disabled:opacity-50 transition"
          >
            {loading === job.id + 'record_manual' ? '...' : t('payout approve manual')}
          </button>
        </div>
      )}
      {showReopen && !result && (
        <button
          onClick={() => onAction(job.id, 'reopen')}
          disabled={loading !== null}
          className="w-full py-2 rounded-xl bg-amber-600 text-white font-bold text-sm hover:bg-amber-700 disabled:opacity-50"
        >
          {loading === job.id + 'reopen' ? '...' : t('payout reopen')}
        </button>
      )}
    </div>
  );
};

const AdminPayoutPanel: React.FC<AdminPayoutPanelProps> = ({ jobs = [], workers = [], invoices = [], disputes = [], settlements = [], t }) => {
  const settlementFor = (job: JobRequest) => settlements.find(item => item.jobId === job.id);
  const [loading, setLoading] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, string>>({});
  const [qrByWorker, setQrByWorker] = useState<Record<string, StoredPaymentQr | null>>({});

  const pendingPayouts = (jobs ?? []).filter(j => {
    if (!j.invoiceId) return false;
    if (disputeBlocksPayout(j, disputes)) return false;
    const payoutStatus = (j as any).adminPayoutStatus;
    if (payoutStatus && payoutStatus !== 'pending' && payoutStatus !== 'processing') return false;
    const invoice = invoices.find(i => i.id === j.invoiceId && i.jobId === j.id);
    if (!invoice) return false;
    const settlement = settlementFor(j);
    if (settlementAuthorizesWorkerPayout(settlement, j.id) && (invoice.status === 'held' || invoice.status === 'partially_refunded')) {
      return true;
    }
    if (!j.client_confirmed || !j.worker_confirmed) return false;
    return invoice.status === 'held';
  });

  const approvedPayouts = (jobs ?? []).filter(j => (j as any).adminPayoutStatus === 'approved');
  const rejectedPayouts = (jobs ?? []).filter(j => (j as any).adminPayoutStatus === 'rejected');

  const queueTotals = useMemo(() => {
    return pendingPayouts.reduce((acc, job) => {
      const invoice = invoices.find(i => i.id === job.invoiceId && i.jobId === job.id);
      if (!invoice) return acc;
      const settlement = settlementFor(job);
      const split = settlementAuthorizesWorkerPayout(settlement, job.id)
        ? { workerAmount: settlement!.workerPayoutAmount, tufixFee: settlement!.tufixFee }
        : splitPayoutFromInvoice(invoice.total, invoice.platformFee);
      acc.gross += settlement?.remainderHeld ?? invoice.total;
      acc.net += split.workerAmount;
      acc.fee += split.tufixFee;
      return acc;
    }, { gross: 0, net: 0, fee: 0 });
  }, [pendingPayouts, invoices]);

  useEffect(() => {
    const ids = [...new Set(pendingPayouts.map(job => job.workerId).filter(Boolean))];
    let cancelled = false;
    Promise.all(ids.map(async (workerId) => {
      try {
        const record = await loadWorkerPaymentQr(workerId);
        return [workerId, record] as const;
      } catch {
        return [workerId, null] as const;
      }
    })).then((entries) => {
      if (cancelled) return;
      setQrByWorker((prev) => {
        const next = { ...prev };
        for (const [workerId, record] of entries) next[workerId] = record;
        return next;
      });
    });
    return () => { cancelled = true; };
  }, [pendingPayouts.map(job => job.workerId).join('|')]);

  const getWorker = (id: string) => (workers ?? []).find(w => w.id === id);
  const getInvoice = (job: JobRequest) => invoices.find(i => i.id === job.invoiceId && i.jobId === job.id);
  const [bankRefs, setBankRefs] = useState<Record<string, string>>({});

  const handleAction = async (jobId: string, action: 'record_manual' | 'reject' | 'reopen') => {
    setLoading(jobId + action);
    try {
      const { auth } = await import('../../firebase');
      const idToken = await auth.currentUser?.getIdToken();
      const response = await fetch(apiUrl('/api/admin/approve-payout'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`,
        },
        body: JSON.stringify({ jobId, action, bankReference: bankRefs[jobId] || '' }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error);

      setResults(prev => ({
        ...prev,
        [jobId]: action === 'record_manual'
          ? t('payout approved result', { workerAmount: data.workerAmount, tufixFee: data.tufixFee })
          : action === 'reopen'
            ? t('payout reopened result')
            : t('payout rejected result')
      }));
    } catch (error: any) {
      setResults(prev => ({ ...prev, [jobId]: `Error: ${error.message}` }));
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div className="bg-gradient-to-r from-purple-600 to-pink-500 rounded-2xl p-5 text-white">
        <h2 className="text-xl font-bold">{t('payout queue title')}</h2>
        <p className="text-sm opacity-80 mt-1">{t('payout queue subtitle')}</p>
        <div className="flex flex-wrap gap-4 mt-3">
          <div className="bg-white/20 rounded-xl px-4 py-2 text-center">
            <p className="text-2xl font-bold">{pendingPayouts.length}</p>
            <p className="text-xs opacity-80">{t('payout pending count')}</p>
          </div>
          <div className="bg-white/20 rounded-xl px-4 py-2 text-center">
            <p className="text-2xl font-bold">{approvedPayouts.length}</p>
            <p className="text-xs opacity-80">{t('payout approved count')}</p>
          </div>
          <div className="bg-white/20 rounded-xl px-4 py-2 text-center">
            <p className="text-2xl font-bold">{rejectedPayouts.length}</p>
            <p className="text-xs opacity-80">{t('payout rejected count')}</p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm">
          <p>{t('payout queue gross')}: {queueTotals.gross.toFixed(2)}</p>
          <p>{t('payout queue net')}: {queueTotals.net.toFixed(2)}</p>
          <p>{t('payout queue fee')}: {queueTotals.fee.toFixed(2)}</p>
        </div>
      </div>

      <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
        <p className="text-xs text-amber-800">{t('payout manual only note')}</p>
      </div>

      <div>
        <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider mb-3">
          {t('payout pending heading')}
        </h3>
        {pendingPayouts.length === 0 ? (
          <div className="text-center py-8 text-gray-400 bg-gray-50 rounded-2xl">
            <p className="font-medium">{t('payout none pending')}</p>
          </div>
        ) : (
          <div className="space-y-4">
            {pendingPayouts.map(job => (
              <JobCard
                key={job.id}
                job={job}
                showActions={true}
                worker={getWorker(job.workerId)}
                invoice={getInvoice(job)}
                workerQr={qrByWorker[job.workerId]}
                bankRef={bankRefs[job.id] || ''}
                result={results[job.id]}
                loading={loading}
                t={t}
                settlement={settlementFor(job)}
                onBankRef={(jobId, value) => setBankRefs(prev => ({ ...prev, [jobId]: value }))}
                onAction={handleAction}
              />
            ))}
          </div>
        )}
      </div>

      {rejectedPayouts.length > 0 && (
        <div>
          <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider mb-3">
            {t('payout rejected heading')}
          </h3>
          <div className="space-y-4">
            {rejectedPayouts.map(job => (
              <JobCard
                key={job.id}
                job={job}
                showActions={false}
                showReopen={true}
                worker={getWorker(job.workerId)}
                invoice={getInvoice(job)}
                workerQr={qrByWorker[job.workerId]}
                bankRef={bankRefs[job.id] || ''}
                result={results[job.id]}
                loading={loading}
                t={t}
                settlement={settlementFor(job)}
                onBankRef={(jobId, value) => setBankRefs(prev => ({ ...prev, [jobId]: value }))}
                onAction={handleAction}
              />
            ))}
          </div>
        </div>
      )}

      {approvedPayouts.length > 0 && (
        <div>
          <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider mb-3">
            {t('payout approved heading')}
          </h3>
          <div className="space-y-4">
            {approvedPayouts.slice(0, 5).map(job => (
              <JobCard
                key={job.id}
                job={job}
                showActions={false}
                worker={getWorker(job.workerId)}
                invoice={getInvoice(job)}
                workerQr={qrByWorker[job.workerId]}
                bankRef={bankRefs[job.id] || ''}
                result={results[job.id]}
                loading={loading}
                t={t}
                onBankRef={(jobId, value) => setBankRefs(prev => ({ ...prev, [jobId]: value }))}
                onAction={handleAction}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminPayoutPanel;
