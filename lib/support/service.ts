import { randomBytes } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { productionNotificationDeps } from '../../api/notifications/send.js';
import { getAdminAuth, getAdminDb } from '../firebaseAdmin.js';
import { applyCors, bearerToken, isAllowedOrigin } from '../http.js';
import { hasAdminClaim } from '../security/adminClaim.js';
import { conversationParticipants, decideNotification } from '../security/notifications.js';
import { supportSignaturesMatch } from './signature.js';
import { deliverSupportWebhook, webhookConfig, type WebhookDelivery } from './webhook.js';
import {
  evaluateReplyRateLimit,
  evaluateSupportRateLimit,
  readGlobalRateState,
  readReplyRateState,
  readUserRateState,
  supportRateLimits,
} from './rateLimit.js';
import {
  AGENT_ACK,
  HUMAN_ACK,
  MAX_TICKET_MESSAGES,
  RESOLVED_TEXT,
  applyUserMessage,
  isSafeParticipantId,
  parseSupportCategory,
  parseSupportStatus,
  resolveSupportRole,
  sanitizeTicketText,
  supportConversationId,
  supportWebhookBody,
  ticketForStore,
  ticketFromData,
  type SupportCategory,
  type SupportMessage,
  type SupportRole,
  type SupportStatus,
  type SupportTicket,
} from '../../utils/supportTicket.js';

export interface SupportAdmin {
  uid: string;
  hasClaim: boolean;
}

export interface SupportDeps {
  verifyIdToken: (token: string) => Promise<{ uid: string; admin?: unknown }>;
  loadProfiles: (uid: string) => Promise<{ userType?: unknown; workerType?: unknown; hasWorkerDoc?: boolean }>;
  updateTicket: (id: string, mutate: (current: SupportTicket | null) => SupportTicket) => Promise<SupportTicket>;
  loadTicket: (id: string) => Promise<SupportTicket | null>;
  deliverWebhook: (rawBody: string, timestamp: string) => Promise<WebhookDelivery>;
  webhookConfigured: () => boolean;
  resolveAdmin: () => Promise<SupportAdmin | null>;
  mirrorHumanThread: (input: {
    conversationId: string;
    userId: string;
    adminUid: string;
    userText: string;
    ackText: string;
    nowIso: string;
  }) => Promise<void>;
  notifyAdmin: (input: {
    userId: string;
    adminUid: string;
    conversationId: string;
    hasClaim: boolean;
  }) => Promise<void>;
  now: () => number;
  newId: (prefix: string) => string;
  replySecret: () => string;
  consumeSupportQuota: (input: { uid: string; text: string; now: number }) => Promise<
    { ok: true } | { ok: false; retryAfter: number; reason: string }
  >;
  consumeReplyQuota: (now: number) => Promise<{ ok: true } | { ok: false; retryAfter: number }>;
}

const MAX_SUPPORT_BODY_BYTES = 8192;

function requestOrigin(req: VercelRequest): string | undefined {
  const raw = req.headers.origin;
  return Array.isArray(raw) ? raw[0] : raw;
}

function originRejected(req: VercelRequest): boolean {
  const origin = requestOrigin(req);
  if (!origin) return false;
  return !isAllowedOrigin(origin);
}

function bodyTooLarge(req: VercelRequest): boolean {
  const rawLength = req.headers['content-length'];
  const length = Number(Array.isArray(rawLength) ? rawLength[0] : rawLength);
  if (Number.isFinite(length) && length > MAX_SUPPORT_BODY_BYTES) return true;
  try {
    return JSON.stringify(req.body ?? {}).length > MAX_SUPPORT_BODY_BYTES;
  } catch {
    return true;
  }
}

function rejectLimited(res: VercelResponse, retryAfter: number, error: string) {
  res.setHeader('Retry-After', String(Math.max(1, retryAfter)));
  return res.status(429).json({ error, retryAfter: Math.max(1, retryAfter) });
}

const DEFAULT_ADMIN_EMAIL = 'alejandro.finochietti@yahoo.com.ar';

