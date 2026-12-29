/**
 * Dispute window, settlement math, server-only settlement trust, and payout
 * exceptions. In-memory mocks only. No Firebase credentials required.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canOpenDispute } from '../lib/payments/disputeWindow';
import { computeSettlementAmounts, amountsWithinReceived } from '../lib/payments/settlementMath';
import {
  isServerSettlement,
  settlementAuthorizesWorkerPayout,
} from '../lib/payments/disputeSettlement';
import {
  canApprovePayoutForJob,
  canReopenRejectedPayout,
} from '../lib/payments/escrowState';
import { handleAdminDisputeMoneyAction, handleRaiseDispute } from '../lib/payments/disputeActions';
import { handleApprovePayout } from '../lib/payments/payout';
import { splitPayoutFromInvoice } from '../utils/platformFee';
import { disputeMatchesJob, invoiceMatchesJob } from '../lib/payments/jobParties';
import { invoiceBelongsToJob } from '../lib/payments/payout';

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

function mockReq(partial: { method?: string; headers?: Record<string, string>; body?: unknown }) {
  return {
    method: partial.method || 'POST',
    headers: partial.headers || {},
    body: partial.body,
    query: {},
    url: '',
  };
}

const serverSettlement = {
  id: 'job-1',
  jobId: 'job-1',
  disputeId: 'disp-1',
  invoiceId: 'inv-1',
  clientId: 'client-1',
  workerId: 'worker-1',
  action: 'refund_partial' as const,
  resolution: 'split',
  receivedAmount: 100,
  refundAmount: 40,
  remainderHeld: 60,
  workerPayoutAmount: 60,
  tufixFee: 0,
  decidedBy: 'admin-1',
  decidedAt: '2026-12-29T00:00:00.000Z',
  writtenBy: 'server' as const,
  schemaVersion: 1 as const,
  payoutAuthorized: true,
  refundTransferStatus: 'pending' as const,
};

function checkWindow() {
  assert(canOpenDispute({ invoiceStatus: 'held', jobStatus: 'in_progress' }).ok, 'held in-progress jobs can be disputed');
  assert(canOpenDispute({ invoiceStatus: 'held', jobStatus: 'worker_completed' }).ok, 'a worker can dispute when the client never confirms');
  assert(canOpenDispute({ invoiceStatus: 'held', jobStatus: 'accepted' }).ok, 'held accepted jobs can be disputed');
  assert(!canOpenDispute({ invoiceStatus: 'pending', jobStatus: 'accepted' }).ok, 'unverified payments cannot be disputed');
  assert(!canOpenDispute({ invoiceStatus: 'held', jobStatus: 'pending' }).ok, 'pending jobs cannot be disputed');
  assert(!canOpenDispute({ invoiceStatus: 'released', jobStatus: 'completed', adminPayoutStatus: 'approved' }).ok, 'paid jobs cannot be disputed');
  const existing = canOpenDispute({ invoiceStatus: 'held', jobStatus: 'completed', existingDisputeId: 'disp-1' });
  assert(existing.ok === false && existing.existing, 'a second dispute is refused and named as existing');
}

function checkMath() {
  const promo = computeSettlementAmounts({ total: 100, platformFee: 0, action: 'release_full' });
  assert(promo.workerPayoutAmount === 100 && promo.tufixFee === 0, 'promo full release keeps current 0% payout math');

  const standard = computeSettlementAmounts({ total: 1100, platformFee: 100, action: 'release_full' });
  const current = splitPayoutFromInvoice(1100, 100);
  assert(standard.workerPayoutAmount === current.workerAmount && standard.tufixFee === current.tufixFee, 'full release keeps current 10% payout math');

  const partialPromo = computeSettlementAmounts({ total: 100, platformFee: 0, action: 'refund_partial', partialRefundAmount: 40 });
  assert(partialPromo.refundAmount === 40 && partialPromo.workerPayoutAmount === 60 && partialPromo.tufixFee === 0, 'promo partial refund pays the remainder to the worker');
  assert(amountsWithinReceived(partialPromo), 'promo partial amounts stay within the received total');

  const partialFee = computeSettlementAmounts({ total: 1100, platformFee: 100, action: 'refund_partial', partialRefundAmount: 550 });
  assert(partialFee.remainderHeld === 550, 'partial refund remainder is received minus refund');
  assert(amountsWithinReceived(partialFee), 'fee partial amounts stay within the received total');
  assert(partialFee.refundAmount + partialFee.workerPayoutAmount + partialFee.tufixFee <= 1100.001, 'payout plus refund plus fee cannot exceed receipts');

  const fullRefund = computeSettlementAmounts({ total: 1100, platformFee: 100, action: 'refund_full' });
  assert(fullRefund.refundAmount === 1100 && fullRefund.workerPayoutAmount === 0, 'full refund returns the received total');

  let threw = false;
  try {
    computeSettlementAmounts({ total: 100, platformFee: 0, action: 'refund_partial', partialRefundAmount: 100 });
  } catch {
    threw = true;
  }
  assert(threw, 'a partial refund equal to the total is rejected');
}

function checkSettlementTrust() {
  assert(isServerSettlement(serverSettlement), 'a complete server record is recognized');
  assert(!isServerSettlement({ ...serverSettlement, writtenBy: 'client' }), 'a client-written marker is not trusted');
  assert(!settlementAuthorizesWorkerPayout({ ...serverSettlement, writtenBy: 'browser' }, 'job-1'), 'browser records cannot authorize payout');
  assert(settlementAuthorizesWorkerPayout(serverSettlement, 'job-1'), 'a server partial-refund settlement authorizes the remainder payout');
  assert(!settlementAuthorizesWorkerPayout({ ...serverSettlement, action: 'refund_full', payoutAuthorized: false, workerPayoutAmount: 0 }, 'job-1'), 'a full refund does not authorize a worker payout');

  assert(canApprovePayoutForJob({
    invoiceStatus: 'held',
    jobStatus: 'worker_completed',
    clientConfirmed: false,
    workerConfirmed: true,
    settlementAuthorizesPayout: true,
  }).ok, 'a server settlement can authorize payout without client confirmation');

  assert(!canApprovePayoutForJob({
    invoiceStatus: 'held',
    jobStatus: 'worker_completed',
    clientConfirmed: false,
    workerConfirmed: true,
    settlementAuthorizesPayout: false,
  }).ok, 'without a server settlement, missing client confirmation still blocks payout');

  assert(canApprovePayoutForJob({
    invoiceStatus: 'partially_refunded',
    jobStatus: 'completed',
    settlementAuthorizesPayout: true,
  }).ok, 'a partial-refund remainder can enter the payout queue');

  assert(!canApprovePayoutForJob({
    invoiceStatus: 'partially_refunded',
    jobStatus: 'completed',
    clientConfirmed: true,
    workerConfirmed: true,
  }).ok, 'partially refunded invoices stay blocked without a server settlement');

  assert(canReopenRejectedPayout({ adminPayoutStatus: 'rejected', invoiceStatus: 'held' }).ok, 'a rejected unpaid payout can be reopened');
  assert(!canReopenRejectedPayout({ adminPayoutStatus: 'approved', invoiceStatus: 'released' }).ok, 'an approved payout cannot be reopened');
}

async function checkHandlers() {
  const raiseExisting = mockRes();
  await handleRaiseDispute(mockReq({
    headers: { authorization: 'Bearer client' },
    body: { action: 'raise_dispute', jobId: 'job-1', reason: 'again' },
  }) as never, raiseExisting as never, {
    verifyIdToken: async () => ({ uid: 'client-1' }),
    raiseDispute: async () => ({ kind: 'existing', disputeId: 'disp-1' }),
    resolveDispute: async () => ({ kind: 'rejected', status: 500, error: 'unused' }),
    recordRefund: async () => ({ kind: 'rejected', status: 500, error: 'unused' }),
  });
  assert(raiseExisting.statusCode === 200, 'raising a second dispute returns the existing dispute');
  assert((raiseExisting.body as { existing?: boolean }).existing === true, 'the second-dispute response is not silent');

  const partyResolve = mockRes();
  await handleAdminDisputeMoneyAction(mockReq({
    headers: { authorization: 'Bearer client' },
    body: { action: 'resolve_dispute', disputeId: 'disp-1', resolution: 'no', fundAction: 'release_full' },
  }) as never, partyResolve as never, {
    verifyIdToken: async () => ({ uid: 'client-1', admin: false }),
    raiseDispute: async () => ({ kind: 'rejected', status: 500, error: 'unused' }),
    resolveDispute: async () => ({ kind: 'rejected', status: 500, error: 'should not run' }),
    recordRefund: async () => ({ kind: 'rejected', status: 500, error: 'unused' }),
  });
  assert(partyResolve.statusCode === 403, 'a party cannot resolve a dispute');

  const forgedPayout = mockRes();
  await handleApprovePayout(mockReq({
    headers: { authorization: 'Bearer admin' },
    body: { jobId: 'job-1', action: 'record_manual' },
  }) as never, forgedPayout as never, {
    verifyIdToken: async () => ({ uid: 'admin-1', admin: true }),
    claimApproval: async () => {
      const gate = canApprovePayoutForJob({
        invoiceStatus: 'held',
        jobStatus: 'worker_completed',
        clientConfirmed: false,
        workerConfirmed: true,
        settlementAuthorizesPayout: settlementAuthorizesWorkerPayout({
          ...serverSettlement,
          writtenBy: 'client',
        }, 'job-1'),
      });
      if (gate.ok === false) return { kind: 'rejected' as const, error: gate.error };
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
    rejectPayout: async () => ({ ok: true as const }),
    reopenPayout: async () => ({ ok: true as const }),
    releaseClaim: async () => undefined,
    transferToWorker: async () => ({ automatic: false }),
    finalizeApproval: async () => undefined,
  });
  assert(forgedPayout.statusCode === 409, 'a forged client settlement cannot authorize payout');
}

function checkPartyMatching() {
  const job = { user: { id: 'client-1' }, workerId: 'worker-1', invoiceId: 'inv-1' };
  assert(invoiceMatchesJob({
    jobId: 'job-1',
    job,
    invoiceId: 'inv-1',
    invoice: { jobId: 'job-1', workerId: 'worker-1', userId: 'client-1' },
  }), 'an invoice matches a job that stores the client only under user.id');
  assert(!invoiceMatchesJob({
    jobId: 'job-1',
    job,
    invoiceId: 'inv-1',
    invoice: { jobId: 'job-1', workerId: 'worker-1', userId: 'client-2' },
  }), 'an invoice with a different client does not match the job');
  assert(disputeMatchesJob({
    jobId: 'job-1',
    job,
    dispute: { jobId: 'job-1', workerId: 'worker-1', clientId: 'client-1' },
  }), 'a dispute matches the job parties');
  assert(!disputeMatchesJob({
    jobId: 'job-1',
    job,
    dispute: { jobId: 'job-1', workerId: 'worker-9', clientId: 'client-1', status: 'open' },
  }), 'a forged dispute with the wrong worker is ignored');
  assert(!invoiceBelongsToJob({
    jobId: 'job-1',
    jobInvoiceId: 'inv-1',
    jobWorkerId: 'worker-1',
    jobClientId: 'client-1',
    invoiceId: 'inv-1',
    invoiceJobId: 'job-1',
    invoiceWorkerId: 'worker-1',
    invoiceClientId: 'client-2',
  }), 'payout rejects an invoice whose client does not match the job');
}

function checkSourceGuards() {
  const payout = source('lib/payments/payout.ts');
  assert(payout.includes('settlementAuthorizesWorkerPayout'), 'payout reads the server settlement helper');
  assert(payout.includes('SETTLEMENT_COLLECTION'), 'payout loads the settlement collection');
  assert(!payout.includes('fundResolution'), 'payout does not trust dispute.fundResolution');
  const rules = source('firestore.rules');
  assert(rules.includes('match /disputeSettlements/{jobId}'), 'settlement collection has rules');
  assert(rules.includes('allow create, update, delete: if false'), 'clients cannot write settlement records');
  assert(rules.includes('invoiceCreateMatchesJob'), 'invoice creates must match the referenced job parties');
  assert(rules.includes('disputeCreateWindowOk'), 'dispute creates must match the referenced job parties');
  const app = source('App.tsx');
  assert(app.includes("action: 'raise_dispute'"), 'raising a dispute goes through the escrow API');
  assert(!app.includes("t('dispute has been resolved and funds have been processed')") || app.includes('dispute decision recorded money not transferred'), 'resolution toast no longer claims funds were processed');
  const apiFiles = source('api/admin/approve-payout.ts');
  assert(apiFiles.includes('handleApprovePayout'), 'dispute money actions stay inside the existing payout function');
}

async function main() {
  checkWindow();
  checkMath();
  checkSettlementTrust();
  checkPartyMatching();
  await checkHandlers();
  checkSourceGuards();
  console.log('check-dispute-settlement: ok');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
