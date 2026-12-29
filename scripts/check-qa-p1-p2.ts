/**
 * Targeted checks for the overnight QA P1/P2 functional fixes:
 * month navigation, mixed-currency totals, past booking slots, and Stripe path.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatCurrencyTotals, sumAmountsByCurrency } from '../utils/currencyTotals';
import { isSlotPastOnDate, shiftCalendarMonth, toLocalDateString } from '../utils/time';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

function walkApi(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkApi(full, files);
    else if (entry.name.endsWith('.ts')) files.push(full);
  }
  return files;
}

function checkMonthNavigation() {
  const jan31 = new Date(2026, 0, 31);
  const fromJan = shiftCalendarMonth(jan31, 1);
  assert(fromJan.getFullYear() === 2026 && fromJan.getMonth() === 1 && fromJan.getDate() === 1, 'Jan 31 advances to Feb 1');

  const mar31 = new Date(2026, 2, 31);
  const backFromMar = shiftCalendarMonth(mar31, -1);
  assert(backFromMar.getMonth() === 1 && backFromMar.getDate() === 1, 'Mar 31 goes back to Feb 1');

  const dec31 = new Date(2026, 11, 31);
  const fromDec = shiftCalendarMonth(dec31, 1);
  assert(fromDec.getFullYear() === 2027 && fromDec.getMonth() === 0 && fromDec.getDate() === 1, 'Dec 31 advances to Jan 1 of the next year');

  const jan1 = new Date(2026, 0, 1);
  const backFromJan = shiftCalendarMonth(jan1, -1);
  assert(backFromJan.getFullYear() === 2025 && backFromJan.getMonth() === 11 && backFromJan.getDate() === 1, 'Jan 1 goes back to Dec 1 of the previous year');

  for (const file of [
    'components/user/BookingScreen.tsx',
    'components/worker/WorkerProfileEdit.tsx',
    'components/common/AvailabilityCalendar.tsx',
  ]) {
    const text = source(file);
    assert(!text.includes('setMonth('), `${file} no longer uses setMonth rollover`);
    assert(text.includes('shiftCalendarMonth'), `${file} uses shiftCalendarMonth`);
  }
}

function checkCurrencyAggregation() {
  const totals = sumAmountsByCurrency(
    [
      { total: 150, currency: 'BOB' },
      { total: 40, currency: 'USD' },
      { total: 2500, currency: 'ARS' },
      { total: 20, currency: '' },
      { total: 10, currency: undefined },
    ],
    (item) => item.total,
    (item) => item.currency,
  );
  assert(totals.BOB === 180, 'missing currency defaults to BOB and stays in the BOB bucket');
  assert(totals.USD === 40, 'USD stays separate from BOB');
  assert(totals.ARS === 2500, 'ARS stays separate from BOB');
  assert(Object.keys(totals).length === 3, 'mixed currencies are not collapsed into one total');

  const formatted = formatCurrencyTotals(totals);
  assert(formatted.includes('·'), 'mixed currency totals render side by side');
  assert(formatted.includes('BOB') || formatted.includes('Bs'), 'BOB total is labeled');
  assert(!formatted.includes('2720'), 'mixed amounts are not summed into one number');

  const single = formatCurrencyTotals({ BOB: 150 });
  assert(!single.includes('·'), 'a single currency renders as one formatted total');

  const adminTx = source('components/admin/AdminTransactionsScreen.tsx');
  assert(adminTx.includes('sumAmountsByCurrency'), 'admin transactions aggregate per currency');
  assert(!adminTx.includes("formatCurrency(financialStats.platformRevenue, 'USD')"), 'admin totals are not forced to USD');
  assert(source('components/admin/AdminDashboard.tsx').includes("formatCurrency(worker.totalEarnings || 0, worker.avgJobCost?.currency || 'BOB')"), 'admin dashboard earnings use the worker currency');
  assert(source('components/admin/WorkerProfileAdminView.tsx').includes('formatCurrency(invoice.total, invoice.currency'), 'worker admin receipts use formatCurrency');
  assert(source('components/admin/ClientProfileAdminView.tsx').includes('formatCurrency(invoice.total, invoice.currency'), 'client admin receipts use formatCurrency');
}

function checkPastSlots() {
  const today = new Date(2026, 11, 24, 14, 30, 0);
  assert(toLocalDateString(today) === '2026-12-24', 'fixture date stays on the local calendar day');
  assert(isSlotPastOnDate(today, '09:00', today), 'morning slots are past in the afternoon');
  assert(isSlotPastOnDate(today, '14:00', today), 'the current hour slot is past once it has started');
  assert(isSlotPastOnDate(today, '14:30', today), 'a slot at the current minute is past');
  assert(!isSlotPastOnDate(today, '15:00', today), 'later slots today stay bookable');

  const tomorrow = new Date(2026, 11, 25, 8, 0, 0);
  assert(!isSlotPastOnDate(tomorrow, '00:00', today), 'overnight spillover onto tomorrow is not treated as past');
  assert(!isSlotPastOnDate(tomorrow, '09:00', today), 'tomorrow daytime slots stay open');

  const booking = source('components/user/BookingScreen.tsx');
  assert(booking.includes('in_progress') && booking.includes('worker_completed'), 'active in-progress jobs still lock slots');
  assert(booking.includes('classifySlotsForDate'), 'booking screen classifies slots for the selected date');
  assert(source('utils/bookingSlots.ts').includes('isSlotPastOnMarketDate'), 'booking slots filter past times on the Bolivia market clock');
}

function checkPaymentAndDisputeGuards() {
  const paymentModal = source('components/shared/PaymentModal.tsx');
  assert(paymentModal.includes("'/api/Stripe/create-session'"), 'card checkout posts to the Stripe function path');
  assert(!paymentModal.includes("'/api/stripe/create-session'"), 'card checkout no longer uses the lowercase Stripe path');
  assert(paymentModal.includes("t('payment could not start')"), 'Stripe failures show a user-facing error');

  const bolivia = source('components/shared/BoliviaPaymentModal.tsx');
  assert(bolivia.includes('if (!invoiceId)'), 'missing invoice id is handled before submit');
  assert(!bolivia.includes("if (!invoiceId) {\n      setStep('confirm');"), 'missing invoice id no longer fakes a successful claim');
  assert(bolivia.includes('setSubmitting(true)'), 'Bolivia submit has a loading guard');
  assert(bolivia.includes("setStep('confirm')"), 'confirm step still exists after a successful claim');

  const app = source('App.tsx');
  assert(app.includes("t('booking request failed')"), 'failed bookings show an error toast');
  assert(app.includes("t('dispute opened successfully')"), 'successful disputes show a success toast');
  assert(!app.includes("showAlert(t('provide dispute reason alert'))"), 'raising a dispute no longer shows the empty-reason alert after submit');

  const messaging = source('components/shared/MessagingScreen.tsx');
  assert(messaging.includes('inferMarketplaceCountry'), 'Bolivia payment modal uses marketplace country inference');
  assert(!messaging.includes("phoneCode === '+591'"), 'Bolivia payment modal is no longer phone-prefix only');

  const apiFiles = walkApi(path.join(root, 'api'));
  assert(apiFiles.length === 12, `expected 12 serverless functions, found ${apiFiles.length}`);
}

function main() {
  checkMonthNavigation();
  checkCurrencyAggregation();
  checkPastSlots();
  checkPaymentAndDisputeGuards();
  console.log('check-qa-p1-p2: ok');
}

main();
