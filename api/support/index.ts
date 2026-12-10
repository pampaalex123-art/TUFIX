import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleSupportPost } from '../../lib/support/service.js';

/**
 * POST /api/support
 * Authorization: Bearer <Firebase ID token>
 * Body: { text: string, role?: "user"|"worker"|"admin"|"company", category?: "general"|"bug"|"account"|"billing"|"safety"|"other" }
 *
 * Saves supportTickets/{uid} and wakes SUPPORT_AGENT_WEBHOOK_URL.
 * A missing webhook, a non-2xx response, or a timeout falls back to needs_human.
 */
export default function handler(req: VercelRequest, res: VercelResponse) {
  return handleSupportPost(req, res);
}
