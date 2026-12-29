export type InvoiceStatus =
  | 'pending'
  | 'held'
  | 'released'
  | 'cancelled'
  | 'refunded'
  | 'partially_refunded'
  | string;

export function isHeldOrLater(status: InvoiceStatus | undefined): boolean {
  return status === 'held' || status === 'released' || status === 'refunded' || status === 'partially_refunded';
}

export function canSubmitBoliviaPayment(invoice: {
  status?: string;
  boliviaPaymentStatus?: string;
}): { ok: true } | { ok: false; error: string } {
  if (invoice.status === 'held' || invoice.status === 'released') {
    return { ok: false, error: 'Invoice is already paid' };
  }
  if (invoice.status !== 'pending') {
    return { ok: false, error: 'Invoice is not awaiting payment' };
  }
  return { ok: true };
}

export function canAdminConfirmBolivia(invoice: {
  status?: string;
  boliviaPaymentStatus?: string;
}): { ok: true; alreadyHeld: boolean } | { ok: false; error: string } {
  if (invoice.status === 'held' || invoice.status === 'released') {
    return { ok: true, alreadyHeld: true };
  }
  if (invoice.status !== 'pending') {
    return { ok: false, error: 'Invoice is not awaiting payment' };
  }
  if (invoice.boliviaPaymentStatus !== 'pending_verification' && invoice.boliviaPaymentStatus !== 'client_confirmed') {
    return { ok: false, error: 'No Bolivia payment is waiting for verification' };
  }
  return { ok: true, alreadyHeld: false };
}

export function canConfirmHeldJob(invoice: { status?: string }): { ok: true } | { ok: false; error: string } {
  if (invoice.status !== 'held') {
    return { ok: false, error: 'Only a held invoice can be confirmed' };
  }
  return { ok: true };
}

export function isOpenDisputeStatus(status: unknown): boolean {
  return status !== 'resolved';
}

export function jobHasOpenDispute(
  disputes: Array<{ status?: unknown } | null | undefined>,
): boolean {
  return disputes.some((dispute) => dispute != null && isOpenDisputeStatus(dispute.status));
}

export function canConfirmCompletionDuringDispute(input: {
  disputes?: Array<{ status?: unknown } | null | undefined>;
}): { ok: true } | { ok: false; error: string } {
  if (jobHasOpenDispute(input.disputes || [])) {
    return { ok: false, error: 'Cannot confirm completion while a dispute is open' };
  }
  return { ok: true };
}

export function isFinishedJobStatus(status: unknown): boolean {
  return status === 'completed' || status === 'worker_completed';
}

export function canApprovePayoutForJob(input: {
  invoiceStatus?: string;
  adminPayoutStatus?: string;
  recoverProcessing?: boolean;
  clientConfirmed?: unknown;
  workerConfirmed?: unknown;
  jobStatus?: unknown;
  disputes?: Array<{ status?: unknown } | null | undefined>;
  settlementAuthorizesPayout?: boolean;
}): { ok: true; alreadyApproved: boolean } | { ok: false; error: string } {
  const base = canApprovePayout({
    invoiceStatus: input.invoiceStatus,
    adminPayoutStatus: input.adminPayoutStatus,
    recoverProcessing: input.recoverProcessing,
    allowPartialRemainder: input.settlementAuthorizesPayout === true,
  });
  if (base.ok === false) return base;
  if (base.alreadyApproved) return base;
  if (jobHasOpenDispute(input.disputes || [])) {
    return { ok: false, error: 'Payout is blocked while a dispute is open' };
  }
  // Only a server-written settlement may skip confirmations. Client-writable
  // dispute fields are never consulted here.
  if (input.settlementAuthorizesPayout === true) {
    return base;
  }
  if (input.clientConfirmed !== true) {
    return { ok: false, error: 'Payout requires client confirmation' };
  }
  if (input.workerConfirmed !== true) {
    return { ok: false, error: 'Payout requires worker confirmation' };
  }
  if (!isFinishedJobStatus(input.jobStatus)) {
    return { ok: false, error: 'Payout requires a finished job' };
  }
  return base;
}

export function canRejectPayout(input: {
  adminPayoutStatus?: string;
  invoiceStatus?: string;
}): { ok: true } | { ok: false; error: string } {
  if (input.adminPayoutStatus === 'approved') {
    return { ok: false, error: 'Cannot reject a payout that was already approved' };
  }
  if (input.adminPayoutStatus === 'processing') {
    return { ok: false, error: 'Cannot reject a payout that is already being processed' };
  }
  if (input.invoiceStatus === 'released' || input.invoiceStatus === 'refunded') {
    return { ok: false, error: 'Cannot reject a payout after the invoice was released or refunded' };
  }
  if (input.adminPayoutStatus === 'rejected') {
    return { ok: false, error: 'Payout was already rejected' };
  }
  return { ok: true };
}

export function canReleaseHeldInvoice(invoice: { status?: string }): { ok: true; alreadyReleased: boolean } | { ok: false; error: string } {
  if (invoice.status === 'released') return { ok: true, alreadyReleased: true };
  if (invoice.status !== 'held') {
    return { ok: false, error: 'Only a held invoice can be released' };
  }
  return { ok: true, alreadyReleased: false };
}

export function canMarkHeldFromProvider(invoice: { status?: string }): {
  ok: true;
  alreadyHeld: boolean;
} | { ok: false; error: string } {
  if (invoice.status === 'held' || invoice.status === 'released') {
    return { ok: true, alreadyHeld: true };
  }
  if (invoice.status !== 'pending') {
    return { ok: false, error: 'Invoice is not awaiting payment' };
  }
  return { ok: true, alreadyHeld: false };
}

export function canApprovePayout(input: {
  invoiceStatus?: string;
  adminPayoutStatus?: string;
  recoverProcessing?: boolean;
  allowPartialRemainder?: boolean;
}): { ok: true; alreadyApproved: boolean } | { ok: false; error: string } {
  if (input.adminPayoutStatus === 'approved') {
    return { ok: true, alreadyApproved: true };
  }
  if (input.adminPayoutStatus === 'processing' && !input.recoverProcessing) {
    return { ok: false, error: 'Payout is already being processed' };
  }
  if (input.invoiceStatus === 'released' || input.invoiceStatus === 'refunded') {
    return { ok: false, error: 'Invoice is already released or refunded' };
  }
  if (input.invoiceStatus === 'partially_refunded') {
    if (!input.allowPartialRemainder) {
      return { ok: false, error: 'Invoice is already released or refunded' };
    }
  } else if (input.invoiceStatus !== 'held') {
    return { ok: false, error: 'Payout requires a held invoice' };
  }
  if (input.adminPayoutStatus === 'rejected') {
    return { ok: false, error: 'Payout was already rejected' };
  }
  return { ok: true, alreadyApproved: false };
}

export function canReopenRejectedPayout(input: {
  adminPayoutStatus?: string;
  invoiceStatus?: string;
}): { ok: true } | { ok: false; error: string } {
  if (input.adminPayoutStatus === 'approved') {
    return { ok: false, error: 'An approved payout cannot be reopened' };
  }
  if (input.invoiceStatus === 'released') {
    return { ok: false, error: 'A paid payout cannot be reopened' };
  }
  if (input.adminPayoutStatus !== 'rejected') {
    return { ok: false, error: 'Only a rejected payout that was never paid can be reopened' };
  }
  if (input.invoiceStatus === 'refunded') {
    return { ok: false, error: 'A fully refunded invoice cannot be paid' };
  }
  return { ok: true };
}
