import type { VercelRequest, VercelResponse } from '@vercel/node';
import { MercadoPagoConfig, Preference } from 'mercadopago';
import { marketplaceFee } from '../../utils/platformFee.js';
import { getAdminAuth, getAdminDb } from '../firebaseAdmin.js';
import { applyCors, bearerToken } from '../http.js';
import { chargeFromInvoice } from './amounts.js';

export interface MercadoPagoPreferenceDeps {
  verifyIdToken: (token: string) => Promise<{ uid: string }>;
  loadInvoice: (invoiceId: string) => Promise<Record<string, unknown> | null>;
  createPreference: (input: {
    invoiceId: string;
    jobId: string;
    title: string;
    total: number;
    currency: string;
    payerEmail?: string;
  }) => Promise<{ id: string; init_point?: string; mobile_init_point?: string }>;
}

export function productionMercadoPagoPreferenceDeps(): MercadoPagoPreferenceDeps {
  return {
    verifyIdToken: async (token) => {
      const decoded = await getAdminAuth().verifyIdToken(token);
      return { uid: decoded.uid };
    },
    loadInvoice: async (invoiceId) => {
      const snap = await getAdminDb().collection('invoices').doc(invoiceId).get();
      return snap.exists ? (snap.data() as Record<string, unknown>) : null;
    },
    createPreference: async (input) => {
      const accessToken = process.env.MP_ACCESS_TOKEN || process.env.MERCADOPAGO_ACCESS_TOKEN;
      if (!accessToken) throw new Error('MP_ACCESS_TOKEN no está configurado en las variables de entorno.');
      const client = new MercadoPagoConfig({ accessToken });
      const preference = new Preference(client);
      const baseUrl = process.env.APP_URL || 'https://tufix.vercel.app';
      const result = await preference.create({
        body: {
          items: [
            {
              id: input.invoiceId,
              title: input.title,
              unit_price: input.total,
              quantity: 1,
              currency_id: input.currency,
            },
          ],
          payer: { email: input.payerEmail || 'pagos@tufix.app' },
          external_reference: input.invoiceId,
          metadata: { invoiceId: input.invoiceId, jobId: input.jobId },
          back_urls: {
            success: `${baseUrl}/payment-status?status=success&invoiceId=${input.invoiceId}&jobId=${input.jobId}&provider=mercadopago`,
            failure: `${baseUrl}/payment-status?status=failure&invoiceId=${input.invoiceId}&jobId=${input.jobId}&provider=mercadopago`,
            pending: `${baseUrl}/payment-status?status=pending&invoiceId=${input.invoiceId}&jobId=${input.jobId}&provider=mercadopago`,
          },
          auto_return: 'approved',
          notification_url: `${baseUrl}/api/mercadopago/webhook`,
        },
      }) as { id: string; init_point?: string; mobile_init_point?: string };
      return result;
    },
  };
}

export async function handleMercadoPagoCreatePreference(
  req: VercelRequest,
  res: VercelResponse,
  deps: MercadoPagoPreferenceDeps = productionMercadoPagoPreferenceDeps(),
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

  const invoiceId =
    (typeof req.body?.invoiceId === 'string' && req.body.invoiceId.trim()) ||
    (typeof req.body?.external_reference === 'string' && req.body.external_reference.trim()) ||
    '';
  if (!invoiceId) return res.status(400).json({ error: 'invoiceId is required' });

  const invoice = await deps.loadInvoice(invoiceId);
  const charge = chargeFromInvoice(invoiceId, invoice);
  if (!charge) {
    // Older clients sent jobId as external_reference. Look up is invoice-id only
    // so a caller cannot invent a price. Missing invoice is a hard failure.
    return res.status(404).json({ error: 'Invoice not found' });
  }
  if (charge.clientId !== uid) return res.status(403).json({ error: 'Only the invoice client can pay' });
  if (charge.status !== 'pending') return res.status(409).json({ error: 'Invoice is not awaiting payment' });

  try {
    const result = await deps.createPreference({
      invoiceId,
      jobId: charge.jobId,
      title: `Pago TUFIX #${invoiceId.slice(-6)}`,
      total: charge.total,
      currency: charge.currency,
      payerEmail: typeof req.body?.payer?.email === 'string' ? req.body.payer.email : undefined,
    });
    return res.status(200).json({
      id: result.id,
      init_point: result.init_point,
      mobile_init_point: result.mobile_init_point,
      marketplace_fee: marketplaceFee(charge.total),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error creating payment preference';
    console.error('MercadoPago Error:', message);
    return res.status(500).json({ error: message });
  }
}
