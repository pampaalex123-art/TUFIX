import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyCors } from '../../lib/http.js';

/**
 * Password changes go through Firebase Auth (`sendPasswordResetEmail`).
 * This route used to accept a uid and a new password with no authentication.
 * It now fails closed so old clients cannot reset an account.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res, ['POST', 'OPTIONS']);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  return res.status(410).json({
    error: 'Gone',
    message: 'Password reset is handled by Firebase Authentication.',
  });
}
