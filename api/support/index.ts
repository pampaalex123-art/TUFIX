import type { VercelRequest, VercelResponse } from '@vercel/node';
import { firstQueryValue } from '../../lib/http.js';
import { handleSupportPost, handleSupportReply } from '../../lib/support/service.js';

/**
 * One Hobby function serves both public paths.
 * POST /api/support
 *   Authorization: Bearer <Firebase ID token>
 *   Body: { text, role?, category? }
 * POST /api/support/reply
 *   Rewritten to /api/support?supportAction=reply
 *   Authorization: Bearer <SUPPORT_AGENT_REPLY_SECRET>
 *   Body: { ticketId, text?, status?, category? }
 */
function isReplyRequest(req: VercelRequest): boolean {
  if (firstQueryValue(req.query?.supportAction) === 'reply') return true;
  const path = typeof req.url === 'string' ? req.url.split('?')[0] : '';
  return path === '/api/support/reply' || path.endsWith('/support/reply');
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  if (isReplyRequest(req)) return handleSupportReply(req, res);
  return handleSupportPost(req, res);
}
