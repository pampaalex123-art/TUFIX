import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAdminAuth, getAdminDb } from '../firebaseAdmin.js';
import { applyCors, bearerToken } from '../http.js';
import { hasAdminClaim } from '../security/adminClaim.js';
import { chargeFromInvoice, invoiceClientId } from './amounts.js';
import { canAdminConfirmBolivia, canConfirmCompletionDuringDispute, canConfirmHeldJob, canSubmitBoliviaPayment } from './escrowState.js';
import { holdInvoiceFromVerifiedPayment } from './holdInvoice.js';

export interface EscrowDeps {
  verifyIdToken: (token: string) => Promise<{ uid: string; admin?: unknown }>;
  loadInvoice: (invoiceId: string) => Promise<Record<string, unknown> | null>;
  loadJob: (jobId: string) => Promise<Record<string, unknown> | null>;
  loadDisputesForJob: (jobId: string) => Promise<Array<Record<string, unknown>>>;
  submitBolivia: (input: {
    invoiceId: string;
    jobId: string;
    method: string;
    reference: string;
  }) => Promise<void>;
  confirmBolivia: (input: {
    invoiceId: string;
    jobId: string;
    workerId: string;
    adminUid: string;
  }) => Promise<{ alreadyHeld: boolean }>;
  confirmCompletion: (input: {
    invoiceId: string;
    jobId: string;
    clientUid: string;
  }) => Promise<{ alreadyConfirmed: boolean }>;
}

export function productionEscrowDeps(): EscrowDeps {
  const db = () => getAdminDb();
  return {
    verifyIdToken: async (token) => {
      const decoded = await getAdminAuth().verifyIdToken(token);
      return { uid: decoded.uid, admin: decoded.admin };
    },
    loadInvoice: async (invoiceId) => {
      const snap = await db().collection('invoices').doc(invoiceId).get();
      return snap.exists ? (snap.data() as Record<string, unknown>) : null;
    },
    loadJob: async (jobId) => {
      const snap = await db().collection('jobRequests').doc(jobId).get();
      return snap.exists ? (snap.data() as Record<string, unknown>) : null;
    },
    loadDisputesForJob: async (jobId) => {
      const snap = await db().collection('disputes').where('jobId', '==', jobId).get();
      return snap.docs.map((docSnap) => ({ id: docSnap.id, ...(docSnap.data() as Record<string, unknown>) }));
    },
    submitBolivia: async ({ invoiceId, jobId, method, reference }) => {
      const now = new Date().toISOString();
      await db().collection('invoices').doc(invoiceId).update({
        boliviaPaymentMethod: method,
        boliviaPaymentReference: reference,
        boliviaPaymentPendingAt: now,
        boliviaPaymentStatus: 'pending_verification',
      });
      if (jobId) {
        await db().collection('jobRequests').doc(jobId).update({
          boliviaPaymentPending: true,
          boliviaPaymentMethod: method,
        });
      }
    },
    confirmBolivia: async ({ invoiceId, jobId, workerId, adminUid }) => {
      const held = await holdInvoiceFromVerifiedPayment(db(), {
        invoiceId,
        jobId,
        workerId,
        provider: 'bolivia',
        providerPaymentId: `admin_${adminUid}_${invoiceId}`,
        paidAmount: 0,
        paidCurrency: '',
        eventId: `bolivia_confirm_${invoiceId}`,
      });
      if (held.ok === false) throw new Error(held.error);
      await db().collection('invoices').doc(invoiceId).update({
        boliviaPaymentStatus: 'verified',
        boliviaPaymentVerifiedAt: new Date().toISOString(),
        boliviaPaymentVerifiedBy: adminUid,
      });
      return { alreadyHeld: held.alreadyHeld };
    },
    confirmCompletion: async ({ invoiceId, jobId, clientUid }) => {
      const now = new Date().toISOString();
      return db().runTransaction(async (tx) => {
        const invoiceRef = db().collection('invoices').doc(invoiceId);
        const invoiceSnap = await tx.get(invoiceRef);
        if (!invoiceSnap.exists) throw new Error('Invoice not found');
        const data = invoiceSnap.data() as Record<string, unknown>;
        if (invoiceClientId(data) !== clientUid) throw new Error('Only the invoice client can confirm completion');
        const gate = canConfirmHeldJob({ status: typeof data.status === 'string' ? data.status : '' });
        if (gate.ok === false) throw new Error(gate.error);

        if (jobId) {
          const jobRef = db().collection('jobRequests').doc(jobId);
          const jobSnap = await tx.get(jobRef);
          const disputeQuery = db().collection('disputes').where('jobId', '==', jobId);
          const disputeSnap = await tx.get(disputeQuery);
          const disputes = disputeSnap.docs.map((docSnap) => docSnap.data() as Record<string, unknown>);
          const linkedDisputeId = typeof jobSnap.data()?.disputeId === 'string' ? String(jobSnap.data()?.disputeId) : '';
          if (linkedDisputeId && !disputeSnap.docs.some((docSnap) => docSnap.id === linkedDisputeId)) {
            const linked = await tx.get(db().collection('disputes').doc(linkedDisputeId));
            disputes.push(linked.exists ? (linked.data() as Record<string, unknown>) : { status: 'open' });
          }
          const disputeGate = canConfirmCompletionDuringDispute({ disputes });
          if (disputeGate.ok === false) throw new Error(disputeGate.error);
          if (jobSnap.exists && jobSnap.data()?.client_confirmed === true && jobSnap.data()?.status === 'completed') {
            return { alreadyConfirmed: true };
          }
          tx.update(jobRef, {
            status: 'completed',
            client_confirmed: true,
            clientConfirmedAt: now,
            finalPrice: data.total,
          });
        }
        return { alreadyConfirmed: false };
      });
    },
  };
}

