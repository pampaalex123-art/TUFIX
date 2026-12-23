import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAdminDb } from '../firebaseAdmin.js';
import { firstQueryValue } from '../http.js';
import { amountsMatchMajor, chargeFromInvoice } from './amounts.js';
import { currenciesMatch } from './currency.js';
import { holdInvoiceFromVerifiedPayment } from './holdInvoice.js';
import { verifyMercadoPagoSignature } from './mpSignature.js';

export interface MercadoPagoPaymentSnapshot {
  id: string | number;
  status?: string;
  transaction_amount?: number;
  currency_id?: string;
  external_reference?: string;
  metadata?: { invoiceId?: string; invoice_id?: string; jobId?: string };
}

export interface MercadoPagoWebhookDeps {
  fetchPayment: (paymentId: string) => Promise<MercadoPagoPaymentSnapshot | null>;
  loadInvoice: (invoiceId: string) => Promise<Record<string, unknown> | null>;
  holdPaidInvoice: (input: Parameters<typeof holdInvoiceFromVerifiedPayment>[1]) => ReturnType<typeof holdInvoiceFromVerifiedPayment>;
  webhookSecret: string | undefined;
}

function headerValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] || '';
  return value || '';
}

function paymentIdFromRequest(req: VercelRequest): string {
  const body = (req.body || {}) as Record<string, unknown>;
  const data = body.data && typeof body.data === 'object' ? body.data as Record<string, unknown> : {};
  return (
    firstQueryValue(req.query?.['data.id'] as string | string[] | undefined) ||
    firstQueryValue(req.query?.id as string | string[] | undefined) ||
    (typeof data.id === 'string' || typeof data.id === 'number' ? String(data.id) : '') ||
    (typeof body.id === 'string' || typeof body.id === 'number' ? String(body.id) : '')
  );
}

export function productionMercadoPagoWebhookDeps(): MercadoPagoWebhookDeps {
  return {
    fetchPayment: async (paymentId) => {
      const accessToken = process.env.MP_ACCESS_TOKEN || process.env.MERCADOPAGO_ACCESS_TOKEN;
      if (!accessToken) throw new Error('MP_ACCESS_TOKEN is not configured');
      const response = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) return null;
      return await response.json() as MercadoPagoPaymentSnapshot;
    },
    loadInvoice: async (invoiceId) => {
      const snap = await getAdminDb().collection('invoices').doc(invoiceId).get();
      return snap.exists ? (snap.data() as Record<string, unknown>) : null;
    },
    holdPaidInvoice: (input) => holdInvoiceFromVerifiedPayment(getAdminDb(), input),
    webhookSecret: process.env.MERCADOPAGO_WEBHOOK_SECRET,
  };
}

export async function handleMercadoPagoWebhook(
  req: VercelRequest,
  res: VercelResponse,
  deps: MercadoPagoWebhookDeps = productionMercadoPagoWebhookDeps(),
) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const paymentId = paymentIdFromRequest(req);
  if (!paymentId) return res.status(200).json({ received: true, ignored: true });

  const signature = verifyMercadoPagoSignature({
    secret: deps.webhookSecret,
    signatureHeader: headerValue(req.headers['x-signature'] as string | string[] | undefined),
    requestId: headerValue(req.headers['x-request-id'] as string | string[] | undefined),
    dataId: paymentId,
  });
  if (signature.ok === false) return res.status(401).json({ error: signature.error });

  try {
    const payment = await deps.fetchPayment(paymentId);
    if (!payment) return res.status(404).json({ error: 'Payment not found' });
    if (payment.status !== 'approved') {
      return res.status(200).json({ received: true, status: payment.status || 'unknown' });
    }

    const invoiceId =
      payment.metadata?.invoiceId ||
      payment.metadata?.invoice_id ||
      payment.external_reference ||
      '';
    if (!invoiceId) return res.status(200).json({ received: true, ignored: true });

    const invoice = await deps.loadInvoice(invoiceId);
    const charge = chargeFromInvoice(invoiceId, invoice);
    if (!charge) {
      // Legacy preferences used jobId as external_reference. Do not guess a price.
      return res.status(200).json({ received: true, ignored: true, reason: 'invoice_not_found' });
    }

    const paidAmount = Number(payment.transaction_amount);
    if (!amountsMatchMajor(paidAmount, charge.total) || !currenciesMatch(payment.currency_id, charge.currency)) {
      return res.status(400).json({ error: 'Paid amount or currency does not match the invoice' });
    }

    const held = await deps.holdPaidInvoice({
      invoiceId,
      jobId: charge.jobId,
      workerId: charge.workerId,
      provider: 'mercadopago',
      providerPaymentId: String(payment.id),
      paidAmount: charge.total,
      paidCurrency: charge.currency,
      eventId: `mercadopago_${payment.id}`,
    });
    if (held.ok === false) return res.status(held.status).json({ error: held.error });
    return res.status(200).json({ received: true, alreadyHeld: held.alreadyHeld });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Webhook processing failed';
    console.error('Mercado Pago webhook error:', message);
    return res.status(500).json({ error: message });
  }
}
