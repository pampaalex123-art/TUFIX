/**
 * Dispute window for held Bolivia (and other) payments.
 *
 * Opens when the invoice is held (payment verified) and the job is accepted,
 * in progress, marked finished by the worker, or completed by the client.
 * Stays open while funds remain held, including when the worker finished and
 * the client never confirms. There is no calendar cutoff in this change.
 *
 * Closes when a payout is recorded, a full refund is recorded, or the job is
 * cancelled / declined / still unpaid.
 */

export const DISPUTE_WINDOW_JOB_STATUSES = [
  'accepted',
  'in_progress',
  'worker_completed',
  'completed',
] as const;

export function isDisputeWindowJobStatus(status: unknown): boolean {
  return DISPUTE_WINDOW_JOB_STATUSES.includes(status as typeof DISPUTE_WINDOW_JOB_STATUSES[number]);
}

export function payoutOrRefundClosesDisputeWindow(input: {
  invoiceStatus?: string;
  adminPayoutStatus?: string;
}): boolean {
  return input.invoiceStatus === 'released'
    || input.invoiceStatus === 'refunded'
    || input.adminPayoutStatus === 'approved';
}

export function canOpenDispute(input: {
  invoiceStatus?: string;
  jobStatus?: string;
  adminPayoutStatus?: string;
  existingDisputeId?: string;
}): { ok: true } | { ok: false; error: string; existing?: boolean } {
  if (typeof input.existingDisputeId === 'string' && input.existingDisputeId.trim()) {
    return { ok: false, error: 'This job already has a dispute', existing: true };
  }
  if (input.invoiceStatus !== 'held' && input.invoiceStatus !== 'partially_refunded') {
    return { ok: false, error: 'A dispute can be opened only after payment is verified and held' };
  }
  if (payoutOrRefundClosesDisputeWindow(input)) {
    return { ok: false, error: 'A dispute cannot be opened after payout or a full refund is recorded' };
  }
  if (!isDisputeWindowJobStatus(input.jobStatus)) {
    return { ok: false, error: 'A dispute can be opened after the job is accepted and payment is held' };
  }
  return { ok: true };
}

export function disputeWindowSummary(): string {
  return 'Opens when payment is verified and held; stays open through accepted, in progress, worker finished, and completed; closes when a payout or full refund is recorded. No calendar cutoff.';
}
