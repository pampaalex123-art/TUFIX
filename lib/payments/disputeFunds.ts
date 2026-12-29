import { resolvePaymentCurrency } from './currency.js';

export interface DisputeFundInvoice {
  status?: string;
  currency?: string;
  paymentProvider?: string;
  boliviaPaymentMethod?: string;
  boliviaPaymentStatus?: string;
  transactionId?: string;
}

export interface DisputeFundJob {
  adminPayoutStatus?: string;
}

export interface DisputeFundTransaction {
  status?: string;
}

export function isBoliviaQrPayment(invoice: DisputeFundInvoice | null | undefined): boolean {
  if (!invoice) return false;
  const provider = String(invoice.paymentProvider || '').toLowerCase();
  if (provider === 'bolivia') return true;
  if (provider === 'stripe' || provider === 'mercadopago') return false;
  if (invoice.boliviaPaymentMethod || invoice.boliviaPaymentStatus) return true;
  const transactionId = String(invoice.transactionId || '');
  if (transactionId.startsWith('bolivia_')) return true;
  if (transactionId.startsWith('stripe_') || transactionId.startsWith('mercadopago_')) return false;
  return resolvePaymentCurrency(invoice.currency) === 'BOB' && !provider;
}

export function payoutAlreadyRecorded(input: {
  invoice?: DisputeFundInvoice | null;
  job?: DisputeFundJob | null;
  transaction?: DisputeFundTransaction | null;
}): boolean {
  return input.invoice?.status === 'released'
    || input.job?.adminPayoutStatus === 'approved'
    || input.transaction?.status === 'released';
}

export function nextDisputeFundState(input: {
  invoice: DisputeFundInvoice;
  job?: DisputeFundJob | null;
  transaction?: DisputeFundTransaction | null;
  fundAction: 'release_full' | 'refund_full' | 'refund_partial';
  partialAmount?: number;
}): {
  invoiceStatus: string;
  transactionStatus: string;
  refundAmount?: number;
  invoiceUnchanged: boolean;
  transactionUnchanged: boolean;
} {
  const currentInvoiceStatus = input.invoice.status || '';
  const currentTransactionStatus = input.transaction?.status || currentInvoiceStatus || 'held';

  if (payoutAlreadyRecorded(input)) {
    return {
      invoiceStatus: currentInvoiceStatus,
      transactionStatus: currentTransactionStatus,
      invoiceUnchanged: true,
      transactionUnchanged: true,
    };
  }

  if (input.fundAction === 'release_full') {
    if (isBoliviaQrPayment(input.invoice)) {
      return {
        invoiceStatus: currentInvoiceStatus === 'held' ? 'held' : currentInvoiceStatus,
        transactionStatus: currentTransactionStatus === 'released' ? 'released' : 'held',
        invoiceUnchanged: currentInvoiceStatus === 'held' || currentInvoiceStatus === '',
        transactionUnchanged: currentTransactionStatus === 'held',
      };
    }
    return {
      invoiceStatus: 'released',
      transactionStatus: 'released',
      invoiceUnchanged: false,
      transactionUnchanged: false,
    };
  }

  if (input.fundAction === 'refund_full') {
    return {
      invoiceStatus: 'refunded',
      transactionStatus: 'refunded',
      refundAmount: undefined,
      invoiceUnchanged: false,
      transactionUnchanged: false,
    };
  }

  return {
    invoiceStatus: 'partially_refunded',
    transactionStatus: 'partially_refunded',
    refundAmount: input.partialAmount,
    invoiceUnchanged: false,
    transactionUnchanged: false,
  };
}

export function nextQrExpiryOnNewImage(): string {
  return '';
}
