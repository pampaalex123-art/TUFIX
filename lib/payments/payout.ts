import type { VercelRequest, VercelResponse } from '@vercel/node';
import { MercadoPagoConfig, Payment } from 'mercadopago';
import { splitPayoutFromInvoice } from '../../utils/platformFee.js';
import { getAdminAuth, getAdminDb } from '../firebaseAdmin.js';
import { applyCors, bearerToken } from '../http.js';
import { hasAdminClaim } from '../security/adminClaim.js';
import { chargeFromInvoice } from './amounts.js';
import { resolvePaymentCurrency } from './currency.js';
import { canApprovePayoutForJob, canRejectPayout } from './escrowState.js';

export interface PayoutDeps {
  verifyIdToken: (token: string) => Promise<{ uid: string; admin?: unknown }>;
  claimApproval: (jobId: string, options?: { recoverProcessing?: boolean }) => Promise<
    | { kind: 'missing_job' }
    | { kind: 'missing_invoice' }
    | { kind: 'already'; workerAmount: number; tufixFee: number; currency: string }
    | { kind: 'rejected'; error: string }
    | {
        kind: 'claimed';
        invoiceId: string;
        workerId: string;
        total: number;
        currency: string;
        workerAmount: number;
        tufixFee: number;
      }
  >;
  rejectPayout: (jobId: string) => Promise<{ ok: true } | { ok: false; status: number; error: string }>;
  releaseClaim: (jobId: string) => Promise<void>;
  transferToWorker: (input: {
    workerId: string;
    workerAmount: number;
    currency: string;
    jobId: string;
  }) => Promise<{ automatic: boolean; transferId?: string; error?: string }>;
  finalizeApproval: (input: {
    jobId: string;
    invoiceId: string;
    workerId: string;
    workerAmount: number;
    tufixFee: number;
    currency: string;
    recordedBy: string;
    bankReference?: string;
    payoutResult: { automatic?: boolean; manual?: boolean; transferId?: string; error?: string; recordedBy?: string; bankReference?: string };
  }) => Promise<void>;
}

export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => stripUndefined(item)) as T;
  if (value && typeof value === 'object') {
    const next: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry === undefined) continue;
      next[key] = stripUndefined(entry);
    }
    return next as T;
  }
  return value;
}

