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
  liveExpiryStatus,
  validateQrPayload,
  verifyEmvCrc,
} from '../lib/payments/qrPayload';
import { splitPayout, splitPayoutFromInvoice } from '../utils/platformFee';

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

function flattenOnWhite(png: PNG): PNG {
  const out = new PNG({ width: png.width, height: png.height });
  for (let i = 0; i < png.data.length; i += 4) {
    const alpha = png.data[i + 3] / 255;
    out.data[i] = Math.round(png.data[i] * alpha + 255 * (1 - alpha));
    out.data[i + 1] = Math.round(png.data[i + 1] * alpha + 255 * (1 - alpha));
    out.data[i + 2] = Math.round(png.data[i + 2] * alpha + 255 * (1 - alpha));
    out.data[i + 3] = 255;
  }
  return out;
}

async function checkImageDecode() {
  const payload = 'U2FsdGVkX1boliviaSimple|A1B2C3D4';
  const png = await pngFromPayload(payload);
  const decoded = decodePng(png);
  assert(decoded?.payload === payload, 'a generated QR image decodes locally to the original payload');

  const transparent = PNG.sync.read(PNG.sync.write(png));
  for (let i = 0; i < transparent.data.length; i += 4) {
    if (transparent.data[i] > 200) transparent.data[i + 3] = 0;
  }
  const flattened = flattenOnWhite(transparent);
  assert(decodePng(flattened)?.payload === payload, 'a transparent QR flattened onto white stays scannable');

  const blank = new PNG({ width: 120, height: 120 });
  blank.data.fill(255);
  assert(decodePng(blank) === null, 'a blank image is not treated as a scannable QR');
}

function checkPayloadRules() {
  const emv = buildEmvPayloadForTests('TUFIX');
  assert(verifyEmvCrc(emv) === 'valid', 'a well-formed Bolivia EMV payload has a valid CRC16');
  assert(validateQrPayload({ payload: emv }).ok, 'valid Bolivia EMV payload is accepted when no expiry is present');
  assert(validateQrPayload({ payload: emv }).notes.includes('no_expiry_found'), 'missing expiry is reported and does not reject the QR');

  const broken = emv.slice(0, -4) + '0000';
  assert(verifyEmvCrc(broken) === 'invalid', 'a tampered EMV CRC16 is rejected');
  assert(!validateQrPayload({ payload: broken }).ok, 'invalid payment CRC fails validation');

  const missingCrc = emv.slice(0, -8);
  assert(verifyEmvCrc(missingCrc) === 'invalid', 'an EMV payload with a missing CRC is rejected');
  const nonHexCrc = emv.slice(0, -4) + 'ZZZZ';
  assert(verifyEmvCrc(nonHexCrc) === 'invalid', 'an EMV payload with a non-hex CRC is rejected');

  const foreign = buildEmvPayloadForTests('TUFIX', 'AR', '032');
  assert(!validateQrPayload({ payload: foreign }).ok, 'a foreign EMV QR is rejected');

  const utfName = buildEmvPayloadForTests('TUFIX');
  assert(crc16CcittFalse(utfName.slice(0, -4)) === utfName.slice(-4), 'CRC16 uses the same UTF-8 bytes as the EMV payload');
  assert(crc16CcittFalse('123456789') === '29B1', 'CRC-16/CCITT-FALSE matches the ISO/EMV check value');
  assert(crc16CcittFalse('ñ') !== crc16CcittFalse('n'), 'CRC16 changes when UTF-8 bytes change');

  const envelope = 'U2FsdGVkX1+boliviaSimpleEnvelope==|A1B2C3D4E5';
  const envelopeCheck = validateQrPayload({ payload: envelope });
  assert(envelopeCheck.ok && envelopeCheck.format === 'simple_envelope', 'a base64|hex QR Simple envelope is accepted');
  assert(envelopeCheck.notes.includes('expiry_unreadable'), 'encrypted envelopes report that expiry could not be read');

  assert(!validateQrPayload({ payload: 'https://example.com/pay' }).ok, 'URL QR codes are rejected');
  assert(!validateQrPayload({ payload: 'WIFI:T:WPA;S:home;P:secret;;' }).ok, 'Wi-Fi QR codes are rejected');

  const expired = validateQrPayload({
    payload: envelope,
    providedExpiry: '2020-01-01',
    now: new Date('2026-12-27T12:00:00Z'),
  });
  assert(!expired.ok && expired.errors.includes('qr_expired'), 'a provided expiry in the past rejects the QR');

  const encodedWins = validateQrPayload({
    payload: envelope,
    providedExpiry: '2027-12-31',
    now: new Date('2026-12-27T12:00:00Z'),
  });
  assert(encodedWins.ok, 'a future manual expiry is accepted when the payload has no encoded expiry');
  const encodedDate = validateQrPayload({
    payload: JSON.stringify({ fechaVencimiento: '01/01/2020' }),
    providedExpiry: '2027-12-31',
    now: new Date('2026-12-27T12:00:00Z'),
  });
  assert(!encodedDate.ok, 'plain JSON is not treated as a Bolivia bank QR');
  assert(encodedDate.expiry.present && encodedDate.expiry.source === 'payload', 'an encoded expiry cannot be overridden by a later manual date');

  assert(!validateQrPayload({ payload: 'hello world' }).ok, 'plain text QR payloads are rejected');
  assert(!validateQrPayload({ payload: 'TUFIX|BOB|10.00|123|Worker|REF' }).ok, 'the old TUFIX placeholder QR format is rejected');
  assert(validateQrPayload({ payload: 'U2FsdGVkX19ib2xpdmlhYmFua3FyYmxvYg==' }).ok, 'a long encoded bank blob remains accepted');

  const live = liveExpiryStatus({
    payload: envelope,
    providedExpiry: '2020-01-01',
  }, new Date('2026-12-27T12:00:00Z'));
  assert(live.present && live.expired, 'payout expiry is recomputed from the stored payload and date');
}

