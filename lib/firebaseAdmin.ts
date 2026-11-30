import { cert, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import { getStorage } from 'firebase-admin/storage';

/** Named database the web client uses in `firebase.ts` / `firebase-applet-config.json`. */
export const DEFAULT_FIRESTORE_DATABASE_ID =
  'ai-studio-acef3cf3-6ef6-44a2-af30-033b89100744';

/** Bucket from `firebase-applet-config.json`. Override with FIREBASE_STORAGE_BUCKET. */
export const DEFAULT_STORAGE_BUCKET = 'gen-lang-client-0611756149.firebasestorage.app';

export function firestoreDatabaseId(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.FIREBASE_DATABASE_ID?.trim();
  return configured || DEFAULT_FIRESTORE_DATABASE_ID;
}

export function getAdminApp(): App {
  const existing = getApps()[0];
  if (existing) return existing;

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT is required');
  }
  return initializeApp({
    credential: cert(JSON.parse(raw) as ServiceAccount),
  });
}

export function getAdminDb(): Firestore {
  return getFirestore(getAdminApp(), firestoreDatabaseId());
}

export function getAdminAuth(): Auth {
  return getAuth(getAdminApp());
}

export function getAdminMessaging(): Messaging {
  return getMessaging(getAdminApp());
}

export function storageBucketName(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.FIREBASE_STORAGE_BUCKET?.trim();
  return configured || DEFAULT_STORAGE_BUCKET;
}

export function getAdminBucket() {
  return getStorage(getAdminApp()).bucket(storageBucketName());
}
