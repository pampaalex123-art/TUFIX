import { randomBytes } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAdminAuth, getAdminDb, getAdminMessaging } from '../../lib/firebaseAdmin.js';
import { applyCors, bearerToken } from '../../lib/http.js';
import { hasAdminClaim } from '../../lib/security/adminClaim.js';
import {
  conversationParticipants,
  decideNotification,
  jobSnapshotFromDoc,
  type BuiltNotification,
  type JobSnapshot,
} from '../../lib/security/notifications.js';
import {
  busyTimesFromJobs,
  isBusySlotDate,
  isBusySlotWorkerId,
  publicBusySlotResponse,
  type BusySlotJob,
} from '../../lib/booking/busySlots.js';

export interface NotificationDeps {
  verifyIdToken: (token: string) => Promise<{ uid: string; admin?: unknown }>;
  loadJob: (jobId: string) => Promise<JobSnapshot | null>;
  loadInvoice: (invoiceId: string) => Promise<{ total: number; currency: string } | null>;
  recipientIsAdmin: (uid: string) => Promise<boolean>;
  loadCall: (callId: string) => Promise<{ callerId: string; receiverId: string } | null>;
  saveNotification: (notification: BuiltNotification & { id: string }) => Promise<void>;
  sendPush: (notification: BuiltNotification) => Promise<void>;
  now: () => number;
  loadWorkerJobs?: (workerId: string) => Promise<BusySlotJob[]>;
}

export function productionNotificationDeps(): NotificationDeps {
  const db = () => getAdminDb();
  return {
    verifyIdToken: async (token) => {
      const decoded = await getAdminAuth().verifyIdToken(token);
      return { uid: decoded.uid, admin: decoded.admin };
    },
    loadJob: async (jobId) => {
      const snap = await db().collection('jobRequests').doc(jobId).get();
      return snap.exists ? jobSnapshotFromDoc(snap.data() as Record<string, unknown>) : null;
    },
    loadInvoice: async (invoiceId) => {
      const snap = await db().collection('invoices').doc(invoiceId).get();
      if (!snap.exists) return null;
      const data = snap.data() || {};
      return {
        total: typeof data.total === 'number' ? data.total : Number.NaN,
        currency: typeof data.currency === 'string' ? data.currency : '',
      };
    },
    recipientIsAdmin: async (uid) => {
      try {
        const user = await getAdminAuth().getUser(uid);
        return hasAdminClaim(user.customClaims as { admin?: unknown } | undefined);
      } catch {
        return false;
      }
    },
    loadCall: async (callId) => {
      const snap = await db().collection('messages').doc(callId).get();
      if (!snap.exists) return null;
      const data = snap.data() || {};
      if (typeof data.callerId !== 'string' || typeof data.receiverId !== 'string') return null;
      return { callerId: data.callerId, receiverId: data.receiverId };
    },
    saveNotification: async (notification) => {
      await db().collection('notifications').doc(notification.id).set({
        id: notification.id,
        userId: notification.recipientId,
        type: notification.type,
        message: notification.body,
        isRead: false,
        timestamp: new Date().toISOString(),
        relatedEntityId: notification.relatedEntityId,
      });
    },
    loadWorkerJobs: async (workerId) => {
      const snap = await db().collection('jobRequests').where('workerId', '==', workerId).get();
      return snap.docs.map((docSnap) => {
        const data = docSnap.data() || {};
        return {
          date: data.date,
          time: data.time,
          status: data.status,
        };
      });
    },
    sendPush: async (notification) => {
      let fcmToken: string | undefined;
      const userDoc = await db().collection('users').doc(notification.recipientId).get();
      if (userDoc.exists) fcmToken = userDoc.data()?.fcmToken;
      if (!fcmToken) {
        const workerDoc = await db().collection('workers').doc(notification.recipientId).get();
        if (workerDoc.exists) fcmToken = workerDoc.data()?.fcmToken;
      }
      if (!fcmToken) return;
      await getAdminMessaging().send({
        token: fcmToken,
        notification: { title: notification.title, body: notification.body },
        data: {
          type: notification.type,
          relatedEntityId: notification.relatedEntityId,
        },
        android: { priority: 'high', notification: { sound: 'default' } },
        apns: { payload: { aps: { sound: 'default', badge: 1 } } },
      });
    },
    now: () => Date.now(),
  };
}

