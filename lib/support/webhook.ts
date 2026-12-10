import { WEBHOOK_TIMEOUT_MS } from '../../utils/supportTicket.js';
import {
  SUPPORT_SIGNATURE_HEADER,
  SUPPORT_SIGNATURE_VERSION,
  SUPPORT_SIGNATURE_VERSION_HEADER,
  SUPPORT_TIMESTAMP_HEADER,
  supportSignature,
} from './signature.js';

export type WebhookDelivery =
  | { ok: true; status: number }
  | { ok: false; reason: 'unconfigured' | 'http' | 'timeout' | 'network'; status?: number };

export function webhookConfig(env: NodeJS.ProcessEnv = process.env): { url: string; secret: string } | null {
  const url = env.SUPPORT_AGENT_WEBHOOK_URL?.trim() || '';
  const secret = env.SUPPORT_AGENT_WEBHOOK_SECRET || '';
  if (!url || !secret) return null;
  return { url, secret };
}

export async function deliverSupportWebhook(input: {
  url: string;
  secret: string;
  rawBody: string;
  timestamp: string;
  timeoutMs?: number;
}): Promise<WebhookDelivery> {
  if (!input.url || !input.secret) return { ok: false, reason: 'unconfigured' };
  const timeoutMs = input.timeoutMs ?? WEBHOOK_TIMEOUT_MS;
  try {
    const response = await fetch(input.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'TUFIX-Support',
        [SUPPORT_TIMESTAMP_HEADER]: input.timestamp,
        [SUPPORT_SIGNATURE_HEADER]: supportSignature(input.secret, input.timestamp, input.rawBody),
        [SUPPORT_SIGNATURE_VERSION_HEADER]: SUPPORT_SIGNATURE_VERSION,
      },
      body: input.rawBody,
      signal: AbortSignal.timeout(timeoutMs),
    });
    await response.arrayBuffer().catch(() => undefined);
    if (!response.ok) return { ok: false, reason: 'http', status: response.status };
    return { ok: true, status: response.status };
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') return { ok: false, reason: 'timeout' };
    return { ok: false, reason: 'network' };
  }
}
