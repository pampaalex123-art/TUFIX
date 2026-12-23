import type { VercelRequest, VercelResponse } from '@vercel/node';
import { firstQueryValue } from '../../lib/http.js';
import { handleEscrowAction } from '../../lib/payments/escrowHandler.js';
import { handleStripeCreateSession } from '../../lib/payments/stripeCheckout.js';

/**
 * One Hobby function serves Stripe checkout and escrow actions.
 * POST /api/stripe/create-session  (also /api/Stripe/create-session)
 * POST /api/payments/escrow  → rewritten to ?paymentAction=escrow
 */
function isEscrowRequest(req: VercelRequest): boolean {
  if (firstQueryValue(req.query?.paymentAction) === 'escrow') return true;
  const path = typeof req.url === 'string' ? req.url.split('?')[0] : '';
  return path === '/api/payments/escrow' || path.endsWith('/payments/escrow');
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  if (isEscrowRequest(req)) return handleEscrowAction(req, res);
  return handleStripeCreateSession(req, res);
}