export async function handleEscrowAction(
  req: VercelRequest,
  res: VercelResponse,
  deps: EscrowDeps = productionEscrowDeps(),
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
  if (!caller.uid) return res.status(401).json({ error: 'Unauthorized' });

  const action = typeof req.body?.action === 'string' ? req.body.action : '';
  const invoiceId = typeof req.body?.invoiceId === 'string' ? req.body.invoiceId.trim() : '';
  if (!invoiceId) return res.status(400).json({ error: 'invoiceId is required' });

  const invoice = await deps.loadInvoice(invoiceId);
  const charge = chargeFromInvoice(invoiceId, invoice);
  if (!charge || !invoice) return res.status(404).json({ error: 'Invoice not found' });

  try {
    if (action === 'submit_bolivia') {
      if (charge.clientId !== caller.uid) return res.status(403).json({ error: 'Only the invoice client can submit payment' });
      const gate = canSubmitBoliviaPayment(charge);
      if (gate.ok === false) return res.status(409).json({ error: gate.error });
      const method = typeof req.body?.method === 'string' ? req.body.method : 'simple_qr';
      const reference = typeof req.body?.reference === 'string' ? req.body.reference : `TUFIX-${invoiceId.slice(-6)}`;
      await deps.submitBolivia({ invoiceId, jobId: charge.jobId, method, reference });
      return res.status(200).json({
        success: true,
        status: 'pending',
        boliviaPaymentStatus: 'pending_verification',
      });
    }

    if (action === 'confirm_bolivia') {
      if (!hasAdminClaim(caller)) return res.status(403).json({ error: 'Forbidden: Admins only' });
      const gate = canAdminConfirmBolivia(charge);
      if (gate.ok === false) return res.status(409).json({ error: gate.error });
      const result = await deps.confirmBolivia({
        invoiceId,
        jobId: charge.jobId,
        workerId: charge.workerId,
        adminUid: caller.uid,
      });
      return res.status(200).json({ success: true, status: 'held', alreadyHeld: result.alreadyHeld });
    }

    if (action === 'confirm_completion' || action === 'release') {
      if (charge.clientId !== caller.uid && !hasAdminClaim(caller)) {
        return res.status(403).json({ error: 'Only the invoice client can confirm completion' });
      }
      const job = charge.jobId ? await deps.loadJob(charge.jobId) : null;
      const disputes = charge.jobId ? await deps.loadDisputesForJob(charge.jobId) : [];
      if (job?.disputeId && typeof job.disputeId === 'string' && !disputes.some((item) => item.id === job.disputeId)) {
        disputes.push({ id: job.disputeId, status: 'open' });
      }
      const disputeGate = canConfirmCompletionDuringDispute({ disputes });
      if (disputeGate.ok === false) return res.status(409).json({ error: disputeGate.error });
      const gate = canConfirmHeldJob(charge);
      if (gate.ok === false) return res.status(409).json({ error: gate.error });
      const result = await deps.confirmCompletion({
        invoiceId,
        jobId: charge.jobId,
        clientUid: charge.clientId,
      });
      return res.status(200).json({
        success: true,
        status: 'held',
        alreadyConfirmed: result.alreadyConfirmed,
      });
    }

    return res.status(400).json({ error: 'Unknown escrow action' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Escrow action failed';
    const status = message.includes('Only the invoice client')
      ? 403
      : message.includes('Only a held invoice') || message.includes('dispute is open')
        ? 409
        : 500;
    return res.status(status).json({ error: message });
  }
}
