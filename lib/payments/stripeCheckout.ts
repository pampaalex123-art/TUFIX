import type { VercelRequest, VercelResponse } from '@vercel/node';
import Stripe from 'stripe';
import { getAdminAuth, getAdminDb } from '../firebaseAdmin.js';
import { applyCors, bearerToken } from '../http.js';
import { chargeFromInvoice, stripeUnitAmount } from './amounts.js';

export interface StripeCheckoutDeps {
  verifyIdToken: (token: string) => Promise<{ uid: string }>;
  loadInvoice: (invoiceId: string) => Promise<Record<string, unknown> | null>;
  createSession: (input: {
    invoiceId: string;
    jobId: string;
    workerId: string;
    total: number;
    currency: string;
    description: string;
    customerEmail?: string;
  }) => Promise<{ id: string; url: string | null }>;
}

export function productionStripeCheckoutDeps(): StripeCheckoutDeps {
  return {
    verifyIdToken: async (token) => {
      const decoded = await getAdminAuth().verifyIdToken(token);
      return { uid: decoded.uid };
    },
    loadInvoice: async (invoiceId) => {
      const snap = await getAdminDb().collection('invoices').doc(invoiceId).get();
      return snap.exists ? (snap.data() as Record<string, unknown>) : null;
    },
    createSession: async (input) => {
      const key = process.env.STRIPE_SECRET_KEY;
      if (!key) throw new Error('STRIPE_SECRET_KEY is not configured');
      const stripe = new Stripe(key, { apiVersion: '2024-06-20' });
      const baseUrl = process.env.APP_URL || 'https://tufix.vercel.app';
      const session = await stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        mode: 'payment',
        line_items: [
          {
            price_data: {
              currency: input.currency.toLowerCase(),
              product_data: {
                name: input.description,
                description: `Factura #${input.invoiceId.slice(-6)} — TUFIX`,
                images: ['https://tufix.vercel.app/favicon.ico'],
              },
              unit_amount: stripeUnitAmount(input.total),
            },
            quantity: 1,
          },
        ],
        customer_email: input.customerEmail || undefined,
        metadata: {
          invoiceId: input.invoiceId,
          jobId: input.jobId,
          workerId: input.workerId,
          expectedAmount: String(input.total),
          expectedCurrency: input.currency,
          tufixReference: `TUFIX-${input.invoiceId.slice(-6)}`,
        },
        success_url: `${baseUrl}/payment-status?status=success&invoiceId=${input.invoiceId}&jobId=${input.jobId}&provider=stripe&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${baseUrl}/payment-status?status=cancelled&invoiceId=${input.invoiceId}&jobId=${input.jobId}&provider=stripe`,
      });
      return { id: session.id, url: session.url };
    },
  };
}

export async function handleStripeCreateSession(
  req: VercelRequest,
  res: VercelResponse,
  deps: StripeCheckoutDeps = productionStripeCheckoutDeps(),
) {
  applyCors(req, res, ['POST', 'OPTIONS']);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const token = bearerToken(req);
  if (!token) return res.status(401).json({ error: 'Unauthorized' });

  let uid = '';
  try {
    uid = (await deps.verifyIdToken(token)).uid;
  } catch {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (!uid) return res.status(401).json({ error: 'Unauthorized' });

  const invoiceId = typeof req.body?.invoiceId === 'string' ? req.body.invoiceId.trim() : '';
  if (!invoiceId) return res.status(400).json({ error: 'invoiceId is required' });

  const invoice = await deps.loadInvoice(invoiceId);
  const charge = chargeFromInvoice(invoiceId, invoice);
  if (!charge) return res.status(404).json({ error: 'Invoice not found' });
  if (charge.clientId !== uid) return res.status(403).json({ error: 'Only the invoice client can pay' });
  if (charge.status !== 'pending') return res.status(409).json({ error: 'Invoice is not awaiting payment' });

  try {
    const session = await deps.createSession({
      invoiceId,
      jobId: charge.jobId,
      workerId: charge.workerId,
      total: charge.total,
      currency: charge.currency,
      description: `Pago de Servicio TUFIX - #${invoiceId.slice(-6)}`,
      customerEmail: typeof req.body?.customerEmail === 'string' ? req.body.customerEmail : undefined,
    });
    return res.status(200).json({ sessionId: session.id, url: session.url });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create Stripe session';
    console.error('Stripe create-session error:', message);
    return res.status(500).json({ error: message });
  }
}
