import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAdminAuth, getAdminDb } from '../firebaseAdmin.js';
import { applyCors, bearerToken } from '../http.js';
import { hasAdminClaim } from '../security/adminClaim.js';
import { chargeFromInvoice } from './amounts.js';
import { canOpenDispute } from './disputeWindow.js';
import { disputeMatchesJob, invoiceMatchesJob, jobClientId } from './jobParties.js';
import { isBoliviaQrPayment, nextDisputeFundState } from './disputeFunds.js';
import {
  SETTLEMENT_COLLECTION,
  SETTLEMENT_SCHEMA_VERSION,
  SETTLEMENT_WRITTEN_BY,
  isServerSettlement,
  settlementFromDoc,
  type DisputeSettlement,
  type SettlementAction,
} from './disputeSettlement.js';
import { computeSettlementAmounts } from './settlementMath.js';

export interface DisputeActionDeps {
  verifyIdToken: (token: string) => Promise<{ uid: string; admin?: unknown }>;
  raiseDispute: (input: {
    jobId: string;
    reason: string;
    callerUid: string;
    raisedByType: 'user' | 'worker';
  }) => Promise<
    | { kind: 'created'; disputeId: string }
    | { kind: 'existing'; disputeId: string }
    | { kind: 'rejected'; status: number; error: string }
  >;
  resolveDispute: (input: {
    disputeId: string;
    resolution: string;
    fundAction: SettlementAction;
    partialAmount?: number;
    adminUid: string;
  }) => Promise<
    | { kind: 'resolved'; settlement: DisputeSettlement; idempotent: boolean }
    | { kind: 'rejected'; status: number; error: string }
  >;
  recordRefund: (input: {
    jobId: string;
    adminUid: string;
    bankReference?: string;
  }) => Promise<
    | { kind: 'recorded'; settlement: DisputeSettlement; idempotent: boolean }
    | { kind: 'rejected'; status: number; error: string }
  >;
}

function isSettlementAction(value: unknown): value is SettlementAction {
  return value === 'release_full' || value === 'refund_full' || value === 'refund_partial';
}

