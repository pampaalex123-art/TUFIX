/**
 * Earnings consistency and date-only parsing checks.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarizeEarnings, earnedAmountForJob } from '../utils/earningsMath';
import { calendarDateFromYmd } from '../utils/time';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

const now = new Date('2026-12-15T12:00:00');
const invoices = [1, 2, 3, 4].map((n) => ({
  id: `inv-${n}`,
  jobId: `job-${n}`,
  workerId: 'worker-1',
  subtotal: 250,
  platformFee: 0,
  total: 250,
  currency: 'BOB',
  status: 'held',
  createdAt: '2026-12-10T00:00:00.000Z',
}));
const jobs = [
  { id: 'job-1', workerId: 'worker-1', invoiceId: 'inv-1', status: 'completed', date: '2026-12-10', finalPrice: 250 },
  { id: 'job-2', workerId: 'worker-1', invoiceId: 'inv-2', status: 'in_progress', date: '2026-12-11', finalPrice: 250 },
  { id: 'job-3', workerId: 'worker-1', invoiceId: 'inv-3', status: 'accepted', date: '2026-12-12', finalPrice: 250 },
  { id: 'job-4', workerId: 'worker-1', invoiceId: 'inv-4', status: 'worker_completed', date: '2026-12-13', finalPrice: 250 },
];

const summary = summarizeEarnings({ workerId: 'worker-1', jobs, invoices, now });
assert(summary.monthEarnings === 250, `month earnings should be 250, got ${summary.monthEarnings}`);
assert(summary.totalEarnings === 250, `total earnings should be 250, got ${summary.totalEarnings}`);
assert(summary.avgJobValue === 250, `average should be 250, got ${summary.avgJobValue}`);
assert(summary.heldEscrow === 1000, `held escrow should stay 1000, got ${summary.heldEscrow}`);
assert(earnedAmountForJob(jobs[0], invoices) === 250, 'history amount for the completed job is 250');
assert(summary.currency === 'BOB', 'earnings currency comes from the invoice');

const parsed = calendarDateFromYmd('2026-12-29');
assert(parsed && parsed.getFullYear() === 2026 && parsed.getMonth() === 11 && parsed.getDate() === 29, 'YYYY-MM-DD stays on the same calendar day');
assert(!source('components/new/RaiseDisputeScreen.tsx').includes('new Date(job.date)'), 'raise dispute no longer parses a date-only string as UTC');
assert(source('components/worker/EarningsChart.tsx').includes('formatCurrency'), 'period chart uses invoice currency');
assert(!source('components/worker/EarningsChart.tsx').includes('>${Math.round'), 'period chart no longer hardcodes a dollar sign');
assert(!source('components/worker/EarningsScreen.tsx').includes('${job.finalPrice'), 'history no longer hardcodes a dollar sign');
assert(source('components/worker/EarningsScreen.tsx').includes('sm:hidden'), 'history has a phone layout');

console.log('check-earnings-and-dates: ok');
