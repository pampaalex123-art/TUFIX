/**
 * Escrow, Stripe, Mercado Pago, payout, CORS, and currency checks.
 * Handlers run with in-memory deps so this script needs no Firebase credentials.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleStripeCreateSession } from '../lib/payments/stripeCheckout';
import { handleStripeWebhook } from '../lib/payments/stripeWebhook';
import { handleMercadoPagoCreatePreference } from '../lib/payments/mercadoPagoPreference';
import { handleMercadoPagoWebhook } from '../lib/payments/mercadoPagoWebhook';
import { handleEscrowAction } from '../lib/payments/escrowHandler';
import { handleApprovePayout, invoiceBelongsToJob, firestoreRejectsUndefined, stripUndefined } from '../lib/payments/payout';
import { chargeFromInvoice, stripeUnitAmount } from '../lib/payments/amounts';
import { DEFAULT_PAYMENT_CURRENCY, resolvePaymentCurrency } from '../lib/payments/currency';
import {
  canAdminConfirmBolivia,
  canApprovePayout,
  canConfirmHeldJob,
  canMarkHeldFromProvider,
  canSubmitBoliviaPayment,
} from '../lib/payments/escrowState';
import {
  mercadoPagoSignatureHex,
  mercadoPagoSignatureManifest,
  verifyMercadoPagoSignature,
} from '../lib/payments/mpSignature';
import { isAllowedOrigin } from '../lib/http';
import { LAUNCH_PROMO_WAIVE_PLATFORM_FEE, calculateInvoiceTotals } from '../utils/platformFee';
import createSessionHandler from '../api/Stripe/create-session';
import createPreferenceHandler from '../api/mercadopago/create-preference';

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
  query?: Record<string, string>;
  url?: string;
}) {
  return {
    method: partial.method || 'POST',
    headers: partial.headers || {},
    body: partial.body,
    query: partial.query || {},
    url: partial.url || '',
  };
}

const pendingInvoice = {
  userId: 'client-1',
  workerId: 'worker-1',
  jobId: 'job-1',
  subtotal: 100,
  platformFee: 0,
  total: 100,
  currency: 'BOB',
  status: 'pending',
};

const heldInvoice = { ...pendingInvoice, status: 'held', transactionId: 'stripe_sess_1' };
const arsInvoice = { ...pendingInvoice, currency: 'ARS', total: 2500, subtotal: 2500 };

async function checkCurrencyAndFees() {
  assert(DEFAULT_PAYMENT_CURRENCY === 'BOB', 'missing currency defaults to BOB');
  assert(resolvePaymentCurrency('') === 'BOB', 'blank currency becomes BOB');
  assert(resolvePaymentCurrency('ARS') === 'ARS', 'stored ARS records stay ARS');
  assert(resolvePaymentCurrency('bob') === 'BOB', 'currency codes are normalized');
  assert(LAUNCH_PROMO_WAIVE_PLATFORM_FEE === true, 'main still waives the platform fee');
  const priced = calculateInvoiceTotals(80);
  assert(priced.platformFee === 0 && priced.total === 80, 'launch promo keeps a 0% fee');
  const derived = chargeFromInvoice('inv-1', { ...pendingInvoice, total: undefined, platformFee: undefined });
  assert(derived?.total === 100 && derived.platformFee === 0, 'missing total is recomputed with the 0% promo');
  const legacy = chargeFromInvoice('inv-ars', arsInvoice);
  assert(legacy?.currency === 'ARS' && legacy.total === 2500, 'legacy ARS invoices keep their amount and currency');
}

async function checkEscrowState() {
  assert(canSubmitBoliviaPayment({ status: 'pending' }).ok, 'pending invoices can submit a Bolivia claim');
  assert(!canSubmitBoliviaPayment({ status: 'held' }).ok, 'held invoices cannot resubmit as unpaid');
  assert(canAdminConfirmBolivia({ status: 'pending', boliviaPaymentStatus: 'pending_verification' }).ok, 'admin can confirm a pending Bolivia claim');
  assert(!canAdminConfirmBolivia({ status: 'pending' }).ok, 'admin cannot hold an invoice with no claim');
  assert(!canConfirmHeldJob({ status: 'pending' }).ok, 'unpaid pending invoices cannot be confirmed');
  assert(canConfirmHeldJob({ status: 'held' }).ok, 'held invoices can be confirmed');
  const replayHold = canMarkHeldFromProvider({ status: 'held' });
  assert(replayHold.ok && replayHold.alreadyHeld, 'replayed provider events stay idempotent');
  assert(!canApprovePayout({ invoiceStatus: 'pending' }).ok, 'payout rejects unpaid invoices');
  assert(canApprovePayout({ invoiceStatus: 'held' }).ok, 'payout accepts a held invoice');
  const repeatPayout = canApprovePayout({ invoiceStatus: 'released', adminPayoutStatus: 'approved' });
  assert(repeatPayout.ok && repeatPayout.alreadyApproved, 'repeat payout approval is idempotent');
  assert(!canApprovePayout({ invoiceStatus: 'held', adminPayoutStatus: 'processing' }).ok, 'in-flight payout cannot start twice');
}

async function checkStripeCheckout() {
  const created: Array<{ total: number; currency: string }> = [];
  const deps = {
    verifyIdToken: async (token: string) => {
      if (token === 'bad') throw new Error('bad');
      if (token === 'worker') return { uid: 'worker-1' };
      return { uid: 'client-1' };
    },
    loadInvoice: async (invoiceId: string) => {
      if (invoiceId === 'inv-ars') return arsInvoice;
      if (invoiceId === 'inv-held') return heldInvoice;
      if (invoiceId === 'missing') return null;
      return pendingInvoice;
    },
    createSession: async (input: { total: number; currency: string }) => {
      created.push({ total: input.total, currency: input.currency });
      return { id: 'sess_1', url: 'https://checkout.stripe.test/sess_1' };
    },
  };

  const unauth = mockRes();
  await handleStripeCreateSession(mockReq({ body: { invoiceId: 'inv-1', amount: 1 } }) as never, unauth as never, deps);
  assert(unauth.statusCode === 401, 'stripe checkout requires a bearer token');

  const worker = mockRes();
  await handleStripeCreateSession(mockReq({
    headers: { authorization: 'Bearer worker', origin: 'https://tufix.vercel.app' },
    body: { invoiceId: 'inv-1', amount: 1, currency: 'usd' },
  }) as never, worker as never, deps);
  assert(worker.statusCode === 403, 'only the invoice client can start checkout');

  const tampered = mockRes();
  await handleStripeCreateSession(mockReq({
    headers: { authorization: 'Bearer client', origin: 'https://evil.example' },
    body: { invoiceId: 'inv-1', amount: 1, currency: 'usd' },
  }) as never, tampered as never, deps);
  assert(tampered.statusCode === 200, 'client checkout uses the stored invoice');
  assert(created[0]?.total === 100 && created[0]?.currency === 'BOB', 'browser amount and currency are ignored');
  assert(tampered.headers['Access-Control-Allow-Origin'] === undefined, 'unknown origins are not reflected');

  const legacy = mockRes();
  await handleStripeCreateSession(mockReq({
    headers: { authorization: 'Bearer client', origin: 'https://tufix.vercel.app' },
    body: { invoiceId: 'inv-ars', amount: 1 },
  }) as never, legacy as never, deps);
  assert(created[1]?.currency === 'ARS' && created[1]?.total === 2500, 'legacy ARS checkout keeps ARS');
  assert(legacy.headers['Access-Control-Allow-Origin'] === 'https://tufix.vercel.app', 'known app origin is echoed');
  assert(String(legacy.headers['Access-Control-Allow-Origin'] || '') !== '*', 'stripe checkout does not use wildcard CORS');
}

async function checkStripeWebhook() {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  const holds: string[] = [];
  const holdCount = () => holds.length;
  const deps = {
    constructEvent: (_raw: Buffer, signature: string) => {
      if (signature !== 'sig_ok') throw new Error('bad sig');
      return {
        id: 'evt_1',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'sess_1',
            amount_total: stripeUnitAmount(100),
            currency: 'bob',
            metadata: { invoiceId: 'inv-1', jobId: 'job-1', workerId: 'worker-1' },
          },
        },
      } as never;
    },
    loadInvoice: async () => pendingInvoice,
    holdPaidInvoice: async (input: { eventId: string }) => {
      holds.push(input.eventId);
      return { ok: true as const, alreadyHeld: holds.length > 1, charge: chargeFromInvoice('inv-1', pendingInvoice)! };
    },
    markExpired: async () => undefined,
  };

  const badSig = mockRes();
  await handleStripeWebhook(mockReq({ headers: { 'stripe-signature': 'nope' } }) as never, badSig as never, deps, Buffer.from('{}'));
  assert(badSig.statusCode === 400, 'stripe webhook rejects a bad signature');

  const mismatch = mockRes();
  await handleStripeWebhook(mockReq({ headers: { 'stripe-signature': 'sig_ok' } }) as never, mismatch as never, {
    ...deps,
    constructEvent: () => ({
      id: 'evt_bad',
      type: 'checkout.session.completed',
      data: { object: { id: 'sess_x', amount_total: 1, currency: 'bob', metadata: { invoiceId: 'inv-1' } } },
    }) as never,
  }, Buffer.from('{}'));
  assert(mismatch.statusCode === 400, 'stripe webhook rejects an amount mismatch');
  assert(holdCount() === 0, 'mismatched payments do not hold funds');

  const first = mockRes();
  await handleStripeWebhook(mockReq({ headers: { 'stripe-signature': 'sig_ok' } }) as never, first as never, deps, Buffer.from('{}'));
  assert(first.statusCode === 200 && holds.join(',') === 'stripe_evt_1', 'verified stripe payment holds the invoice');

  const replay = mockRes();
  await handleStripeWebhook(mockReq({ headers: { 'stripe-signature': 'sig_ok' } }) as never, replay as never, deps, Buffer.from('{}'));
  assert(replay.statusCode === 200 && holdCount() === 2, 'replayed stripe events are accepted idempotently');
}

async function checkMercadoPago() {
  const created: Array<{ total: number; currency: string }> = [];
  const prefDeps = {
    verifyIdToken: async (token: string) => {
      if (token === 'bad') throw new Error('bad');
      return { uid: token === 'other' ? 'client-2' : 'client-1' };
    },
    loadInvoice: async (invoiceId: string) => (invoiceId === 'inv-ars' ? arsInvoice : pendingInvoice),
    createPreference: async (input: { total: number; currency: string }) => {
      created.push({ total: input.total, currency: input.currency });
      return { id: 'pref_1', init_point: 'https://mp.test/pay' };
    },
  };

  const unauth = mockRes();
  await handleMercadoPagoCreatePreference(mockReq({
    body: { invoiceId: 'inv-1', items: [{ unit_price: 1 }] },
  }) as never, unauth as never, prefDeps);
  assert(unauth.statusCode === 401, 'mercado pago preference requires auth');

  const other = mockRes();
  await handleMercadoPagoCreatePreference(mockReq({
    headers: { authorization: 'Bearer other', origin: 'https://tufix.vercel.app' },
    body: { invoiceId: 'inv-1', items: [{ unit_price: 1, currency_id: 'USD' }] },
  }) as never, other as never, prefDeps);
  assert(other.statusCode === 403, 'another user cannot pay someone else invoice');

  const ok = mockRes();
  await handleMercadoPagoCreatePreference(mockReq({
    headers: { authorization: 'Bearer client', origin: 'capacitor://localhost' },
    body: { invoiceId: 'inv-1', items: [{ unit_price: 1, currency_id: 'USD' }] },
  }) as never, ok as never, prefDeps);
  assert(ok.statusCode === 200, 'client can create a preference from the stored invoice');
  assert(created[0]?.total === 100 && created[0]?.currency === 'BOB', 'mercado pago ignores client prices');
  assert(ok.headers['Access-Control-Allow-Origin'] === 'capacitor://localhost', 'capacitor origin is allowed');

  const secret = 'mp_secret';
  const ts = '1700000000';
  const requestId = 'req-1';
  const paymentId = 'pay-1';
  const v1 = mercadoPagoSignatureHex(secret, mercadoPagoSignatureManifest(paymentId, requestId, ts));
  assert(verifyMercadoPagoSignature({
    secret,
    signatureHeader: `ts=${ts},v1=${v1}`,
    requestId,
    dataId: paymentId,
  }).ok, 'valid mercado pago signatures pass');
  assert(!verifyMercadoPagoSignature({
    secret,
    signatureHeader: `ts=${ts},v1=deadbeef`,
    requestId,
    dataId: paymentId,
  }).ok, 'invalid mercado pago signatures fail');

  const holds: string[] = [];
  const webhookDeps = {
    webhookSecret: secret,
    fetchPayment: async () => ({
      id: paymentId,
      status: 'approved',
      transaction_amount: 100,
      currency_id: 'BOB',
      external_reference: 'inv-1',
    }),
    loadInvoice: async () => pendingInvoice,
    holdPaidInvoice: async (input: { eventId: string }) => {
      holds.push(input.eventId);
      return { ok: true as const, alreadyHeld: holds.length > 1, charge: chargeFromInvoice('inv-1', pendingInvoice)! };
    },
  };

  const bad = mockRes();
  await handleMercadoPagoWebhook(mockReq({
    headers: { 'x-signature': `ts=${ts},v1=nope`, 'x-request-id': requestId },
    body: { data: { id: paymentId } },
  }) as never, bad as never, webhookDeps);
  assert(bad.statusCode === 401, 'mercado pago webhook rejects a bad signature');

  const paid = mockRes();
  await handleMercadoPagoWebhook(mockReq({
    headers: { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': requestId },
    body: { data: { id: paymentId } },
  }) as never, paid as never, webhookDeps);
  assert(paid.statusCode === 200 && holds[0] === 'mercadopago_pay-1', 'approved mercado pago payment holds the invoice');

  const replay = mockRes();
  await handleMercadoPagoWebhook(mockReq({
    headers: { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': requestId },
    body: { data: { id: paymentId } },
  }) as never, replay as never, webhookDeps);
  assert(replay.statusCode === 200 && holds.length === 2, 'replayed mercado pago events stay idempotent');
}

async function checkEscrowHandler() {
  const invoices = new Map<string, Record<string, unknown>>([['inv-1', { ...pendingInvoice }]]);
  const deps = {
    verifyIdToken: async (token: string) => {
      if (token === 'admin') return { uid: 'admin-1', admin: true };
      if (token === 'client') return { uid: 'client-1', admin: false };
      return { uid: 'worker-1', admin: false };
    },
    loadInvoice: async (invoiceId: string) => invoices.get(invoiceId) || null,
    loadJob: async () => ({ id: 'job-1' }),
    loadDisputesForJob: async () => [],
    submitBolivia: async ({ invoiceId }: { invoiceId: string }) => {
      invoices.set(invoiceId, { ...invoices.get(invoiceId), boliviaPaymentStatus: 'pending_verification' });
    },
    confirmBolivia: async ({ invoiceId }: { invoiceId: string }) => {
      invoices.set(invoiceId, { ...invoices.get(invoiceId), status: 'held', boliviaPaymentStatus: 'verified' });
      return { alreadyHeld: false };
    },
    confirmCompletion: async () => ({ alreadyConfirmed: false }),
  };

  const submit = mockRes();
  await handleEscrowAction(mockReq({
    headers: { authorization: 'Bearer client' },
    body: { action: 'submit_bolivia', invoiceId: 'inv-1', method: 'simple_qr' },
  }) as never, submit as never, deps);
  assert(submit.statusCode === 200, 'client can submit a Bolivia payment claim');
  assert((submit.body as { status: string }).status === 'pending', 'Bolivia claim leaves the invoice pending');
  assert(invoices.get('inv-1')?.boliviaPaymentStatus === 'pending_verification', 'claim is stored as pending verification');

  const workerConfirm = mockRes();
  await handleEscrowAction(mockReq({
    headers: { authorization: 'Bearer worker' },
    body: { action: 'confirm_bolivia', invoiceId: 'inv-1' },
  }) as never, workerConfirm as never, deps);
  assert(workerConfirm.statusCode === 403, 'non-admins cannot verify Bolivia payments');

  const adminConfirm = mockRes();
  await handleEscrowAction(mockReq({
    headers: { authorization: 'Bearer admin' },
    body: { action: 'confirm_bolivia', invoiceId: 'inv-1' },
  }) as never, adminConfirm as never, deps);
  assert(adminConfirm.statusCode === 200 && invoices.get('inv-1')?.status === 'held', 'admin verification holds the invoice');

  invoices.set('inv-pending', { ...pendingInvoice });
  const releasePending = mockRes();
  await handleEscrowAction(mockReq({
    headers: { authorization: 'Bearer client' },
    body: { action: 'confirm_completion', invoiceId: 'inv-pending' },
  }) as never, releasePending as never, deps);
  assert(releasePending.statusCode === 409, 'unpaid pending invoices cannot be released');
}

async function checkPayout() {
  let transfers = 0;
  let claimed = false;
  const deps = {
    verifyIdToken: async (token: string) => {
      if (token === 'admin') return { uid: 'admin-1', admin: true };
      return { uid: 'worker-1', admin: false };
    },
    claimApproval: async () => {
      if (claimed) {
        return { kind: 'already' as const, workerAmount: 100, tufixFee: 0, currency: 'BOB' };
      }
      claimed = true;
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
    transferToWorker: async () => {
      transfers += 1;
      return { automatic: false };
    },
    finalizeApproval: async (input: { payoutResult: unknown }) => {
      firestoreRejectsUndefined(input.payoutResult, 'adminPayoutResult');
    },
  };

  const denied = mockRes();
  await handleApprovePayout(mockReq({
    headers: { authorization: 'Bearer worker' },
    body: { jobId: 'job-1', action: 'approve' },
  }) as never, denied as never, deps);
  assert(denied.statusCode === 403, 'payout approval requires the admin claim');

  const first = mockRes();
  await handleApprovePayout(mockReq({
    headers: { authorization: 'Bearer admin', origin: 'https://tufix.vercel.app' },
    body: { jobId: 'job-1', action: 'approve' },
  }) as never, first as never, deps);
  assert(first.statusCode === 200 && transfers === 1, 'first approval pays once');
  assert((first.body as { tufixFee: number }).tufixFee === 0, 'launch promo payout keeps a 0 fee');

  const second = mockRes();
  await handleApprovePayout(mockReq({
    headers: { authorization: 'Bearer admin' },
    body: { jobId: 'job-1', action: 'approve' },
  }) as never, second as never, deps);
  assert(second.statusCode === 200 && transfers === 1, 'retrying approval does not pay twice');
  assert((second.body as { idempotent?: boolean }).idempotent === true, 'second approval is marked idempotent');

  let manualTransfers = 0;
  let recorded: { recordedBy?: string; bankReference?: string } | null = null;
  const manualDeps = {
    ...deps,
    claimApproval: async () => ({
      kind: 'claimed' as const,
      invoiceId: 'inv-1',
      workerId: 'worker-1',
      total: 100,
      currency: 'BOB',
      workerAmount: 100,
      tufixFee: 0,
    }),
    transferToWorker: async () => {
      manualTransfers += 1;
      return { automatic: true, transferId: 'should-not-run' };
    },
    releaseClaim: async () => undefined,
    finalizeApproval: async (input: { recordedBy: string; bankReference?: string; payoutResult: unknown }) => {
      firestoreRejectsUndefined(input.payoutResult, 'adminPayoutResult');
      recorded = input;
    },
  };
  const manual = mockRes();
  await handleApprovePayout(mockReq({
    headers: { authorization: 'Bearer admin' },
    body: { jobId: 'job-1', action: 'record_manual', bankReference: 'BNB-123' },
  }) as never, manual as never, manualDeps);
  assert(manual.statusCode === 200 && manualTransfers === 0, 'recording a manual payout never starts an automatic transfer');
  assert(recorded?.recordedBy === 'admin-1' && recorded?.bankReference === 'BNB-123', 'manual payout records the admin and bank reference');
  const stripped = stripUndefined({ manual: true, error: undefined, recordedBy: 'admin-1' });
  firestoreRejectsUndefined(stripped, 'adminPayoutResult');
  let rejectedUndefined = false;
  try {
    firestoreRejectsUndefined({ manual: true, error: undefined }, 'adminPayoutResult');
  } catch {
    rejectedUndefined = true;
  }
  assert(rejectedUndefined, 'undefined payout fields are rejected the way Firestore rejects them');

  let recovered = false;
  const failDeps = {
    ...manualDeps,
    claimApproval: async () => ({
      kind: 'claimed' as const,
      invoiceId: 'inv-1',
      workerId: 'worker-1',
      total: 100,
      currency: 'BOB',
      workerAmount: 100,
      tufixFee: 0,
    }),
    finalizeApproval: async () => {
      throw new Error('write failed');
    },
    releaseClaim: async () => {
      recovered = true;
    },
  };
  const failed = mockRes();
  await handleApprovePayout(mockReq({
    headers: { authorization: 'Bearer admin' },
    body: { jobId: 'job-1', action: 'record_manual' },
  }) as never, failed as never, failDeps);
  assert(failed.statusCode === 500 && recovered, 'a failed manual recording releases the processing claim');
  assert(invoiceBelongsToJob({
    jobId: 'job-1',
    jobInvoiceId: 'inv-1',
    jobWorkerId: 'worker-1',
    invoiceId: 'inv-1',
    invoiceJobId: 'job-1',
    invoiceWorkerId: 'worker-1',
  }), 'matching invoice and job pass the ownership check');
  assert(!invoiceBelongsToJob({
    jobId: 'job-1',
    jobInvoiceId: 'inv-other',
    jobWorkerId: 'worker-1',
    invoiceId: 'inv-other',
    invoiceJobId: 'job-2',
    invoiceWorkerId: 'worker-1',
  }), 'an invoice from another job is rejected');
}

function walkApi(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkApi(full, files);
    else if (entry.name.endsWith('.ts')) files.push(full);
  }
  return files;
}

async function checkRepoGuards() {
  const apiFiles = walkApi(path.join(root, 'api'));
  assert(apiFiles.length === 12, `expected 12 serverless functions, found ${apiFiles.length}`);
  const vercel = source('vercel.json');
  assert(vercel.includes('/api/payments/escrow'), 'escrow path is rewritten onto an existing function');
  assert(vercel.includes('/api/Stripe/create-session?paymentAction=escrow'), 'escrow rewrite targets the Stripe session function');
  assert(vercel.includes('/api/mercadopago/webhook'), 'mercado pago webhook path is rewritten');
  assert(vercel.includes('/api/mercadopago/create-preference?mpAction=webhook'), 'webhook rewrite stays inside the preference function');

  const app = source('App.tsx');
  const bolivia = source('components/shared/BoliviaPaymentModal.tsx');
  assert(!app.includes("status: 'held'"), 'App.tsx no longer writes invoice status held');
  assert(!app.includes("status: 'released'"), 'App.tsx no longer writes invoice status released from the browser payment path');
  assert(!bolivia.includes("status: 'held'"), 'Bolivia modal no longer self-marks held');
  assert(bolivia.includes('pending_verification') || bolivia.includes('pendiente de verificación'), 'Bolivia UX shows pending verification');
  assert(app.includes("invoice.status !== 'held'"), 'job confirmation requires a held invoice');
  assert(app.includes("action: 'confirm_completion'"), 'job confirmation goes through the escrow API');
  assert(app.includes("action: 'resolve_dispute'"), 'dispute resolution goes through the admin payout API');
  assert(source('lib/payments/disputeActions.ts').includes('SETTLEMENT_COLLECTION'), 'the server writes the dispute settlement record');

  const paymentModal = source('components/shared/PaymentModal.tsx');
  assert(paymentModal.includes('authorizedJsonHeaders'), 'payment modal sends the Firebase ID token');
  assert(!paymentModal.includes("currency_id: invoice.currency || 'ARS'"), 'payment modal no longer defaults missing currency to ARS');
  assert(paymentModal.includes("t('job location placeholder')"), 'PR #10 Bolivia location placeholder is preserved');
  assert(!paymentModal.includes('Buenos Aires'), 'PaymentModal no longer uses the Buenos Aires placeholder');

  assert(!source('api/Stripe/create-session.ts').includes("Allow-Origin', '*'"), 'stripe session CORS is not wildcard');
  assert(!source('api/mercadopago/create-preference.ts').includes("Allow-Origin', '*'"), 'mercado pago CORS is not wildcard');
  assert(source('api/mercadopago/create-preference.ts').includes('handleMercadoPagoWebhook'), 'webhook shares the preference function');
  assert(source('lib/payments/mercadoPagoPreference.ts').includes('charge.currency'), 'preference currency comes from the invoice');
  assert(source('lib/payments/payout.ts').includes('resolvePaymentCurrency'), 'payout currency preserves stored codes and defaults to BOB');
  assert(source('firestore.rules').includes('invoiceMoneyUnchanged'), 'rules freeze invoice amounts for clients');
  assert(source('firestore.rules').includes('processedPaymentEvents'), 'webhook idempotency collection is server-only');
  assert(!source('package.json').includes('tsx server.ts'), 'dev script no longer points at the dead server.ts copy');
  assert(isAllowedOrigin('https://evil.example') === false, 'arbitrary origins stay blocked');

  const sessionGet = mockRes();
  await createSessionHandler(mockReq({ method: 'GET' }) as never, sessionGet as never);
  assert(sessionGet.statusCode === 405, 'stripe session GET stays 405');
  const prefGet = mockRes();
  await createPreferenceHandler(mockReq({ method: 'GET' }) as never, prefGet as never);
  assert(prefGet.statusCode === 405, 'preference GET stays 405');
}

async function main() {
  await checkCurrencyAndFees();
  await checkEscrowState();
  await checkStripeCheckout();
  await checkStripeWebhook();
  await checkMercadoPago();
  await checkEscrowHandler();
  await checkPayout();
  await checkRepoGuards();
  console.log('escrow and payment checks passed');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
