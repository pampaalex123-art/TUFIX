import type { VercelRequest, VercelResponse } from '@vercel/node';
import Stripe from 'stripe';
import { getAdminDb } from '../firebaseAdmin.js';
import { amountsMatchMinor, chargeFromInvoice } from './amounts.js';
import { currenciesMatch } from './currency.js';
import { holdInvoiceFromVerifiedPayment } from './holdInvoice.js';

export interface StripeWebhookDeps {
  constructEvent: (rawBody: Buffer, signature: string, secret: string) => Stripe.Event;
  loadInvoice: (invoiceId: string) => Promise<Record<string, unknown> | null>;
  holdPaidInvoice: (
    input: Parameters<typeof holdInvoiceFromVerifiedPayment>[1],
  ) => ReturnType<typeof holdInvoiceFromVerifiedPayment>;
  markExpired: (invoiceId: string, sessionId: string) => Promise<void>;
}

const getRawBody = (req: VercelRequest): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });

export function productionStripeWebhookDeps(): StripeWebhookDeps {
  return {
    constructEvent: (rawBody, signature, secret) => {
      const key = process.env.STRIPE_SECRET_KEY;
      if (!key) throw new Error('STRIPE_SECRET_KEY not configured');
      const stripe = new Stripe(key, { apiVersion: '2024-06-20' });
      return stripe.webhooks.constructEvent(rawBody, signature, secret);
    },
    loadInvoice: async (invoiceId) => {
      const snap = await getAdminDb().collection('invoices').doc(invoiceId).get();
      return snap.exists ? (snap.data() as Record<string, unknown>) : null;
    },
    holdPaidInvoice: (input) => holdInvoiceFromVerifiedPayment(getAdminDb(), input),
    markExpired: async (invoiceId, sessionId) => {
      await getAdminDb().collection('invoices').doc(invoiceId).update({
        stripeSessionExpired: true,
        stripeSessionId: sessionId,
      });
    },
  };
}

export async function handleStripeWebhook(
  req: VercelRequest,
  res: VercelResponse,
  deps: StripeWebhookDeps = productionStripeWebhookDeps(),
  rawBody?: Buffer,
) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) return res.status(500).json({ error: 'Webhook secret not configured' });

  let event: Stripe.Event;
  try {
    const body = rawBody ?? await getRawBody(req);
    const sig = req.headers['stripe-signature'];
    const signature = Array.isArray(sig) ? sig[0] : sig;
    if (!signature) return res.status(400).json({ error: 'Missing Stripe signature' });
    event = deps.constructEvent(body, signature, webhookSecret);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'invalid signature';
    console.error('Stripe webhook signature error:', message);
    return res.status(400).json({ error: `Webhook Error: ${message}` });
  }

  try {
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      const invoiceId = session.metadata?.invoiceId;
      if (!invoiceId) {
        console.warn('No invoiceId in session metadata');
        return res.status(200).json({ received: true });
      }

      const invoice = await deps.loadInvoice(invoiceId);
      const charge = chargeFromInvoice(invoiceId, invoice);
      if (!charge) return res.status(404).json({ error: 'Invoice not found' });

      const paidMinor = session.amount_total || 0;
      const paidCurrency = session.currency || '';
      if (!amountsMatchMinor(paidMinor, charge.total) || !currenciesMatch(paidCurrency, charge.currency)) {
        console.error('Stripe webhook amount/currency mismatch', {
          invoiceId,
          paidMinor,
          paidCurrency,
          expectedTotal: charge.total,
          expectedCurrency: charge.currency,
        });
        return res.status(400).json({ error: 'Paid amount or currency does not match the invoice' });
      }

      const held = await deps.holdPaidInvoice({
        invoiceId,
        jobId: session.metadata?.jobId || charge.jobId,
        workerId: session.metadata?.workerId || charge.workerId,
        provider: 'stripe',
        providerPaymentId: session.id,
        paidAmount: charge.total,
        paidCurrency: charge.currency,
        eventId: `stripe_${event.id}`,
      });
      if (held.ok === false) return res.status(held.status).json({ error: held.error });
    }

    if (event.type === 'checkout.session.expired') {
      const session = event.data.object as Stripe.Checkout.Session;
      const invoiceId = session.metadata?.invoiceId;
      if (invoiceId) await deps.markExpired(invoiceId, session.id);
    }

    return res.status(200).json({ received: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Webhook processing failed';
    console.error('Stripe webhook processing error:', message);
    return res.status(500).json({ error: message });
  }
}
