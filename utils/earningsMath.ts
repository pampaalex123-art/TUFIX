/**
 * Worker earnings figures.
 *
 * Earned money is the worker share of completed jobs.
 * Held money is still in escrow and is reported separately.
 * Month, total, average, period chart, trend chart, and history all use earned.
 */
import { splitPayoutFromInvoice } from './platformFee';

export interface EarningsInvoice {
  id: string;
  jobId: string;
  workerId: string;
  subtotal: number;
  platformFee: number;
  total: number;
  currency: string;
  status: string;
  paidAt?: string;
  createdAt: string;
}

export interface EarningsJob {
  id: string;
  workerId: string;
  invoiceId?: string;
  status: string;
  date: string;
  finalPrice?: number;
}

export interface EarningsSettlement {
  jobId: string;
  invoiceId: string;
  workerPayoutAmount: number;
  tufixFee: number;
}

export function invoiceForJob(job: EarningsJob, invoices: EarningsInvoice[]): EarningsInvoice | undefined {
  return invoices.find((inv) => inv.jobId === job.id || inv.id === job.invoiceId);
}

export function workerShareForInvoice(
  invoice: EarningsInvoice | undefined,
  settlement?: EarningsSettlement | null,
): number {
  if (settlement) return settlement.workerPayoutAmount;
  if (!invoice) return 0;
  if (invoice.status === 'refunded') return 0;
  return splitPayoutFromInvoice(invoice.total, invoice.platformFee).workerAmount;
}

export function earnedAmountForJob(
  job: EarningsJob,
  invoices: EarningsInvoice[],
  settlements: EarningsSettlement[] = [],
): number {
  if (job.status !== 'completed') return 0;
  const invoice = invoiceForJob(job, invoices);
  const settlement = invoice
    ? settlements.find((item) => item.invoiceId === invoice.id || item.jobId === job.id)
    : settlements.find((item) => item.jobId === job.id);
  if (invoice || settlement) return workerShareForInvoice(invoice, settlement);
  return typeof job.finalPrice === 'number' ? job.finalPrice : 0;
}

export function heldAmountForInvoice(
  invoice: EarningsInvoice,
  settlements: EarningsSettlement[] = [],
): number {
  if (invoice.status !== 'held' && invoice.status !== 'partially_refunded') return 0;
  const settlement = settlements.find((item) => item.invoiceId === invoice.id || item.jobId === invoice.jobId);
  return workerShareForInvoice(invoice, settlement);
}

export function summarizeEarnings(input: {
  workerId: string;
  jobs: EarningsJob[];
  invoices: EarningsInvoice[];
  settlements?: EarningsSettlement[];
  now?: Date;
}): {
  monthEarnings: number;
  totalEarnings: number;
  avgJobValue: number;
  heldEscrow: number;
  releasedFunds: number;
  completedCount: number;
  currency: string;
} {
  const now = input.now || new Date();
  const settlements = input.settlements || [];
  const jobs = input.jobs.filter((job) => job.workerId === input.workerId);
  const invoices = input.invoices.filter((invoice) => invoice.workerId === input.workerId);
  const completed = jobs.filter((job) => job.status === 'completed');
  let monthEarnings = 0;
  let totalEarnings = 0;
  for (const job of completed) {
    const amount = earnedAmountForJob(job, invoices, settlements);
    totalEarnings += amount;
    const jobDate = new Date(`${job.date}T12:00:00`);
    if (jobDate.getFullYear() === now.getFullYear() && jobDate.getMonth() === now.getMonth()) {
      monthEarnings += amount;
    }
  }
  const heldEscrow = invoices.reduce((sum, invoice) => sum + heldAmountForInvoice(invoice, settlements), 0);
  const releasedFunds = invoices
    .filter((invoice) => invoice.status === 'released')
    .reduce((sum, invoice) => {
      const settlement = settlements.find((item) => item.invoiceId === invoice.id || item.jobId === invoice.jobId);
      return sum + workerShareForInvoice(invoice, settlement);
    }, 0);
  const currency = invoices[0]?.currency || 'BOB';
  return {
    monthEarnings,
    totalEarnings,
    avgJobValue: completed.length > 0 ? totalEarnings / completed.length : 0,
    heldEscrow,
    releasedFunds,
    completedCount: completed.length,
    currency,
  };
}
