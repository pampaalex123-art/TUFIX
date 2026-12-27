/**
 * Bolivia static-QR payment checks.
 * Decodes QR images locally. No Firebase credentials and no third-party QR APIs.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { PNG } from 'pngjs';
import { decodeQrFromRgba } from '../lib/payments/qrDecode';
import {
  buildEmvPayloadForTests,
  crc16CcittFalse,
  validateQrPayload,
  verifyEmvCrc,
} from '../lib/payments/qrPayload';
import { splitPayout } from '../utils/platformFee';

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

async function pngFromPayload(payload: string): Promise<PNG> {
  const buffer = await QRCode.toBuffer(payload, { type: 'png', errorCorrectionLevel: 'M', margin: 2, width: 280 });
  return PNG.sync.read(buffer);
}

function decodePng(png: PNG) {
  return decodeQrFromRgba(new Uint8ClampedArray(png.data), png.width, png.height);
}

async function checkImageDecode() {
  const payload = 'BOLIVIA-SIMPLE-STATIC-QR-TEST-PAYLOAD';
  const png = await pngFromPayload(payload);
  const decoded = decodePng(png);
  assert(decoded?.payload === payload, 'a generated QR image decodes locally to the original payload');

  const blank = new PNG({ width: 120, height: 120 });
  blank.data.fill(255);
  assert(decodePng(blank) === null, 'a blank image is not treated as a scannable QR');

  const scrambled = PNG.sync.read(PNG.sync.write(png));
  for (let i = 0; i < scrambled.data.length; i += 17) scrambled.data[i] = 0;
  const scrambledDecode = decodePng(scrambled);
  assert(
    scrambledDecode === null || scrambledDecode.payload === payload,
    'error correction either recovers the QR or the decoder rejects the damaged image',
  );
}

function checkPayloadRules() {
  const emv = buildEmvPayloadForTests('TUFIX');
  assert(verifyEmvCrc(emv) === 'valid', 'a well-formed EMV payload has a valid CRC16');
  assert(validateQrPayload({ payload: emv }).ok, 'valid EMV payload is accepted when no expiry is present');
  assert(validateQrPayload({ payload: emv }).notes.includes('no_expiry_found'), 'missing expiry is reported and does not reject the QR');

  const broken = emv.slice(0, -4) + '0000';
  assert(verifyEmvCrc(broken) === 'invalid', 'a tampered EMV CRC16 is rejected');
  assert(!validateQrPayload({ payload: broken }).ok, 'invalid payment CRC fails validation');

  const encryptedLike = 'U2FsdGVkX1+bolivia-simple-encrypted-bytes';
  const encrypted = validateQrPayload({ payload: encryptedLike });
  assert(encrypted.ok, 'an opaque Bolivia-style payload is accepted when the QR itself decoded');
  assert(encrypted.paymentCrc === 'not_present', 'opaque payloads are not forced through EMV CRC');
  assert(!encrypted.expiry.present, 'opaque payloads do not invent an expiry field');

  const expired = validateQrPayload({
    payload: encryptedLike,
    providedExpiry: '2020-01-01',
    now: new Date('2026-12-27T12:00:00Z'),
  });
  assert(!expired.ok && expired.errors.includes('qr_expired'), 'a provided expiry in the past rejects the QR');

  const future = validateQrPayload({
    payload: encryptedLike,
    providedExpiry: '2027-12-31',
    now: new Date('2026-12-27T12:00:00Z'),
  });
  assert(future.ok && future.expiry.present && !future.expiry.expired, 'a provided future expiry is accepted');

  const jsonExpiry = validateQrPayload({
    payload: JSON.stringify({ fechaExpiracion: '2020-01-01' }),
    now: new Date('2026-12-27T12:00:00Z'),
  });
  assert(!jsonExpiry.ok && jsonExpiry.expiry.present, 'a JSON expiry field is honored when present');

  const jsonNoExpiry = validateQrPayload({ payload: JSON.stringify({ amount: 10 }) });
  assert(jsonNoExpiry.ok && !jsonNoExpiry.expiry.present, 'JSON without an expiry field is not rejected for expiry');

  assert(crc16CcittFalse('123456789') === '29B1', 'CRC-16/CCITT-FALSE matches the ISO/EMV check value');
}

function checkPayoutMath() {
  const promo = splitPayout(100, true);
  assert(promo.workerAmount === 100 && promo.tufixFee === 0, 'launch promo pays the worker the full amount');
  const standard = splitPayout(100, false);
  assert(standard.workerAmount === 90 && standard.tufixFee === 10, 'standard payout keeps the 10% fee');
}

function checkRepoGuards() {
  const apiFiles = walkApi(path.join(root, 'api'));
  assert(apiFiles.length === 12, `expected 12 serverless functions, found ${apiFiles.length}`);

  const bolivia = source('components/shared/BoliviaPaymentModal.tsx');
  assert(!bolivia.includes('api.qrserver.com'), 'client QR is no longer generated by a third-party QR API');
  assert(!bolivia.includes('TUFIX|BOB|'), 'placeholder TUFIX QR payloads are gone');
  assert(bolivia.includes('loadTufixReceivingQr'), 'client payment loads the admin-uploaded central QR');
  assert(bolivia.includes('downloadDataUrl'), 'client can download the central QR image');
  assert(bolivia.includes('PAYMENT_WINDOW_SECONDS'), 'client payment view keeps a 5-minute timer');
  assert(!bolivia.includes('workerAccount'), 'client payment view does not show worker account details');
  assert(bolivia.includes('pending_verification') || bolivia.includes('qr pending title'), 'Bolivia UX still shows pending verification');

  const workerEdit = source('components/worker/WorkerProfileEdit.tsx');
  assert(workerEdit.includes('PaymentQrUpload'), 'worker profile can upload a receiving QR image');
  assert(workerEdit.includes('saveWorkerPaymentQr'), 'worker QR is stored off the public worker profile');

  const admin = source('components/admin/AdminDashboard.tsx');
  assert(admin.includes('AdminCentralQrSettings'), 'admin can upload the central TUFIX QR');
  assert(admin.includes('AdminPayoutPanel'), 'admin payout queue is mounted');

  const payout = source('components/admin/AdminPayoutPanel.tsx');
  assert(payout.includes('splitPayout'), 'payout queue calculates the worker net automatically');
  assert(payout.includes('loadWorkerPaymentQr'), 'payout queue loads the private worker QR for the manual transfer');
  assert(!payout.includes('transferToWorker'), 'payout queue UI does not start a money transfer');

  const rules = source('firestore.rules');
  assert(rules.includes('match /workerPaymentQr/{workerId}'), 'private worker QR collection has rules');
  assert(rules.includes('isOwner(workerId) || isAdmin()'), 'only the worker or an admin can read a worker QR');
  assert(rules.includes('allow write: if isAdmin();'), 'central config writes stay admin-only');
  assert(rules.includes('invoiceMoneyUnchanged'), 'existing escrow invoice protections remain');

  const modal = source('lib/payments/qrImage.ts') + source('lib/payments/qrDecode.ts');
  assert(!modal.includes('qrserver') && !modal.includes('googleapis'), 'QR decoding stays local');
}

async function main() {
  await checkImageDecode();
  checkPayloadRules();
  checkPayoutMath();
  checkRepoGuards();
  console.log('check-bolivia-qr: ok');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
