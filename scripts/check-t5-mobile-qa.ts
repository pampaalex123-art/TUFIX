/**
 * T5 phone QA: invoice/chat overflow classes, worker status badges, card-detail
 * collection removed, and Bolivia copy that no longer contradicts payment flow.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatReviewDate } from '../utils/time';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

function main() {
  const invoice = source('components/worker/CreateJobInvoice.tsx');
  assert(invoice.includes('min-w-0 flex-1'), 'invoice description input can shrink on a phone');
  assert(invoice.includes('overflow-x-hidden'), 'invoice form clips horizontal overflow');

  const chat = source('components/shared/MessagingScreen.tsx');
  assert(chat.includes('min-w-0 flex-1 p-3'), 'chat input can shrink beside the send button');
  assert(chat.includes('overflow-x-hidden'), 'chat screen clips horizontal overflow');

  const dashboard = source('components/worker/WorkerDashboard.tsx');
  assert(dashboard.includes("request.status === 'in_progress'"), 'in-progress jobs show a status badge');
  assert(dashboard.includes("request.status === 'worker_completed'"), 'worker-finished jobs show a status badge');
  assert(dashboard.includes('request.createdAt'), 'worker list uses the real request timestamp when present');
  assert(dashboard.includes("t('scheduled_for'"), 'missing request timestamps are labeled as the scheduled date');

  const profile = source('components/worker/WorkerProfileEdit.tsx');
  assert(!profile.includes('paymentMethod_cardNumber'), 'worker profile no longer collects a card number');
  assert(!profile.includes("id: 'card'"), 'worker profile no longer offers the default-card payout option');
  assert(profile.includes('cardNumber'), 'stored card numbers are preserved on unrelated saves');

  const app = source('App.tsx');
  assert(app.includes("delete nextMethods[key]"), 'profile save drops newly typed card secrets');
  assert(app.includes('invoice sent wait for payment verification'), 'Bolivia invoice toast waits for payment verification');
  assert(!app.includes("toLocaleDateString('en-US', {month: 'long', year: 'numeric'})"), 'new reviews are no longer stored as English month names');

  const booking = source('components/user/BookingScreen.tsx');
  assert(!booking.includes('· {worker.avgJobCost.currency}'), 'booking price no longer repeats the currency code');

  const login = source('components/shared/LoginScreen.tsx');
  assert(login.includes('"launch promo note": "Comisión de plataforma gratis por ahora"'), 'promo note refers only to the fee');
  assert(login.includes('dirección exacta cuando se verifique el pago'), 'approx area copy waits for verified payment');
  assert(login.includes('Solo un recordatorio. No se debita nada automáticamente.'), 'Bolivia monthly hint does not claim an automatic debit');

  assert(formatReviewDate('December 2026', 'es').toLowerCase().includes('diciembre'), 'legacy English review dates display in Spanish');
  assert(formatReviewDate('December 2026', 'en').toLowerCase().includes('december'), 'legacy English review dates still display in English');
  assert(formatReviewDate('not-a-date', 'es') === 'not-a-date', 'unparsed review dates keep displaying');

  console.log('check-t5-mobile-qa: ok');
}

main();
