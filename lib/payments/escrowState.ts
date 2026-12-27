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
}): { ok: true; alreadyApproved: boolean } | { ok: false; error: string } {
  if (input.adminPayoutStatus === 'approved') {
    return { ok: true, alreadyApproved: true };
  }
  if (input.adminPayoutStatus === 'processing' && !input.recoverProcessing) {
    return { ok: false, error: 'Payout is already being processed' };
  }
  if (input.invoiceStatus === 'released' || input.invoiceStatus === 'refunded' || input.invoiceStatus === 'partially_refunded') {
    return { ok: false, error: 'Invoice is already released or refunded' };
  }
  if (input.invoiceStatus !== 'held') {
    return { ok: false, error: 'Payout requires a held invoice' };
  }
  if (input.adminPayoutStatus === 'rejected') {
    return { ok: false, error: 'Payout was already rejected' };
  }
  return { ok: true, alreadyApproved: false };
}