export function productionDisputeActionDeps(): DisputeActionDeps {
  const db = () => getAdminDb();
  return {
    verifyIdToken: async (token) => {
      const decoded = await getAdminAuth().verifyIdToken(token);
      return { uid: decoded.uid, admin: decoded.admin };
    },
    raiseDispute: async ({ jobId, reason, callerUid, raisedByType }) => {
      return db().runTransaction(async (tx) => {
        const jobRef = db().collection('jobRequests').doc(jobId);
        const jobSnap = await tx.get(jobRef);
        if (!jobSnap.exists) return { kind: 'rejected' as const, status: 404, error: 'Job not found' };
        const job = jobSnap.data() as Record<string, unknown>;
        const clientId = jobClientId(job);
        const workerId = typeof job.workerId === 'string' ? job.workerId : '';
        if (callerUid !== clientId && callerUid !== workerId) {
          return { kind: 'rejected' as const, status: 403, error: 'Only the job client or worker can open a dispute' };
        }
        const existingId = typeof job.disputeId === 'string' ? job.disputeId.trim() : '';
        if (existingId) {
          return { kind: 'existing' as const, disputeId: existingId };
        }
        const disputeQuery = db().collection('disputes').where('jobId', '==', jobId);
        const disputeSnap = await tx.get(disputeQuery);
        const matchingExisting = disputeSnap.docs.find((docSnap) => disputeMatchesJob({
          jobId,
          job,
          dispute: docSnap.data() as Record<string, unknown>,
        }));
        if (matchingExisting) {
          tx.update(jobRef, { disputeId: matchingExisting.id });
          return { kind: 'existing' as const, disputeId: matchingExisting.id };
        }
        const invoiceId = typeof job.invoiceId === 'string' ? job.invoiceId : '';
        if (!invoiceId) {
          return { kind: 'rejected' as const, status: 409, error: 'A dispute can be opened only after payment is verified and held' };
        }
        const invoiceSnap = await tx.get(db().collection('invoices').doc(invoiceId));
        if (!invoiceSnap.exists) {
          return { kind: 'rejected' as const, status: 404, error: 'Invoice not found' };
        }
        const invoice = invoiceSnap.data() as Record<string, unknown>;
        if (!invoiceMatchesJob({ jobId, job, invoiceId, invoice })) {
          return { kind: 'rejected' as const, status: 409, error: 'Invoice does not belong to this job' };
        }
        const gate = canOpenDispute({
          invoiceStatus: typeof invoice.status === 'string' ? invoice.status : '',
          jobStatus: typeof job.status === 'string' ? job.status : '',
          adminPayoutStatus: typeof job.adminPayoutStatus === 'string' ? job.adminPayoutStatus : '',
          existingDisputeId: existingId,
        });
        if (gate.ok === false) {
          return { kind: 'rejected' as const, status: 409, error: gate.error };
        }
        const disputeId = `disp-${jobId}`;
        const disputeRef = db().collection('disputes').doc(disputeId);
        const existingDispute = await tx.get(disputeRef);
        if (existingDispute.exists) {
          if (!disputeMatchesJob({ jobId, job, dispute: existingDispute.data() as Record<string, unknown> })) {
            return { kind: 'rejected' as const, status: 409, error: 'A mismatched dispute record cannot be used for this job' };
          }
          tx.update(jobRef, { disputeId });
          return { kind: 'existing' as const, disputeId };
        }
        const now = new Date().toISOString();
        tx.set(disputeRef, {
          id: disputeId,
          jobId,
          raisedById: callerUid,
          clientId,
          workerId,
          invoiceId,
          raisedByType: callerUid === workerId ? 'worker' : raisedByType,
          reason,
          status: 'open',
          messages: [],
          createdAt: now,
        });
        tx.update(jobRef, { disputeId });
        return { kind: 'created' as const, disputeId };
      });
    },
    resolveDispute: async ({ disputeId, resolution, fundAction, partialAmount, adminUid }) => {
      return db().runTransaction(async (tx) => {
        const disputeRef = db().collection('disputes').doc(disputeId);
        const disputeSnap = await tx.get(disputeRef);
        if (!disputeSnap.exists) return { kind: 'rejected' as const, status: 404, error: 'Dispute not found' };
        const dispute = disputeSnap.data() as Record<string, unknown>;
        const jobId = typeof dispute.jobId === 'string' ? dispute.jobId : '';
        if (!jobId) return { kind: 'rejected' as const, status: 409, error: 'Dispute is missing a job' };
        const jobRef = db().collection('jobRequests').doc(jobId);
        const jobSnap = await tx.get(jobRef);
        if (!jobSnap.exists) return { kind: 'rejected' as const, status: 404, error: 'Job not found' };
        const job = jobSnap.data() as Record<string, unknown>;
        if (!disputeMatchesJob({ jobId, job, dispute })) {
          return { kind: 'rejected' as const, status: 409, error: 'Dispute parties do not match this job' };
        }
        const invoiceId = typeof job.invoiceId === 'string' ? job.invoiceId : '';
        if (!invoiceId) return { kind: 'rejected' as const, status: 404, error: 'Invoice not found' };
        const invoiceRef = db().collection('invoices').doc(invoiceId);
        const invoiceSnap = await tx.get(invoiceRef);
        if (!invoiceSnap.exists) return { kind: 'rejected' as const, status: 404, error: 'Invoice not found' };
        const invoice = invoiceSnap.data() as Record<string, unknown>;
        const charge = chargeFromInvoice(invoiceId, invoice);
        if (!charge) return { kind: 'rejected' as const, status: 404, error: 'Invoice not found' };
        if (!invoiceMatchesJob({ jobId, job, invoiceId, invoice })) {
          return { kind: 'rejected' as const, status: 409, error: 'Invoice does not belong to this job' };
        }

        const settlementRef = db().collection(SETTLEMENT_COLLECTION).doc(jobId);
        const settlementSnap = await tx.get(settlementRef);
        if (settlementSnap.exists) {
          const existing = settlementFromDoc(jobId, settlementSnap.data() as Record<string, unknown>);
          if (existing) {
            return { kind: 'resolved' as const, settlement: existing, idempotent: true };
          }
          return { kind: 'rejected' as const, status: 409, error: 'A settlement record already exists and cannot be replaced' };
        }

        if (job.adminPayoutStatus === 'approved' || invoice.status === 'released') {
          return { kind: 'rejected' as const, status: 409, error: 'Cannot resolve funds after a payout was recorded' };
        }

        let amounts;
        try {
          amounts = computeSettlementAmounts({
            total: charge.total,
            platformFee: charge.platformFee,
            action: fundAction,
            partialRefundAmount: partialAmount,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Invalid settlement amounts';
          return { kind: 'rejected' as const, status: 400, error: message };
        }

        const relatedTxQuery = db().collection('transactions').where('invoiceId', '==', invoiceId);
        const relatedTxSnap = await tx.get(relatedTxQuery);
        const relatedTxDoc = relatedTxSnap.docs[0];
        const relatedTx = relatedTxDoc ? (relatedTxDoc.data() as Record<string, unknown>) : null;
        const fundState = nextDisputeFundState({
          invoice: {
            status: typeof invoice.status === 'string' ? invoice.status : '',
            currency: charge.currency,
            paymentProvider: typeof invoice.paymentProvider === 'string' ? invoice.paymentProvider : undefined,
            boliviaPaymentMethod: typeof invoice.boliviaPaymentMethod === 'string' ? invoice.boliviaPaymentMethod : undefined,
            boliviaPaymentStatus: typeof invoice.boliviaPaymentStatus === 'string' ? invoice.boliviaPaymentStatus : undefined,
            transactionId: typeof invoice.transactionId === 'string' ? invoice.transactionId : undefined,
          },
          job: { adminPayoutStatus: typeof job.adminPayoutStatus === 'string' ? job.adminPayoutStatus : '' },
          transaction: relatedTx ? { status: typeof relatedTx.status === 'string' ? relatedTx.status : '' } : null,
          fundAction,
          partialAmount: amounts.refundAmount,
        });

        const now = new Date().toISOString();
        const bolivia = isBoliviaQrPayment({
          paymentProvider: typeof invoice.paymentProvider === 'string' ? invoice.paymentProvider : undefined,
          boliviaPaymentMethod: typeof invoice.boliviaPaymentMethod === 'string' ? invoice.boliviaPaymentMethod : undefined,
          boliviaPaymentStatus: typeof invoice.boliviaPaymentStatus === 'string' ? invoice.boliviaPaymentStatus : undefined,
          transactionId: typeof invoice.transactionId === 'string' ? invoice.transactionId : undefined,
          currency: charge.currency,
        });
        const payoutAuthorized = fundAction === 'release_full' || fundAction === 'refund_partial';
        const settlement: DisputeSettlement = {
          id: jobId,
          jobId,
          disputeId,
          invoiceId,
          clientId: charge.clientId || jobClientId(job),
          workerId: charge.workerId || (typeof job.workerId === 'string' ? job.workerId : ''),
          action: fundAction,
          resolution,
          receivedAmount: amounts.receivedAmount,
          refundAmount: amounts.refundAmount,
          remainderHeld: amounts.remainderHeld,
          workerPayoutAmount: amounts.workerPayoutAmount,
          tufixFee: amounts.tufixFee,
          decidedBy: adminUid,
          decidedAt: now,
          writtenBy: SETTLEMENT_WRITTEN_BY,
          schemaVersion: SETTLEMENT_SCHEMA_VERSION,
          payoutAuthorized,
          refundTransferStatus: amounts.refundAmount > 0 ? 'pending' : 'not_required',
        };

        tx.set(settlementRef, settlement);
        tx.update(disputeRef, {
          status: 'resolved',
          resolution,
          resolvedAt: now,
          resolvedBy: adminUid,
          fundResolution: { action: fundAction, refundAmount: amounts.refundAmount },
        });

        const invoiceUpdate: Record<string, unknown> = {};
        if (fundAction === 'refund_full') {
          invoiceUpdate.status = 'refunded';
          invoiceUpdate.releasedAt = now;
        } else if (fundAction === 'refund_partial') {
          invoiceUpdate.status = 'partially_refunded';
          invoiceUpdate.releasedAt = now;
        } else if (!bolivia && !fundState.invoiceUnchanged) {
          invoiceUpdate.status = 'released';
          invoiceUpdate.releasedAt = now;
        }
        if (Object.keys(invoiceUpdate).length > 0) tx.update(invoiceRef, invoiceUpdate);

        if (relatedTxDoc && (fundAction !== 'release_full' || !bolivia)) {
          tx.update(relatedTxDoc.ref, {
            status: fundAction === 'release_full' ? 'released' : fundAction === 'refund_full' ? 'refunded' : 'partially_refunded',
            releasedAt: now,
            ...(amounts.refundAmount > 0 ? { refundAmount: amounts.refundAmount } : {}),
          });
        }

        const jobUpdate: Record<string, unknown> = {
          disputeResolvedAt: now,
          disputeResolvedBy: adminUid,
        };
        if (fundAction === 'refund_full') {
          jobUpdate.status = 'cancelled';
          jobUpdate.cancellationReason = 'Dispute resolved with a full refund';
        } else if (job.status !== 'completed') {
          jobUpdate.status = 'completed';
        }
        tx.update(jobRef, jobUpdate);

        return { kind: 'resolved' as const, settlement, idempotent: false };
      });
    },
    recordRefund: async ({ jobId, adminUid, bankReference }) => {
      return db().runTransaction(async (tx) => {
        const settlementRef = db().collection(SETTLEMENT_COLLECTION).doc(jobId);
        const settlementSnap = await tx.get(settlementRef);
        if (!settlementSnap.exists) {
          return { kind: 'rejected' as const, status: 404, error: 'No server settlement is recorded for this job' };
        }
        const settlement = settlementFromDoc(jobId, settlementSnap.data() as Record<string, unknown>);
        if (!settlement || !isServerSettlement(settlement)) {
          return { kind: 'rejected' as const, status: 409, error: 'Settlement record is not a server-written decision' };
        }
        if (settlement.refundAmount <= 0) {
          return { kind: 'rejected' as const, status: 409, error: 'This resolution does not include a refund' };
        }
        if (settlement.refundTransferStatus === 'recorded') {
          return { kind: 'recorded' as const, settlement, idempotent: true };
        }
        const now = new Date().toISOString();
        const next: DisputeSettlement = {
          ...settlement,
          refundTransferStatus: 'recorded',
          refundRecordedBy: adminUid,
          refundRecordedAt: now,
          refundBankReference: bankReference || '',
        };
        tx.update(settlementRef, {
          refundTransferStatus: 'recorded',
          refundRecordedBy: adminUid,
          refundRecordedAt: now,
          refundBankReference: bankReference || '',
        });
        return { kind: 'recorded' as const, settlement: next, idempotent: false };
      });
    },
  };
}

export async function handleRaiseDispute(
  req: VercelRequest,
  res: VercelResponse,
  deps: DisputeActionDeps = productionDisputeActionDeps(),
) {
  applyCors(req, res, ['POST', 'OPTIONS']);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const token = bearerToken(req);
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  let caller: { uid: string; admin?: unknown };
  try {
    caller = await deps.verifyIdToken(token);
  } catch {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const jobId = typeof req.body?.jobId === 'string' ? req.body.jobId.trim() : '';
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!jobId) return res.status(400).json({ error: 'jobId is required' });
  if (!reason) return res.status(400).json({ error: 'A dispute reason is required' });
  const raisedByType = req.body?.raisedByType === 'worker' ? 'worker' : 'user';
  const result = await deps.raiseDispute({ jobId, reason: reason.slice(0, 2000), callerUid: caller.uid, raisedByType });
  if (result.kind === 'rejected') return res.status(result.status).json({ error: result.error });
  if (result.kind === 'existing') {
    return res.status(200).json({
      success: true,
      existing: true,
      disputeId: result.disputeId,
      message: 'This job already has a dispute',
    });
  }
  return res.status(200).json({ success: true, disputeId: result.disputeId });
}

export async function handleAdminDisputeMoneyAction(
  req: VercelRequest,
  res: VercelResponse,
  deps: DisputeActionDeps = productionDisputeActionDeps(),
) {
  applyCors(req, res, ['POST', 'OPTIONS']);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const token = bearerToken(req);
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  let caller: { uid: string; admin?: unknown };
  try {
    caller = await deps.verifyIdToken(token);
  } catch {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (!hasAdminClaim(caller)) return res.status(403).json({ error: 'Forbidden: Admins only' });

  const action = typeof req.body?.action === 'string' ? req.body.action : '';
  if (action === 'resolve_dispute') {
    const disputeId = typeof req.body?.disputeId === 'string' ? req.body.disputeId.trim() : '';
    const resolution = typeof req.body?.resolution === 'string' ? req.body.resolution.trim() : '';
    const fundAction = req.body?.fundAction;
    if (!disputeId || !resolution || !isSettlementAction(fundAction)) {
      return res.status(400).json({ error: 'disputeId, resolution, and fundAction are required' });
    }
    const partialAmount = typeof req.body?.partialAmount === 'number' ? req.body.partialAmount : Number(req.body?.partialAmount);
    const result = await deps.resolveDispute({
      disputeId,
      resolution: resolution.slice(0, 4000),
      fundAction,
      partialAmount: Number.isFinite(partialAmount) ? partialAmount : undefined,
      adminUid: caller.uid,
    });
    if (result.kind === 'rejected') return res.status(result.status).json({ error: result.error });
    return res.status(200).json({
      success: true,
      idempotent: result.idempotent,
      settlement: result.settlement,
      message: 'Dispute decision recorded. Money has not been transferred yet.',
    });
  }

  if (action === 'record_refund') {
    const jobId = typeof req.body?.jobId === 'string' ? req.body.jobId.trim() : '';
    if (!jobId) return res.status(400).json({ error: 'jobId is required' });
    const bankReference = typeof req.body?.bankReference === 'string' ? req.body.bankReference.trim().slice(0, 80) : '';
    const result = await deps.recordRefund({ jobId, adminUid: caller.uid, bankReference });
    if (result.kind === 'rejected') return res.status(result.status).json({ error: result.error });
    return res.status(200).json({
      success: true,
      idempotent: result.idempotent,
      settlement: result.settlement,
      message: 'Manual refund transfer recorded.',
    });
  }

  return res.status(400).json({ error: 'Unknown dispute money action' });
}
