import { isNotificationTemplate, type NotificationTemplateId } from '../../utils/notificationTemplates.js';

export type StoredNotificationType =
  | 'new_job'
  | 'status_update'
  | 'new_message'
  | 'new_registration'
  | 'new_dispute'
  | 'dispute_update'
  | 'new_support_chat';

export interface BuiltNotification {
  recipientId: string;
  type: StoredNotificationType;
  title: string;
  body: string;
  relatedEntityId: string;
}

export interface JobSnapshot {
  workerId: string | null;
  clientIds: string[];
  service: string | null;
}

export interface NotificationDecisionInput {
  callerUid: string;
  callerIsAdmin: boolean;
  template?: unknown;
  message?: unknown;
  detail?: unknown;
  recipientId?: unknown;
  jobId?: unknown;
  entityId?: unknown;
  job?: JobSnapshot | null;
  recipientIsAdmin?: boolean;
  invoice?: { total: number; currency: string } | null;
  conversationParticipantIds?: string[] | null;
  call?: { callerId: string; receiverId: string } | null;
}

export type NotificationDecision =
  | { ok: true; notification: BuiltNotification }
  | { ok: false; status: number; error: string };

const TITLE = 'TUFIX';

export function jobSnapshotFromDoc(data: Record<string, unknown> | null | undefined): JobSnapshot | null {
  if (!data) return null;
  const clientIds = new Set<string>();
  const user = data.user;
  if (user && typeof user === 'object' && typeof (user as { id?: unknown }).id === 'string') {
    clientIds.add((user as { id: string }).id);
  }
  if (typeof data.userId === 'string' && data.userId) clientIds.add(data.userId);
  if (typeof data.clientId === 'string' && data.clientId) clientIds.add(data.clientId);
  return {
    workerId: typeof data.workerId === 'string' && data.workerId ? data.workerId : null,
    clientIds: [...clientIds],
    service: typeof data.service === 'string' ? data.service : null,
  };
}

export function conversationParticipants(conversationId: string): string[] | null {
  if (!conversationId.startsWith('conv_')) return null;
  const parts = conversationId.slice('conv_'.length).split('_');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return parts;
}

export function sanitizePlainText(value: unknown, max = 180): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, max);
}

function asId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128 || trimmed.includes('/')) return null;
  return trimmed;
}

const SAFE_SERVICE_MAX = 80;
const SAFE_SERVICE_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} /&().,'\-]{0,79}$/u;

export function safeService(service: string | null | undefined): string | null {
  if (!service) return null;
  if (typeof service !== 'string') return null;
  if (/[\u0000-\u001F\u007F<>]/.test(service)) return null;
  const trimmed = service.trim();
  if (!trimmed || trimmed.length > SAFE_SERVICE_MAX) return null;
  if (!SAFE_SERVICE_PATTERN.test(trimmed)) return null;
  return trimmed;
}

function serviceSuffix(job: JobSnapshot | null | undefined): string {
  const service = safeService(job?.service);
  return service ? ` (${service})` : '';
}

function moneyLine(invoice: { total: number; currency: string } | null | undefined): string | null {
  if (!invoice) return null;
  if (!Number.isFinite(invoice.total) || invoice.total < 0 || invoice.total > 1_000_000_000) return null;
  if (!/^[A-Z]{3}$/.test(invoice.currency)) return null;
  return `${invoice.total.toFixed(2)} ${invoice.currency}`;
}

function isClient(uid: string, job: JobSnapshot): boolean {
  return job.clientIds.includes(uid);
}

function isWorker(uid: string, job: JobSnapshot): boolean {
  return job.workerId === uid;
}

function isParty(uid: string, job: JobSnapshot): boolean {
  return isClient(uid, job) || isWorker(uid, job);
}

function built(
  recipientId: string,
  type: StoredNotificationType,
  body: string,
  relatedEntityId: string,
): NotificationDecision {
  return { ok: true, notification: { recipientId, type, title: TITLE, body, relatedEntityId } };
}

