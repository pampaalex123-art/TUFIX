import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleSupportReply } from '../../lib/support/service.js';

/**
 * POST /api/support/reply
 * Authorization: Bearer <SUPPORT_AGENT_REPLY_SECRET>
 * Body: { ticketId: string, text?: string, status?: "open"|"in_progress"|"waiting_approval"|"resolved"|"needs_human", category?: string }
 *
 * status "resolved" with no text stores:
 * "Tu problema fue solucionado. Por favor cierra y vuelve a abrir la app."
 */
export default function handler(req: VercelRequest, res: VercelResponse) {
  return handleSupportReply(req, res);
}
