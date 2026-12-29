/**
 * Step 3 payout and dispute hardening checks.
 * Uses in-memory mocks. No Firebase credentials required.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleEscrowAction } from '../lib/payments/escrowHandler';
import { handleApprovePayout } from '../lib/payments/payout';
import {
  canApprovePayoutForJob,
  canConfirmCompletionDuringDispute,
  canRejectPayout,
} from '../lib/payments/escrowState';
import {
  isBoliviaQrPayment,
  nextDisputeFundState,
  nextQrExpiryOnNewImage,
  payoutAlreadyRecorded,
} from '../lib/payments/disputeFunds';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

function mockRes() {
  return {
    statusCode: 200,
    headers: {} as Record<string, string | number>,
    body: undefined as unknown,
    setHeader(name: string, value: string | number) {
      this.headers[name] = value;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
}

function mockReq(partial: {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
}) {
  return {
    method: partial.method || 'POST',
    headers: partial.headers || {},
    body: partial.body,
    query: {},
    url: '',
  };
}

const heldInvoice = {
  userId: 'client-1',
  workerId: 'worker-1',
  jobId: 'job-1',
  subtotal: 100,
  platformFee: 0,
  total: 100,
  currency: 'BOB',
  status: 'held',
  paymentProvider: 'bolivia',
  boliviaPaymentStatus: 'verified',
};

function payoutDeps(overrides: {
  job?: Record<string, unknown>;
  invoice?: Record<string, unknown>;
  disputes?: Array<Record<string, unknown>>;
  rejectResult?: { ok: true } | { ok: false; status: number; error: string };
}) {
  const job: Record<string, unknown> = {
    id: 'job-1',
    invoiceId: 'inv-1',
    workerId: 'worker-1',
    status: 'completed',
    client_confirmed: true,
    worker_confirmed: true,
    ...(overrides.job || {}),
  };
  const invoice = { ...heldInvoice, ...(overrides.invoice || {}) };
  const disputes = overrides.disputes || [];
  let recorded: Record<string, unknown> | null = null;
  return {
    recorded: () => recorded,
    deps: {
      verifyIdToken: async (token: string) => {
        if (token === 'admin') return { uid: 'admin-1', admin: true };
        return { uid: 'worker-1', admin: false };
      },
      claimApproval: async () => {
        const gate = canApprovePayoutForJob({
          invoiceStatus: typeof invoice.status === 'string' ? invoice.status : '',
          adminPayoutStatus: typeof job.adminPayoutStatus === 'string' ? job.adminPayoutStatus : '',
          clientConfirmed: job.client_confirmed,
          workerConfirmed: job.worker_confirmed,
          jobStatus: job.status,
          disputes,
        });
        if (gate.ok === false) return { kind: 'rejected' as const, error: gate.error };
        if (gate.alreadyApproved) {
          return { kind: 'already' as const, workerAmount: 100, tufixFee: 0, currency: 'BOB' };
        }
        return {
          kind: 'claimed' as const,
          invoiceId: 'inv-1',
          workerId: 'worker-1',
          total: 100,
          currency: 'BOB',
          workerAmount: 100,
          tufixFee: 0,
        };
      },
      rejectPayout: async () => {
        if (overrides.rejectResult) return overrides.rejectResult;
        const gate = canRejectPayout({
          adminPayoutStatus: typeof job.adminPayoutStatus === 'string' ? job.adminPayoutStatus : '',
          invoiceStatus: typeof invoice.status === 'string' ? invoice.status : '',
        });
        if (gate.ok === false) return { ok: false as const, status: 409, error: gate.error };
        return { ok: true as const };
      },
      reopenPayout: async () => ({ ok: true as const }),
      releaseClaim: async () => undefined,
      transferToWorker: async () => ({ automatic: false }),
      finalizeApproval: async (input: Record<string, unknown>) => {
        recorded = input;
      },
    },
  };
}

async function checkPayoutGuards() {
  assert(!canApprovePayoutForJob({
    invoiceStatus: 'held',
    jobStatus: 'completed',
    clientConfirmed: false,
    workerConfirmed: true,
  }).ok, 'payout is refused when the client has not confirmed');

  assert(!canApprovePayoutForJob({
    invoiceStatus: 'held',
    jobStatus: 'completed',
    clientConfirmed: true,
    workerConfirmed: false,
  }).ok, 'payout is refused when the worker has not confirmed');

  assert(!canApprovePayoutForJob({
    invoiceStatus: 'held',
    jobStatus: 'in_progress',
    clientConfirmed: true,
    workerConfirmed: true,
  }).ok, 'payout is refused when the job is not finished');

  assert(!canApprovePayoutForJob({
    invoiceStatus: 'held',
    jobStatus: 'completed',
    clientConfirmed: true,
    workerConfirmed: true,
    disputes: [{ status: 'open' }],
  }).ok, 'payout is refused while a dispute found by jobId is open');

  assert(canApprovePayoutForJob({
    invoiceStatus: 'held',
    jobStatus: 'completed',
    clientConfirmed: true,
    workerConfirmed: true,
    disputes: [{ status: 'resolved' }],
  }).ok, 'payout is allowed after both confirmations and a resolved dispute');

  const missingClient = payoutDeps({ job: { client_confirmed: false } });
  const missingClientRes = mockRes();
  await handleApprovePayout(mockReq({
    headers: { authorization: 'Bearer admin' },
    body: { jobId: 'job-1', action: 'record_manual' },
  }) as never, missingClientRes as never, missingClient.deps);
  assert(missingClientRes.statusCode === 409, 'recording a payout is refused without client confirmation');

  const missingWorker = payoutDeps({ job: { worker_confirmed: false } });
  const missingWorkerRes = mockRes();
  await handleApprovePayout(mockReq({
    headers: { authorization: 'Bearer admin' },
    body: { jobId: 'job-1', action: 'approve' },
  }) as never, missingWorkerRes as never, missingWorker.deps);
  assert(missingWorkerRes.statusCode === 409, 'approving a payout is refused without worker confirmation');

  const openDispute = payoutDeps({ disputes: [{ id: 'disp-1', jobId: 'job-1', status: 'under_review' }] });
  const openDisputeRes = mockRes();
  await handleApprovePayout(mockReq({
    headers: { authorization: 'Bearer admin' },
    body: { jobId: 'job-1', action: 'record_manual' },
  }) as never, openDisputeRes as never, openDispute.deps);
  assert(openDisputeRes.statusCode === 409, 'recording a payout is refused while a dispute is open');

  const rejectAfterApproval = payoutDeps({
    job: { adminPayoutStatus: 'approved' },
    invoice: { status: 'released' },
  });
  const rejectRes = mockRes();
  await handleApprovePayout(mockReq({
    headers: { authorization: 'Bearer admin' },
    body: { jobId: 'job-1', action: 'reject' },
  }) as never, rejectRes as never, rejectAfterApproval.deps);
  assert(rejectRes.statusCode === 409, 'reject is refused after a payout was approved');
  assert(!canRejectPayout({ adminPayoutStatus: 'approved', invoiceStatus: 'released' }).ok, 'approved payouts cannot be rejected');
}

async function checkCompletionDuringDispute() {
  assert(!canConfirmCompletionDuringDispute({ disputes: [{ status: 'open' }] }).ok, 'completion is refused during an open dispute');
  assert(canConfirmCompletionDuringDispute({ disputes: [{ status: 'resolved' }] }).ok, 'completion is allowed after the dispute is resolved');

  const deps = {
    verifyIdToken: async () => ({ uid: 'client-1', admin: false }),
    loadInvoice: async () => heldInvoice,
    loadJob: async () => ({ id: 'job-1', disputeId: '', workerId: 'worker-1', user: { id: 'client-1' } }),
    loadDisputesForJob: async () => [{ id: 'disp-1', jobId: 'job-1', status: 'open', workerId: 'worker-1', clientId: 'client-1' }],
    submitBolivia: async () => undefined,
    confirmBolivia: async () => ({ alreadyHeld: false }),
    confirmCompletion: async () => ({ alreadyConfirmed: false }),
  };
  const blocked = mockRes();
  await handleEscrowAction(mockReq({
    headers: { authorization: 'Bearer client' },
    body: { action: 'confirm_completion', invoiceId: 'inv-1' },
  }) as never, blocked as never, deps);
  assert(blocked.statusCode === 409, 'completion confirmation is refused while a dispute is open');
  assert(String((blocked.body as { error?: string }).error || '').includes('dispute'), 'completion refusal names the open dispute');

  const forged = {
    ...deps,
    loadDisputesForJob: async () => [{ id: 'disp-forged', jobId: 'job-1', status: 'open', workerId: 'worker-9', clientId: 'client-9' }],
  };
  const ignored = mockRes();
  await handleEscrowAction(mockReq({
    headers: { authorization: 'Bearer client' },
    body: { action: 'confirm_completion', invoiceId: 'inv-1' },
  }) as never, ignored as never, forged);
  assert(ignored.statusCode === 200, 'a forged dispute with mismatched parties does not block completion');
}

function checkQrExpiryAndDisputeFunds() {
  assert(nextQrExpiryOnNewImage() === '', 'choosing a replacement QR clears the previous expiry');
  const upload = source('components/shared/PaymentQrUpload.tsx');
  assert(upload.includes('nextQrExpiryOnNewImage'), 'QR upload resets expiry when a new image is chosen');
  assert(upload.includes('setExpiryDate(nextExpiry)'), 'the expiry field is cleared for the replacement image');

  assert(isBoliviaQrPayment({ paymentProvider: 'bolivia', currency: 'USD' }), 'Bolivia QR keep-held follows the payment method');
  assert(isBoliviaQrPayment({ boliviaPaymentStatus: 'verified', currency: 'bob' }), 'a stored Bolivia claim is treated as a QR payment');
  assert(!isBoliviaQrPayment({ paymentProvider: 'stripe', currency: 'BOB' }), 'a Stripe BOB payment is not treated as Bolivia QR');

  const keepHeld = nextDisputeFundState({
    invoice: { status: 'held', paymentProvider: 'bolivia', currency: 'bob' },
    job: { adminPayoutStatus: 'pending' },
    transaction: { status: 'held' },
    fundAction: 'release_full',
  });
  assert(keepHeld.invoiceStatus === 'held' && keepHeld.transactionStatus === 'held', 'resolving a Bolivia QR dispute keeps funds held for manual payout');

  const stripeRelease = nextDisputeFundState({
    invoice: { status: 'held', paymentProvider: 'stripe', currency: 'BOB' },
    job: {},
    transaction: { status: 'held' },
    fundAction: 'release_full',
  });
  assert(stripeRelease.invoiceStatus === 'released', 'a non-QR BOB payment can still be released by dispute resolution');

  const afterPayout = nextDisputeFundState({
    invoice: { status: 'released', paymentProvider: 'bolivia', currency: 'BOB' },
    job: { adminPayoutStatus: 'approved' },
    transaction: { status: 'released' },
    fundAction: 'release_full',
  });
  assert(afterPayout.invoiceUnchanged && afterPayout.transactionUnchanged, 'resolving a dispute after payout leaves the recorded payout unchanged');
  assert(afterPayout.invoiceStatus === 'released' && afterPayout.transactionStatus === 'released', 'a recorded payout is not moved back to held');
  assert(payoutAlreadyRecorded({
    invoice: { status: 'released' },
    job: { adminPayoutStatus: 'approved' },
    transaction: { status: 'released' },
  }), 'a recorded payout is recognized from invoice, job, and transaction state');

  const app = source('App.tsx');
  assert(!app.includes("invoice.currency === 'BOB'"), 'dispute keep-held no longer depends on an exact BOB currency match');
  assert(source('lib/payments/disputeActions.ts').includes('nextDisputeFundState'), 'admin dispute resolution uses the payout-safe fund helper');
  assert(source('lib/payments/payout.ts').includes("where('jobId', '==', jobId)"), 'payout approval looks up disputes by jobId');
  assert(source('lib/payments/escrowHandler.ts').includes('canConfirmCompletionDuringDispute'), 'completion confirmation refuses an open dispute');
  assert(source('firestore.rules').includes('workerConfirmedUpdateOk'), 'rules restrict worker_confirmed writes');
  assert(source('firestore.rules').includes('disputeIdSetOnce'), 'rules allow disputeId to be set only once');
  assert(source('firestore.rules').includes('invoiceBoliviaPaymentStatusUnchanged'), 'parties cannot change boliviaPaymentStatus');
  assert(source('firestore.rules').includes('disputePartyAppendsMessagesOnly'), 'parties can only append dispute messages');
  assert(source('firestore.rules').includes('receiverMarksChatReadOnly'), 'message receivers can only mark chat messages read');
}

async function main() {
  await checkPayoutGuards();
  await checkCompletionDuringDispute();
  checkQrExpiryAndDisputeFunds();
  console.log('check-payout-dispute-hardening: ok');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