function checkPayoutMath() {
  const promo = splitPayout(100, true);
  assert(promo.workerAmount === 100 && promo.tufixFee === 0, 'launch promo pays the worker the full amount');
  const standard = splitPayout(100, false);
  assert(standard.workerAmount === 90 && standard.tufixFee === 10, 'standard payout keeps the 10% fee');
  const odd = splitPayout(10.05, false);
  assert(Math.round((odd.workerAmount + odd.tufixFee) * 100) === 1005, 'fee and worker amounts add back to the invoice total');
  const storedPromo = splitPayoutFromInvoice(110, 0);
  assert(storedPromo.workerAmount === 110 && storedPromo.tufixFee === 0, 'a stored 0 fee pays the worker the invoice total');
  const storedFee = splitPayoutFromInvoice(110, 10);
  assert(storedFee.tufixFee === 11 && storedFee.workerAmount === 99, 'a stored non-zero fee uses the 10% invoice-total split');
}

function checkRepoGuards() {
  const apiFiles = walkApi(path.join(root, 'api'));
  assert(apiFiles.length === 12, `expected 12 serverless functions, found ${apiFiles.length}`);

  const app = source('App.tsx');
  assert(app.includes("doc(db, 'systemConfig', 'termsAndServices')"), 'Terms load from the terms document only');
  assert(!app.includes("useFirestoreCollection<{id: string, termsContent: string}>('systemConfig'"), 'Terms no longer load the whole systemConfig collection');
  assert(source('utils/terms/firestoreStore.ts').includes('tx.set(liveRef(), { termsContent: content }, { merge: true })'), 'saving Terms still writes the live terms document');
  assert(source('utils/terms/types.ts').includes("TERMS_LIVE_COLLECTION = 'systemConfig'"), 'live terms stay in systemConfig');
  assert(source('utils/terms/types.ts').includes("TERMS_LIVE_DOC = 'termsAndServices'"), 'live terms stay on termsAndServices');
  assert(source('utils/terms/types.ts').includes("TERMS_VERSIONS_COLLECTION = 'adminTermsVersions'"), 'terms history is stored outside systemConfig');

  const bolivia = source('components/shared/BoliviaPaymentModal.tsx');
  assert(!bolivia.includes('api.qrserver.com'), 'client QR is no longer generated by a third-party QR API');
  assert(!bolivia.includes('TUFIX|BOB|'), 'placeholder TUFIX QR payloads are gone');
  assert(bolivia.includes('loadTufixReceivingQr'), 'client payment loads the admin-uploaded central QR');
  assert(bolivia.includes('qr central rollout'), 'clients see a rollout message before the real central QR exists');

  const workerEdit = source('components/worker/WorkerProfileEdit.tsx');
  assert(workerEdit.includes('onSave(formData)'), 'worker profile save is not blocked solely by QR persistence');
  assert(workerEdit.includes('saveWorkerPaymentQr'), 'worker QR is stored off the public worker profile');

  const payout = source('components/admin/AdminPayoutPanel.tsx');
  assert(payout.includes("action: 'record_manual'") || payout.includes("'record_manual'"), 'payout queue records a manual transfer');
  assert(payout.includes("invoice.status === 'held'"), 'payout queue only lists held invoices');
  assert(payout.includes('splitPayoutFromInvoice'), 'payout queue uses the fee stored on the invoice');
  assert(payout.includes('liveExpiryStatus'), 'payout queue recomputes QR expiry at display time');
  assert(!payout.includes("action: 'approve'"), 'payout queue does not call the automatic approve action');

  const payoutApi = source('lib/payments/payout.ts');
  assert(payoutApi.includes("action !== 'approve' && action !== 'record_manual'"), 'manual payout recording is a separate server action');
  assert(payoutApi.includes('invoiceBelongsToJob'), 'payout approval checks that the invoice belongs to the job');
  assert(payoutApi.includes('splitPayoutFromInvoice'), 'server payout split uses the stored invoice fee');

  const image = source('lib/payments/qrImage.ts');
  assert(image.includes("#ffffff"), 'QR decoding paints a white background for transparent images');
  assert(image.includes('stored_image_rescanned'), 'the stored compressed QR image is decoded again');

  const rules = source('firestore.rules');
  assert(rules.includes('match /workerPaymentQr/{workerId}'), 'private worker QR collection has rules');
  assert(rules.includes('match /tufixPaymentConfig/{docId}'), 'central QR lives outside systemConfig');
  assert(rules.includes('jobPayoutFieldsUnchanged'), 'job parties cannot rewrite payout status fields');
  assert(rules.includes('invoiceIdSetOnce'), 'job invoiceId cannot be retargeted after it is set');
  assert(rules.includes('payload.size() <= 4000'), 'QR payload size is limited');
  assert(rules.includes('invoiceMoneyUnchanged'), 'existing escrow invoice protections remain');
  assert(rules.includes('jobCreateSafe'), 'job creation cannot start with confirmation or payout fields');
  assert(rules.includes('invoiceJobIdSame'), 'invoice jobId is frozen after create');
  assert(rules.includes("data.imageDataUrl.matches('^data:image/"), 'QR rules require an image data URL');
  assert(source('lib/payments/payout.ts').includes('stripUndefined'), 'manual payout writes strip undefined Firestore fields');
  assert(source('components/admin/AdminPayoutPanel.tsx').includes('!j.invoiceId'), 'payout queue requires a job invoiceId');
  assert(source('App.tsx').includes('nextDisputeFundState'), 'Bolivia dispute release uses payment-method keep-held logic');
  assert(source('lib/payments/disputeFunds.ts').includes('isBoliviaQrPayment'), 'keep-held logic keys off the Bolivia QR payment method');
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