function iso(now: number): string {
  return new Date(now).toISOString();
}

function userMessage(id: string, text: string, createdAt: string): SupportMessage {
  return { id, role: 'user', text, createdAt, source: 'user' };
}

function agentMessage(id: string, text: string, createdAt: string, source: SupportMessage['source']): SupportMessage {
  return { id, role: 'agent', text, createdAt, source };
}

function withMessage(ticket: SupportTicket, message: SupportMessage, patch: Partial<SupportTicket>): SupportTicket {
  return {
    ...ticket,
    ...patch,
    messages: [...ticket.messages, message].slice(-MAX_TICKET_MESSAGES),
    updatedAt: message.createdAt,
  };
}

async function safeStep(label: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    console.error(label, error instanceof Error ? error.message : 'unknown');
  }
}

async function escalate(
  ticket: SupportTicket,
  ack: SupportMessage,
  userText: string,
  deps: SupportDeps,
): Promise<SupportTicket> {
  const admin = await deps.resolveAdmin();
  const conversationId = admin ? supportConversationId(ticket.userId, admin.uid) : null;
  const next = withMessage(ticket, ack, {
    status: 'needs_human',
    needsHuman: true,
    humanSince: ack.createdAt,
    ...(admin ? { adminUid: admin.uid } : {}),
    ...(conversationId ? { conversationId } : {}),
  });
  const saved = await deps.updateTicket(ticket.id, () => next);
  if (admin && conversationId) {
    await safeStep('support mirror failed', () => deps.mirrorHumanThread({
      conversationId,
      userId: ticket.userId,
      adminUid: admin.uid,
      userText,
      ackText: ack.text,
      nowIso: ack.createdAt,
    }));
    await safeStep('support notify failed', () => deps.notifyAdmin({
      userId: ticket.userId,
      adminUid: admin.uid,
      conversationId,
      hasClaim: admin.hasClaim,
    }));
  }
  return saved;
}

function responseBody(ticket: SupportTicket, fallback: boolean) {
  const ack = [...ticket.messages].reverse().find((message) => message.role === 'agent')?.text ?? null;
  return {
    ok: true as const,
    fallback,
    ack,
    ticket,
  };
}

export async function handleSupportPost(
  req: VercelRequest,
  res: VercelResponse,
  deps: SupportDeps = productionSupportDeps(),
) {
  applyCors(req, res, ['POST', 'OPTIONS']);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  if (originRejected(req)) return res.status(403).json({ error: 'origin_not_allowed' });
  if (bodyTooLarge(req)) return res.status(413).json({ error: 'payload_too_large' });

  try {
    const token = bearerToken(req);
    if (!token) return res.status(401).json({ error: 'unauthorized' });

    let caller: { uid: string };
    try {
      caller = await deps.verifyIdToken(token);
    } catch {
      return res.status(401).json({ error: 'unauthorized' });
    }
    if (!caller.uid || !isSafeParticipantId(caller.uid)) return res.status(401).json({ error: 'unauthorized' });

    const text = sanitizeTicketText(req.body?.text);
    if (text.ok === false) {
      return res.status(400).json({ error: text.error === 'too_long' ? 'message_too_long' : 'empty_message' });
    }

    let quota: { ok: true } | { ok: false; retryAfter: number; reason: string };
    try {
      quota = await deps.consumeSupportQuota({ uid: caller.uid, text: text.text, now: deps.now() });
    } catch (error) {
      console.error('support rate limit failed', error instanceof Error ? error.message : 'unknown');
      return res.status(503).json({ error: 'unavailable' });
    }
    if (quota.ok === false) return rejectLimited(res, quota.retryAfter, 'rate_limited');

    const profiles = await deps.loadProfiles(caller.uid);
    const role: SupportRole = resolveSupportRole(req.body?.role, profiles);
    const category: SupportCategory = parseSupportCategory(req.body?.category);
    const createdAt = iso(deps.now());
    const message = userMessage(deps.newId('user'), text.text, createdAt);

    const opened = await deps.updateTicket(caller.uid, (current) => applyUserMessage(current, {
      userId: caller.uid,
      role,
      category,
      message,
    }));

    let delivery: WebhookDelivery = { ok: false, reason: 'unconfigured' };
    if (deps.webhookConfigured()) {
      const rawBody = JSON.stringify(supportWebhookBody(opened, message));
      delivery = await deps.deliverWebhook(rawBody, String(deps.now()));
    }

    if (delivery.ok === true) {
      const ack = agentMessage(deps.newId('ack'), AGENT_ACK, iso(deps.now()), 'ack');
      const saved = await deps.updateTicket(caller.uid, (current) => withMessage(current ?? opened, ack, {
        status: 'open',
        needsHuman: false,
      }));
      return res.status(200).json(responseBody(saved, false));
    }

    console.error('support webhook fallback', delivery.reason);
    const ack = agentMessage(deps.newId('fallback'), HUMAN_ACK, iso(deps.now()), 'fallback');
    const saved = await escalate(opened, ack, text.text, deps);
    return res.status(200).json(responseBody(saved, true));
  } catch (error) {
    console.error('support request failed', error instanceof Error ? error.message : 'unknown');
    return res.status(503).json({ error: 'unavailable' });
  }
}

