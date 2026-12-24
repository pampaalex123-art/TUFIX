import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleStripeWebhook } from '../../lib/payments/stripeWebhook.js';

export const config = { api: { bodyParser: false } };

export default function handler(req: VercelRequest, res: VercelResponse) {
  return handleStripeWebhook(req, res);
}