export async function handleSendNotification(
  req: VercelRequest,
  res: VercelResponse,
  deps: NotificationDeps = productionNotificationDeps(),
) {
  applyCors(req, res, ['POST', 'OPTIONS']);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const token = bearerToken(req);
  if (!token) return res.status(401).json({ error: 'Unauthorized' });

  let caller: { uid: string; admin?: unknown };
  try {
    caller = await deps.verifyIdToken(token);
  } catch {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (!caller.uid) return res.status(401).json({ error: 'Unauthorized' });

  const body = req.body || {};
  if (body.action === 'workerBusySlots') {
    return handleWorkerBusySlots(req, res, deps, body);
  }
  const callerIsAdmin = hasAdminClaim(caller);
  const jobId = typeof body.jobId === 'string' ? body.jobId : '';
  const entityId = typeof body.entityId === 'string' ? body.entityId : '';
  const template = body.template;

  const needsJob = [
    'new_job', 'job_cancelled', 'job_accepted', 'job_declined', 'job_started',
    'job_completed_by_worker', 'invoice_sent', 'payment_secured', 'dispute_opened',
    'dispute_admin_message', 'dispute_resolved',
  ].includes(template);
  const needsAdminRecipient = [
    'client_signed_up', 'worker_verification_submitted', 'dispute_opened', 'support_requested',
  ].includes(template);

  const job = needsJob && jobId ? await deps.loadJob(jobId) : null;
  const invoice = template === 'invoice_sent' && entityId ? await deps.loadInvoice(entityId) : null;
  const recipientIsAdmin = needsAdminRecipient && typeof body.recipientId === 'string'
    ? await deps.recipientIsAdmin(body.recipientId)
    : false;
  const participants = (template === 'new_message' || template === 'support_requested') && entityId
    ? conversationParticipants(entityId)
    : null;
  const call = template === 'incoming_call' && entityId ? await deps.loadCall(entityId) : null;

  const decision = decideNotification({
    callerUid: caller.uid,
    callerIsAdmin,
    template,
    message: Object.prototype.hasOwnProperty.call(body, 'message') ? body.message : undefined,
    detail: Object.prototype.hasOwnProperty.call(body, 'detail') ? body.detail : undefined,
    recipientId: body.recipientId,
    jobId: body.jobId,
    entityId: body.entityId,
    job,
    recipientIsAdmin,
    invoice,
    conversationParticipantIds: participants,
    call,
  });

  if (decision.ok === false) return res.status(decision.status).json({ error: decision.error });

  const id = `notif-${deps.now()}-${randomBytes(4).toString('hex')}`;
  await deps.saveNotification({ ...decision.notification, id });
  try {
    await deps.sendPush(decision.notification);
  } catch (error) {
    console.error('Failed to send FCM message:', error instanceof Error ? error.message : 'unknown');
  }
  return res.status(200).json({ success: true });
}

async function handleWorkerBusySlots(
  req: VercelRequest,
  res: VercelResponse,
  deps: NotificationDeps,
  body: Record<string, unknown>,
) {
  const workerId = body.workerId;
  const date = body.date;
  const time = typeof body.time === 'string' ? body.time : undefined;
  if (!isBusySlotWorkerId(workerId) || !isBusySlotDate(date)) {
    return res.status(400).json({ error: 'Invalid worker or date' });
  }
  if (!deps.loadWorkerJobs) {
    return res.status(500).json({ error: 'Busy slots unavailable' });
  }
  try {
    const jobs = await deps.loadWorkerJobs(workerId);
    const busyTimes = busyTimesFromJobs(jobs, date);
    return res.status(200).json(publicBusySlotResponse(date, busyTimes, time));
  } catch (error) {
    console.error('Failed to load busy slots:', error instanceof Error ? error.message : 'unknown');
    return res.status(500).json({ error: 'Busy slots unavailable' });
  }
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  return handleSendNotification(req, res);
}