export async function handleSupportReply(
  req: VercelRequest,
  res: VercelResponse,
  deps: SupportDeps = productionSupportDeps(),
) {
  applyCors(req, res, ['POST', 'OPTIONS']);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  if (originRejected(req)) return res.status(403).json({ error: 'origin_not_allowed' });
  if (bodyTooLarge(req)) return res.status(413).json({ error: 'payload_too_large' });

  const secret = deps.replySecret();
  if (!secret) return res.status(503).json({ error: 'reply_not_configured' });
  const token = bearerToken(req);
  if (!token || !supportSignaturesMatch(token, secret)) return res.status(401).json({ error: 'unauthorized' });

  try {
    const quota = await deps.consumeReplyQuota(deps.now());
    if (quota.ok === false) return rejectLimited(res, quota.retryAfter, 'rate_limited');
  } catch (error) {
    console.error('support reply rate limit failed', error instanceof Error ? error.message : 'unknown');
    return res.status(503).json({ error: 'unavailable' });
  }

  try {
    const ticketId = typeof req.body?.ticketId === 'string' ? req.body.ticketId.trim() : '';
    if (!isSafeParticipantId(ticketId)) return res.status(400).json({ error: 'ticket_id_required' });

    const existing = await deps.loadTicket(ticketId);
    if (!existing) return res.status(404).json({ error: 'ticket_not_found' });

    const statusProvided = req.body?.status !== undefined && req.body?.status !== null && req.body?.status !== '';
    const status = statusProvided ? parseSupportStatus(req.body?.status) : null;
    if (statusProvided && !status) return res.status(400).json({ error: 'invalid_status' });

    const textResult = req.body?.text === undefined || req.body?.text === null || req.body?.text === ''
      ? null
      : sanitizeTicketText(req.body.text);
    if (textResult && textResult.ok === false) {
      return res.status(400).json({ error: textResult.error === 'too_long' ? 'message_too_long' : 'empty_message' });
    }
    const text = textResult?.ok ? textResult.text : '';
    const nextStatus: SupportStatus = status ?? existing.status;
    if (!text && !status) return res.status(400).json({ error: 'text_or_status_required' });

    const category = req.body?.category === undefined ? existing.category : parseSupportCategory(req.body.category);
    const createdAt = iso(deps.now());
    let working = existing;
    const appended: string[] = [];
    const patch = { status: nextStatus, category, needsHuman: nextStatus === 'needs_human' };

    if (text && !(nextStatus === 'resolved' && text === RESOLVED_TEXT)) {
      const message = agentMessage(deps.newId('agent'), text, createdAt, 'agent');
      working = withMessage(working, message, patch);
      appended.push(message.id);
    } else {
      working = { ...working, ...patch, updatedAt: createdAt };
    }

    if (nextStatus === 'needs_human' && !text) {
      const ack = agentMessage(deps.newId('fallback'), HUMAN_ACK, createdAt, 'fallback');
      working = withMessage(working, ack, { ...patch, humanSince: createdAt });
      appended.push(ack.id);
    }

    if (nextStatus === 'resolved' && working.messages[working.messages.length - 1]?.text !== RESOLVED_TEXT) {
      const message = agentMessage(deps.newId('resolved'), RESOLVED_TEXT, iso(deps.now()), 'agent');
      working = withMessage(working, message, { status: 'resolved', needsHuman: false, category });
      appended.push(message.id);
    }

    if (nextStatus === 'needs_human' && existing.status !== 'needs_human') {
      const admin = await deps.resolveAdmin();
      const conversationId = admin ? supportConversationId(ticketId, admin.uid) : null;
      working = {
        ...working,
        status: 'needs_human',
        needsHuman: true,
        humanSince: createdAt,
        ...(admin ? { adminUid: admin.uid } : {}),
        ...(conversationId ? { conversationId } : {}),
      };
      const saved = await deps.updateTicket(ticketId, () => working);
      if (admin && conversationId) {
        const lastUser = [...saved.messages].reverse().find((message) => message.role === 'user');
        const ackText = [...saved.messages].reverse().find((message) => message.role === 'agent')?.text || HUMAN_ACK;
        await safeStep('support mirror failed', () => deps.mirrorHumanThread({
          conversationId,
          userId: ticketId,
          adminUid: admin.uid,
          userText: lastUser?.text || ackText,
          ackText,
          nowIso: createdAt,
        }));
        await safeStep('support notify failed', () => deps.notifyAdmin({
          userId: ticketId,
          adminUid: admin.uid,
          conversationId,
          hasClaim: admin.hasClaim,
        }));
      }
      return res.status(200).json({
        ok: true,
        ticketId,
        status: saved.status,
        messageId: appended[appended.length - 1] ?? saved.messages[saved.messages.length - 1]?.id ?? null,
      });
    }

    const saved = await deps.updateTicket(ticketId, () => working);
    return res.status(200).json({
      ok: true,
      ticketId,
      status: saved.status,
      messageId: appended[appended.length - 1] ?? saved.messages[saved.messages.length - 1]?.id ?? null,
    });
  } catch (error) {
    console.error('support reply failed', error instanceof Error ? error.message : 'unknown');
    return res.status(503).json({ error: 'unavailable' });
  }
}

