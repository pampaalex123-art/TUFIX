import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleApprovePayout } from '../../lib/payments/payout.js';

export default function handler(req: VercelRequest, res: VercelResponse) {
  return handleApprovePayout(req, res);
}