export function firestoreRejectsUndefined(value: unknown, path = 'value'): void {
  if (value === undefined) throw new Error(`Firestore does not allow undefined values at ${path}`);
  if (Array.isArray(value)) {
    value.forEach((item, index) => firestoreRejectsUndefined(item, `${path}[${index}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      firestoreRejectsUndefined(entry, `${path}.${key}`);
    }
  }
}

export function invoiceBelongsToJob(input: {
  jobId: string;
  jobInvoiceId?: string;
  jobWorkerId?: string;
  invoiceId: string;
  invoiceJobId?: string;
  invoiceWorkerId?: string;
}): boolean {
  if (!input.invoiceJobId || input.invoiceJobId !== input.jobId) return false;
  if (input.jobInvoiceId && input.jobInvoiceId !== input.invoiceId) return false;
  if (input.jobWorkerId && input.invoiceWorkerId && input.jobWorkerId !== input.invoiceWorkerId) return false;
  return true;
}

export function productionPayoutDeps(): PayoutDeps {
  const db = () => getAdminDb();
  return {
    verifyIdToken: async (token) => {
      const decoded = await getAdminAuth().verifyIdToken(token);
      return { uid: decoded.uid, admin: decoded.admin };
    },
    claimApproval: async (jobId, options) => {
      return db().runTransaction(async (tx) => {
        const jobRef = db().collection('jobRequests').doc(jobId);
        const jobSnap = await tx.get(jobRef);
        if (!jobSnap.exists) return { kind: 'missing_job' as const };
        const job = jobSnap.data() as Record<string, unknown>;
        const disputeQuery = db().collection('disputes').where('jobId', '==', jobId);
        const disputeSnap = await tx.get(disputeQuery);
        const disputes = disputeSnap.docs.map((docSnap) => docSnap.data() as Record<string, unknown>);
        const disputeId = typeof job.disputeId === 'string' ? job.disputeId : '';
        if (disputeId && !disputeSnap.docs.some((docSnap) => docSnap.id === disputeId)) {
          const linked = await tx.get(db().collection('disputes').doc(disputeId));
          disputes.push(linked.exists ? (linked.data() as Record<string, unknown>) : { status: 'open' });
        }
        const invoiceId = typeof job.invoiceId === 'string' ? job.invoiceId : '';
        if (!invoiceId) return { kind: 'missing_invoice' as const };
        const invoiceRef = db().collection('invoices').doc(invoiceId);
        const invoiceSnap = await tx.get(invoiceRef);
        if (!invoiceSnap.exists) return { kind: 'missing_invoice' as const };
        const charge = chargeFromInvoice(invoiceId, invoiceSnap.data() as Record<string, unknown>);
        if (!charge) return { kind: 'missing_invoice' as const };
        if (!invoiceBelongsToJob({
          jobId,
          jobInvoiceId: invoiceId,
          jobWorkerId: typeof job.workerId === 'string' ? job.workerId : '',
          invoiceId,
          invoiceJobId: charge.jobId,
          invoiceWorkerId: charge.workerId,
        })) {
          return { kind: 'rejected' as const, error: 'Invoice does not belong to this job' };
        }

        const gate = canApprovePayoutForJob({
          invoiceStatus: charge.status,
          adminPayoutStatus: typeof job.adminPayoutStatus === 'string' ? job.adminPayoutStatus : '',
          recoverProcessing: options?.recoverProcessing === true,
          clientConfirmed: job.client_confirmed,
          workerConfirmed: job.worker_confirmed,
          jobStatus: job.status,
          disputes,
        });
        const { workerAmount, tufixFee } = splitPayoutFromInvoice(charge.total, charge.platformFee);
        if (gate.ok === false) return { kind: 'rejected' as const, error: gate.error };
        if (gate.alreadyApproved) {
          return {
            kind: 'already' as const,
            workerAmount: typeof job.workerAmount === 'number' ? job.workerAmount : workerAmount,
            tufixFee: typeof job.tufixFee === 'number' ? job.tufixFee : tufixFee,
            currency: charge.currency,
          };
        }

        tx.update(jobRef, {
          adminPayoutStatus: 'processing',
          adminPayoutClaimedAt: new Date().toISOString(),
        });
        return {
          kind: 'claimed' as const,
          invoiceId,
          workerId: typeof job.workerId === 'string' ? job.workerId : charge.workerId,
          total: charge.total,
          currency: charge.currency,
          workerAmount,
          tufixFee,
        };
      });
    },
    rejectPayout: async (jobId) => {
      return db().runTransaction(async (tx) => {
        const jobRef = db().collection('jobRequests').doc(jobId);
        const jobSnap = await tx.get(jobRef);
        if (!jobSnap.exists) return { ok: false as const, status: 404, error: 'Job not found' };
        const job = jobSnap.data() as Record<string, unknown>;
        const invoiceId = typeof job.invoiceId === 'string' ? job.invoiceId : '';
        let invoiceStatus = '';
        if (invoiceId) {
          const invoiceSnap = await tx.get(db().collection('invoices').doc(invoiceId));
          invoiceStatus = invoiceSnap.exists && typeof invoiceSnap.data()?.status === 'string'
            ? String(invoiceSnap.data()?.status)
            : '';
        }
        const gate = canRejectPayout({
          adminPayoutStatus: typeof job.adminPayoutStatus === 'string' ? job.adminPayoutStatus : '',
          invoiceStatus,
        });
        if (gate.ok === false) return { ok: false as const, status: 409, error: gate.error };
        tx.update(jobRef, {
          adminPayoutStatus: 'rejected',
          adminReviewedAt: new Date().toISOString(),
        });
        return { ok: true as const };
      });
    },
    releaseClaim: async (jobId) => {
      const jobRef = db().collection('jobRequests').doc(jobId);
      const snap = await jobRef.get();
      if (snap.exists && snap.data()?.adminPayoutStatus === 'processing') {
        await jobRef.update({ adminPayoutStatus: 'pending' });
      }
    },
    transferToWorker: async ({ workerId, workerAmount, currency, jobId }) => {
      const configDoc = await db().collection('config').doc('mercadopago').get();
      const holdingToken = configDoc.data()?.holdingAccount?.accessToken || process.env.MP_ACCESS_TOKEN;
      if (!holdingToken) return { automatic: false, error: 'No holding account configured' };
      const workerDoc = await db().collection('workers').doc(workerId).get();
      const workerMP = workerDoc.data()?.payoutDetails?.mercadoPago;
      if (!workerMP?.accessToken) return { automatic: false };
      try {
        const client = new MercadoPagoConfig({ accessToken: holdingToken });
        const payment = new Payment(client);
        const transfer = await (payment as unknown as { create: (input: unknown) => Promise<{ id?: string }> }).create({
          body: {
            transaction_amount: workerAmount,
            currency_id: resolvePaymentCurrency(currency),
            description: `Pago TUFIX - Trabajo #${jobId.slice(-6)}`,
            payment_method_id: 'account_money',
            payer: { id: workerMP.userId },
          },
        });
        return { automatic: true, transferId: transfer.id };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'transfer failed';
        console.error('Auto transfer failed, marking as manual:', message);
        return { automatic: false, error: message };
      }
    },
    finalizeApproval: async ({ jobId, invoiceId, workerId, workerAmount, tufixFee, currency, recordedBy, bankReference, payoutResult }) => {
      const now = new Date().toISOString();
      const batch = db().batch();
      const safeResult = stripUndefined(payoutResult);
      firestoreRejectsUndefined(safeResult, 'adminPayoutResult');
      batch.update(db().collection('jobRequests').doc(jobId), {
        adminPayoutStatus: 'approved',
        adminReviewedAt: now,
        adminPayoutResult: safeResult,
        workerAmount,
        tufixFee,
        payoutRecordedBy: recordedBy,
        payoutBankReference: bankReference || '',
      });
      batch.update(db().collection('invoices').doc(invoiceId), {
        status: 'released',
        releasedAt: now,
      });
      batch.set(db().collection('notifications').doc(`payout-${jobId}`), {
        userId: workerId,
        type: 'status_update',
        message: `¡Tu pago de ${workerAmount} ${currency} por el trabajo #${jobId.slice(-6)} ha sido aprobado!`,
        isRead: false,
        timestamp: now,
        relatedEntityId: jobId,
      });
      await batch.commit();
    },
  };
}