function fail(status: number, error: string): NotificationDecision {
  return { ok: false, status, error };
}

export function decideNotification(input: NotificationDecisionInput): NotificationDecision {
  const nonAdminText = !input.callerIsAdmin && (input.message !== undefined && input.message !== null || input.detail !== undefined && input.detail !== null);
  if (nonAdminText) {
    return fail(400, 'Free-text messages are not allowed');
  }

  const template = input.template;
  if (!isNotificationTemplate(template)) {
    if (input.callerIsAdmin) {
      const body = sanitizePlainText(input.message, 240);
      const recipientId = asId(input.recipientId);
      if (!body || !recipientId) return fail(400, 'A template or a short message and recipient are required');
      return built(recipientId, 'status_update', body, asId(input.entityId) || asId(input.jobId) || '');
    }
    return fail(400, 'A notification template is required');
  }

  return decideTemplate(template, input);
}

function decideTemplate(template: NotificationTemplateId, input: NotificationDecisionInput): NotificationDecision {
  const recipientId = asId(input.recipientId);
  const jobId = asId(input.jobId);
  const entityId = asId(input.entityId);
  if (!recipientId) return fail(400, 'recipientId is required');

  switch (template) {
    case 'client_signed_up': {
      if (!input.recipientIsAdmin) return fail(403, 'Recipient is not an admin');
      if (entityId && entityId !== input.callerUid) return fail(403, 'Signup notice must refer to the caller');
      return built(recipientId, 'new_registration', 'Un nuevo cliente se registró en TUFIX.', input.callerUid);
    }
    case 'worker_verification_submitted': {
      if (!input.recipientIsAdmin) return fail(403, 'Recipient is not an admin');
      if (entityId !== input.callerUid) return fail(403, 'Verification notice must refer to the caller');
      return built(recipientId, 'new_registration', 'Un proveedor envió su verificación de identidad.', input.callerUid);
    }
    case 'worker_approved':
    case 'worker_declined': {
      if (!input.callerIsAdmin) return fail(403, 'Admin claim required');
      if (!entityId) return fail(400, 'entityId is required');
      if (template === 'worker_approved') {
        return built(recipientId, 'status_update', '¡Felicitaciones! Tu cuenta TUFIX fue aprobada. Ya podés iniciar sesión.', entityId);
      }
      const reason = sanitizePlainText(input.detail);
      const body = reason
        ? `Tu solicitud de cuenta TUFIX no fue aprobada. Motivo: ${reason}`
        : 'Tu solicitud de cuenta TUFIX no fue aprobada.';
      return built(recipientId, 'status_update', body, entityId);
    }
    case 'new_job':
    case 'job_cancelled':
    case 'job_accepted':
    case 'job_declined':
    case 'job_started':
    case 'job_completed_by_worker':
    case 'invoice_sent':
    case 'payment_secured':
    case 'dispute_opened':
    case 'dispute_admin_message':
    case 'dispute_resolved':
      return decideJobTemplate(template, input, recipientId, jobId, entityId);
    case 'new_message':
    case 'support_requested': {
      const participants = input.conversationParticipantIds;
      if (!entityId || !participants) return fail(404, 'Conversation was not found');
      if (!participants.includes(input.callerUid)) return fail(403, 'Caller is not a participant');
      if (template === 'support_requested') {
        if (!input.recipientIsAdmin) return fail(403, 'Recipient is not an admin');
        return built(recipientId, 'new_support_chat', 'Nueva solicitud de soporte en vivo.', entityId);
      }
      if (!participants.includes(recipientId) || recipientId === input.callerUid) {
        return fail(403, 'Recipient is not the other participant');
      }
      return built(recipientId, 'new_message', 'Tenés un nuevo mensaje.', entityId);
    }
    case 'incoming_call': {
      if (!input.call || !entityId) return fail(404, 'Call was not found');
      if (input.call.callerId !== input.callerUid || input.call.receiverId !== recipientId) {
        return fail(403, 'Caller is not a party to this call');
      }
      return built(recipientId, 'status_update', 'Tenés una llamada entrante.', entityId);
    }
    default:
      return fail(400, 'A notification template is required');
  }
}

