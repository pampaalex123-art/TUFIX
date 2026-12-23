import type { Firestore } from 'firebase-admin/firestore';
import { chargeFromInvoice, type InvoiceCharge } from './amounts.js';
import { canMarkHeldFromProvider } from './escrowState.js';

export interface HoldPaymentInput {
  invoiceId: string;
  jobId?: string;
  workerId?: string;
  provider: 'stripe' | 'mercadopago' | 'bolivia';
  providerPaymentId: string;
  paidAmount: number;
  paidCurrency: string;
  eventId: string;
}

export async function holdInvoiceFromVerifiedPayment(
  db: Firestore,
  input: HoldPaymentInput,
): Promise<{ ok: true; alreadyHeld: boolean; charge: InvoiceCharge } | { ok: false; status: number; error: string }> {
  const eventRef = db.collection('processedPaymentEvents').doc(input.eventId);
  const invoiceRef = db.collection('invoices').doc(input.invoiceId);

  return db.runTransaction(async (tx) => {
    const eventSnap = await tx.get(eventRef);
    const invoiceSnap = await tx.get(invoiceRef);
    if (!invoiceSnap.exists) return { ok: false as const, status: 404, error: 'Invoice not found' };

    const charge = chargeFromInvoice(input.invoiceId, invoiceSnap.data() as Record<string, unknown>);
    if (!charge) return { ok: false as const, status: 400, error: 'Invoice amount is invalid' };

    if (eventSnap.exists) {
      return { ok: true as const, alreadyHeld: true, charge };
    }

    const gate = canMarkHeldFromProvider(charge);
    if (gate.ok === false) return { ok: false as const, status: 409, error: gate.error };

    const now = new Date().toISOString();
    const transactionId = `${input.provider}_${input.providerPaymentId}`;
    const jobId = input.jobId || charge.jobId;
    const workerId = input.workerId || charge.workerId;

    tx.set(eventRef, {
      provider: input.provider,
      invoiceId: input.invoiceId,
      paymentId: input.providerPaymentId,
      processedAt: now,
    });

    if (gate.alreadyHeld) {
      return { ok: true as const, alreadyHeld: true, charge };
    }

    const invoiceUpdate: Record<string, unknown> = {
      status: 'held',
      paidAt: now,
      transactionId,
      paymentProvider: input.provider,
      providerPaymentId: input.providerPaymentId,
    };
    if (input.provider === 'bolivia') invoiceUpdate.boliviaPaymentStatus = 'verified';
    tx.update(invoiceRef, invoiceUpdate);

    if (jobId) {
      tx.update(db.collection('jobRequests').doc(jobId), {
        paymentStatus: 'paid',
        paymentProvider: input.provider,
        paidAt: now,
        boliviaPaymentPending: false,
      });
    }

    tx.set(db.collection('transactions').doc(transactionId), {
      id: transactionId,
      invoiceId: input.invoiceId,
      jobId,
      clientId: charge.clientId,
      workerId,
      amount: charge.total,
      subtotal: charge.subtotal,
      platformFee: charge.platformFee,
      total: charge.total,
      currency: charge.currency,
      status: 'held',
      paidAt: now,
      provider: input.provider,
    });

    if (workerId) {
      tx.set(db.collection('notifications').doc(`notif-${input.provider}-${input.providerPaymentId}`), {
        userId: workerId,
        type: 'status_update',
        message: '¡Pago recibido! Los fondos están asegurados y serán liberados cuando completen el trabajo.',
        isRead: false,
        timestamp: now,
        relatedEntityId: jobId || input.invoiceId,
      });
    }

    return { ok: true as const, alreadyHeld: false, charge };
  });
}