export async function handleApprovePayout(
  req: VercelRequest,
  res: VercelResponse,
  deps: PayoutDeps = productionPayoutDeps(),
) {
  applyCors(req, res, ['POST', 'OPTIONS']);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const idToken = bearerToken(req);
  if (!idToken) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const decoded = await deps.verifyIdToken(idToken);
    if (!hasAdminClaim(decoded)) return res.status(403).json({ error: 'Forbidden: Admins only' });

    const jobId = typeof req.body?.jobId === 'string' ? req.body.jobId : '';
    const action = typeof req.body?.action === 'string' ? req.body.action : '';
    if (!jobId || !action) return res.status(400).json({ error: 'jobId and action are required' });

    if (action === 'reject') {
      const rejected = await deps.rejectPayout(jobId);
      if (rejected.ok === false) return res.status(rejected.status).json({ error: rejected.error });
      return res.status(200).json({ success: true, message: 'Payout rejected' });
    }
    if (action !== 'approve' && action !== 'record_manual') {
      return res.status(400).json({ error: 'Invalid action' });
    }

    const claim = await deps.claimApproval(jobId, { recoverProcessing: action === 'record_manual' });
    if (claim.kind === 'missing_job') return res.status(404).json({ error: 'Job not found' });
    if (claim.kind === 'missing_invoice') return res.status(404).json({ error: 'Invoice not found' });
    if (claim.kind === 'rejected') return res.status(409).json({ error: claim.error });
    if (claim.kind === 'already') {
      return res.status(200).json({
        success: true,
        idempotent: true,
        workerAmount: claim.workerAmount,
        tufixFee: claim.tufixFee,
        message: 'Payout was already approved',
      });
    }

    const manualOnly = action === 'record_manual';
    const bankReference = typeof req.body?.bankReference === 'string'
      ? req.body.bankReference.trim().slice(0, 80)
      : '';
    const transfer = manualOnly
      ? { automatic: false }
      : await deps.transferToWorker({
          workerId: claim.workerId,
          workerAmount: claim.workerAmount,
          currency: claim.currency,
          jobId,
        });
    const payoutResult = stripUndefined(transfer.automatic
      ? { automatic: true, transferId: transfer.transferId, recordedBy: decoded.uid, bankReference }
      : { manual: true, error: transfer.error, recordedBy: decoded.uid, bankReference });

    try {
      await deps.finalizeApproval({
        jobId,
        invoiceId: claim.invoiceId,
        workerId: claim.workerId,
        workerAmount: claim.workerAmount,
        tufixFee: claim.tufixFee,
        currency: claim.currency,
        recordedBy: decoded.uid,
        bankReference,
        payoutResult,
      });
    } catch (error) {
      await deps.releaseClaim(jobId);
      throw error;
    }

    return res.status(200).json({
      success: true,
      workerAmount: claim.workerAmount,
      tufixFee: claim.tufixFee,
      payoutResult,
      message: payoutResult.manual
        ? `Manual payout recorded. Send ${claim.workerAmount} to the worker QR if you have not already.`
        : `Automatic transfer of ${claim.workerAmount} sent to worker.`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to process payout';
    console.error('Payout Approval Error:', message);
    return res.status(500).json({ error: message });
  }
}
