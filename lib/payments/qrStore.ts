import type { PaymentCrcStatus, QrExpiryFinding } from './qrPayload.js';

export const WORKER_PAYMENT_QR_COLLECTION = 'workerPaymentQr';
export const TUFIX_RECEIVING_QR_COLLECTION = 'tufixPaymentConfig';
export const TUFIX_RECEIVING_QR_DOC = 'receivingQr';

export interface StoredPaymentQr {
  ownerId: string;
  imageDataUrl: string;
  payload: string;
  qrChecksum: 'valid';
  paymentCrc: PaymentCrcStatus;
  expiry: QrExpiryFinding;
  providedExpiry: string | null;
  updatedAt: string;
  updatedBy?: string;
}

async function firestoreClient() {
  const [{ doc, getDoc, setDoc }, { db }] = await Promise.all([
    import('firebase/firestore'),
    import('../../firebase.js'),
  ]);
  return { doc, getDoc, setDoc, db };
}

export async function loadWorkerPaymentQr(workerId: string): Promise<StoredPaymentQr | null> {
  if (!workerId) return null;
  const { doc, getDoc, db } = await firestoreClient();
  const snap = await getDoc(doc(db, WORKER_PAYMENT_QR_COLLECTION, workerId));
  return snap.exists() ? (snap.data() as StoredPaymentQr) : null;
}

export async function saveWorkerPaymentQr(workerId: string, record: StoredPaymentQr): Promise<void> {
  const { doc, setDoc, db } = await firestoreClient();
  await setDoc(doc(db, WORKER_PAYMENT_QR_COLLECTION, workerId), record);
}

export async function loadTufixReceivingQr(): Promise<StoredPaymentQr | null> {
  const { doc, getDoc, db } = await firestoreClient();
  const snap = await getDoc(doc(db, TUFIX_RECEIVING_QR_COLLECTION, TUFIX_RECEIVING_QR_DOC));
  return snap.exists() ? (snap.data() as StoredPaymentQr) : null;
}

export async function saveTufixReceivingQr(record: StoredPaymentQr): Promise<void> {
  const { doc, setDoc, db } = await firestoreClient();
  const { updatedBy: _updatedBy, ...publicRecord } = record;
  await setDoc(doc(db, TUFIX_RECEIVING_QR_COLLECTION, TUFIX_RECEIVING_QR_DOC), publicRecord);
}
