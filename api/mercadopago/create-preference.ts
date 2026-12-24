import type { VercelRequest, VercelResponse } from '@vercel/node';
import { firstQueryValue } from '../../lib/http.js';
import { handleMercadoPagoCreatePreference } from '../../lib/payments/mercadoPagoPreference.js';
import { handleMercadoPagoWebhook } from '../../lib/payments/mercadoPagoWebhook.js';

/**
 * One Hobby function serves preference creation and the Mercado Pago webhook.
 * POST /api/mercadopago/create-preference
 * POST/GET /api/mercadopago/webhook → rewritten to ?mpAction=webhook
 */
function isWebhookRequest(req: VercelRequest): boolean {
  if (firstQueryValue(req.query?.mpAction) === 'webhook') return true;
  const path = typeof req.url === 'string' ? req.url.split('?')[0] : '';
  return path === '/api/mercadopago/webhook' || path.endsWith('/mercadopago/webhook');
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  if (isWebhookRequest(req)) return handleMercadoPagoWebhook(req, res);
  return handleMercadoPagoCreatePreference(req, res);
}
