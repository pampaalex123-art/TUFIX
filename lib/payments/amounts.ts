import { calculateInvoiceTotals, LAUNCH_PROMO_WAIVE_PLATFORM_FEE } from '../../utils/platformFee.js';
import { resolvePaymentCurrency } from './currency.js';

export interface InvoiceCharge {
  invoiceId: string;
  jobId: string;
  workerId: string;
  clientId: string;
  subtotal: number;
  platformFee: number;
  total: number;
  currency: string;
  status: string;
  boliviaPaymentStatus?: string;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function invoiceClientId(data: Record<string, unknown> | null | undefined): string {
  if (!data) return '';
  if (typeof data.userId === 'string' && data.userId) return data.userId;
  if (typeof data.clientId === 'string' && data.clientId) return data.clientId;
  return '';
}

/**
 * Charge comes from the stored invoice. Historical ARS totals stay as written.
 * If total is missing, recompute from subtotal with the current launch-promo flag
 * (0% fee on main unless the flag is turned off).
 */
export function chargeFromInvoice(
  invoiceId: string,
  data: Record<string, unknown> | null | undefined,
): InvoiceCharge | null {
  if (!data) return null;
  const subtotal = asNumber(data.subtotal);
  const storedFee = asNumber(data.platformFee);
  const storedTotal = asNumber(data.total);
  let platformFee = storedFee;
  let total = storedTotal;
  if (total == null && subtotal != null) {
    const priced = calculateInvoiceTotals(subtotal, LAUNCH_PROMO_WAIVE_PLATFORM_FEE);
    platformFee = priced.platformFee;
    total = priced.total;
  }
  if (total == null || !(total > 0)) return null;
  if (platformFee == null) platformFee = 0;
  if (subtotal == null) {
    return {
      invoiceId,
      jobId: typeof data.jobId === 'string' ? data.jobId : '',
      workerId: typeof data.workerId === 'string' ? data.workerId : '',
      clientId: invoiceClientId(data),
      subtotal: total - platformFee,
      platformFee,
      total,
      currency: resolvePaymentCurrency(typeof data.currency === 'string' ? data.currency : ''),
      status: typeof data.status === 'string' ? data.status : '',
      boliviaPaymentStatus: typeof data.boliviaPaymentStatus === 'string' ? data.boliviaPaymentStatus : undefined,
    };
  }
  return {
    invoiceId,
    jobId: typeof data.jobId === 'string' ? data.jobId : '',
    workerId: typeof data.workerId === 'string' ? data.workerId : '',
    clientId: invoiceClientId(data),
    subtotal,
    platformFee,
    total,
    currency: resolvePaymentCurrency(typeof data.currency === 'string' ? data.currency : ''),
    status: typeof data.status === 'string' ? data.status : '',
    boliviaPaymentStatus: typeof data.boliviaPaymentStatus === 'string' ? data.boliviaPaymentStatus : undefined,
  };
}

/** Stripe expects the smallest currency unit. */
export function stripeUnitAmount(total: number): number {
  return Math.round(total * 100);
}

export function amountsMatchMajor(paid: number, expected: number): boolean {
  return Math.round(paid * 100) === Math.round(expected * 100);
}

export function amountsMatchMinor(paidMinor: number, expectedMajor: number): boolean {
  return Math.round(paidMinor) === stripeUnitAmount(expectedMajor);
}