export function productionSupportDeps(env: NodeJS.ProcessEnv = process.env): SupportDeps {
  const collection = () => getAdminDb().collection('supportTickets');
  return {
    verifyIdToken: async (token) => {
      const decoded = await getAdminAuth().verifyIdToken(token);
      return { uid: decoded.uid, admin: decoded.admin };
    },
    loadProfiles: async (uid) => {
      const db = getAdminDb();
      const [user, worker] = await Promise.all([
        db.collection('users').doc(uid).get(),
        db.collection('workers').doc(uid).get(),
      ]);
      return {
        userType: user.exists ? user.data()?.userType : undefined,
        workerType: worker.exists ? worker.data()?.userType : undefined,
        hasWorkerDoc: worker.exists,
      };
    },
    loadTicket: async (id) => {
      const snap = await collection().doc(id).get();
      if (!snap.exists) return null;
      return ticketFromData(id, snap.data() as Record<string, unknown>);
    },
    updateTicket: async (id, mutate) => {
      const ref = collection().doc(id);
      return getAdminDb().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const current = snap.exists ? ticketFromData(id, snap.data() as Record<string, unknown>) : null;
        const next = mutate(current);
        if (next.id !== id || next.userId !== id) throw new Error('ticket id mismatch');
        tx.set(ref, ticketForStore(next));
        return next;
      });
    },
    webhookConfigured: () => webhookConfig(env) !== null,
    deliverWebhook: async (rawBody, timestamp) => {
      const config = webhookConfig(env);
      if (!config) return { ok: false, reason: 'unconfigured' };
      return deliverSupportWebhook({ ...config, rawBody, timestamp });
    },
    resolveAdmin: async () => {
      const auth = getAdminAuth();
      const explicit = env.SUPPORT_ADMIN_UID?.trim();
      try {
        const user = explicit
          ? await auth.getUser(explicit)
          : await auth.getUserByEmail((env.SUPPORT_ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL).trim());
        return {
          uid: user.uid,
          hasClaim: hasAdminClaim(user.customClaims as { admin?: unknown } | undefined),
        };
      } catch (error) {
        console.error('support admin lookup failed', error instanceof Error ? error.message : 'unknown');
        return null;
      }
    },
    mirrorHumanThread: async ({ conversationId, userId, adminUid, userText, ackText, nowIso }) => {
      const db = getAdminDb();
      const batch = db.batch();
      const userIdDoc = `support_${depsStamp()}_user`;
      const ackIdDoc = `support_${depsStamp()}_ack`;
      batch.set(db.collection('messages').doc(userIdDoc), {
        id: userIdDoc,
        senderId: userId,
        receiverId: adminUid,
        text: userText,
        timestamp: nowIso,
        isRead: false,
        conversationId,
      });
      batch.set(db.collection('messages').doc(ackIdDoc), {
        id: ackIdDoc,
        senderId: adminUid,
        receiverId: userId,
        text: ackText,
        timestamp: nowIso,
        isRead: false,
        conversationId,
      });
      await batch.commit();
    },
    notifyAdmin: async ({ userId, adminUid, conversationId, hasClaim }) => {
      const decision = decideNotification({
        callerUid: userId,
        callerIsAdmin: false,
        template: 'support_requested',
        recipientId: adminUid,
        entityId: conversationId,
        recipientIsAdmin: hasClaim,
        conversationParticipantIds: conversationParticipants(conversationId),
      });
      if (decision.ok === false) {
        console.error('support notification rejected', decision.status);
        return;
      }
      const notifications = productionNotificationDeps();
      const id = `notif-${Date.now()}-${randomBytes(4).toString('hex')}`;
      await notifications.saveNotification({ ...decision.notification, id });
      try {
        await notifications.sendPush(decision.notification);
      } catch (error) {
        console.error('support push failed', error instanceof Error ? error.message : 'unknown');
      }
    },
    now: () => Date.now(),
    newId: (prefix) => `${prefix}_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`,
    replySecret: () => env.SUPPORT_AGENT_REPLY_SECRET?.trim() || '',
    consumeSupportQuota: async ({ uid, text, now }) => {
      const limits = supportRateLimits(env);
      const db = getAdminDb();
      const userRef = db.collection('supportRateLimits').doc(uid);
      const globalRef = db.collection('supportGlobalLimits').doc('daily');
      return db.runTransaction(async (tx) => {
        const [userSnap, globalSnap] = await Promise.all([tx.get(userRef), tx.get(globalRef)]);
        const decision = evaluateSupportRateLimit({
          now,
          text,
          user: readUserRateState(userSnap.exists ? userSnap.data() as Record<string, unknown> : undefined),
          global: readGlobalRateState(globalSnap.exists ? globalSnap.data() as Record<string, unknown> : undefined),
          limits,
        });
        if (decision.ok === false) return decision;
        tx.set(userRef, decision.user);
        tx.set(globalRef, decision.global);
        return { ok: true as const };
      });
    },
    consumeReplyQuota: async (now) => {
      const limits = supportRateLimits(env);
      const db = getAdminDb();
      const ref = db.collection('supportReplyLimits').doc('minute');
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const decision = evaluateReplyRateLimit({
          now,
          state: readReplyRateState(snap.exists ? snap.data() as Record<string, unknown> : undefined),
          limit: limits.replyPerMinute,
        });
        if (decision.ok === false) return decision;
        tx.set(ref, decision.state);
        return { ok: true as const };
      });
    },
  };
}

function depsStamp(): string {
  return `${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
}
