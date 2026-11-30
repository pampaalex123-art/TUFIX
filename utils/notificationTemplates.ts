export const NOTIFICATION_TEMPLATES = [
  'client_signed_up',
  'worker_verification_submitted',
  'worker_approved',
  'worker_declined',
  'new_job',
  'job_cancelled',
  'job_accepted',
  'job_declined',
  'job_started',
  'job_completed_by_worker',
  'new_message',
  'invoice_sent',
  'payment_secured',
  'dispute_opened',
  'dispute_admin_message',
  'dispute_resolved',
  'support_requested',
  'incoming_call',
] as const;

export type NotificationTemplateId = (typeof NOTIFICATION_TEMPLATES)[number];

export function isNotificationTemplate(value: unknown): value is NotificationTemplateId {
  return typeof value === 'string' && (NOTIFICATION_TEMPLATES as readonly string[]).includes(value);
}