function decideJobTemplate(
  template: NotificationTemplateId,
  input: NotificationDecisionInput,
  recipientId: string,
  jobId: string | null,
  entityId: string | null,
): NotificationDecision {
  if (!jobId) return fail(400, 'jobId is required');
  const job = input.job;
  if (!job) return fail(404, 'Job was not found');
  const suffix = serviceSuffix(job);
  const clientId = job.clientIds[0] || null;

  switch (template) {
    case 'new_job':
      if (!isClient(input.callerUid, job) || !job.workerId || recipientId !== job.workerId) {
        return fail(403, 'Caller is not the client for this job');
      }
      return built(recipientId, 'new_job', `Tenés una nueva solicitud de trabajo${suffix}.`, jobId);
    case 'job_cancelled':
      if (!isParty(input.callerUid, job)) return fail(403, 'Caller is not a party to this job');
      if (isClient(input.callerUid, job) && recipientId !== job.workerId) return fail(403, 'Recipient is not the other party');
      if (isWorker(input.callerUid, job) && recipientId !== clientId) return fail(403, 'Recipient is not the other party');
      return built(recipientId, 'status_update', `Una solicitud de trabajo${suffix} fue cancelada.`, jobId);
    case 'job_accepted':
    case 'job_declined':
    case 'job_started':
    case 'job_completed_by_worker': {
      if (!isWorker(input.callerUid, job) || !clientId || recipientId !== clientId) {
        return fail(403, 'Caller is not the provider for this job');
      }
      const bodies: Record<string, string> = {
        job_accepted: `Tu solicitud${suffix} fue aceptada.`,
        job_declined: `Tu solicitud${suffix} fue rechazada.`,
        job_started: `El trabajo${suffix} comenzó.`,
        job_completed_by_worker: `El proveedor marcó el trabajo${suffix} como finalizado. Confirmá para liberar el pago.`,
      };
      return built(recipientId, 'status_update', bodies[template], jobId);
    }
    case 'invoice_sent': {
      if (!isWorker(input.callerUid, job) || !clientId || recipientId !== clientId) {
        return fail(403, 'Caller is not the provider for this job');
      }
      const amount = moneyLine(input.invoice);
      const body = amount ? `Recibiste una factura por ${amount}.` : 'Recibiste una factura.';
      return built(recipientId, 'status_update', body, jobId);
    }
    case 'payment_secured': {
      if (!isClient(input.callerUid, job) || !job.workerId || recipientId !== job.workerId) {
        return fail(403, 'Caller is not the client for this job');
      }
      return built(
        recipientId,
        'status_update',
        'El pago de tu factura fue asegurado. Esperá la confirmación del cliente para liberar los fondos.',
        jobId,
      );
    }
    case 'dispute_opened': {
      if (!isParty(input.callerUid, job)) return fail(403, 'Caller is not a party to this job');
      if (!input.recipientIsAdmin) return fail(403, 'Recipient is not an admin');
      if (!entityId) return fail(400, 'entityId is required');
      return built(recipientId, 'new_dispute', 'Se abrió una disputa.', entityId);
    }
    case 'dispute_admin_message':
    case 'dispute_resolved': {
      if (!input.callerIsAdmin) return fail(403, 'Admin claim required');
      if (!isParty(recipientId, job)) return fail(403, 'Recipient is not a party to this job');
      if (!entityId) return fail(400, 'entityId is required');
      const body = template === 'dispute_resolved'
        ? 'Tu disputa fue resuelta.'
        : 'Un administrador envió un mensaje sobre tu disputa.';
      return built(recipientId, 'dispute_update', body, entityId);
    }
    default:
      return fail(400, 'A notification template is required');
  }
}
