import { initializeApp } from 'firebase/app';
import { getAuth, initializeAuth, indexedDBLocalPersistence } from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import { getMessaging, Messaging } from 'firebase/messaging';
import { Capacitor } from '@capacitor/core';
import firebaseConfigJson from './firebase-applet-config.json';

// Use the config directly from the JSON file
const firebaseConfig = {
  apiKey: firebaseConfigJson.apiKey,
  authDomain: firebaseConfigJson.authDomain,
  projectId: firebaseConfigJson.projectId,
  storageBucket: firebaseConfigJson.storageBucket,
  messagingSenderId: firebaseConfigJson.messagingSenderId,
  appId: firebaseConfigJson.appId,
};

const app = initializeApp(firebaseConfig);

// Capacitor's Android WebView must not load the popup/redirect resolver.
// getAuth() installs that resolver and proactively opens the auth iframe on mobile.
function createAuth() {
  if (Capacitor.isNativePlatform()) {
    return initializeAuth(app, {
      persistence: indexedDBLocalPersistence,
    });
  }
  return getAuth(app);
}

export const auth = createAuth();

// Initialize Firestore with the named database and fallback to (default) if needed
let dbInstance;
const namedDatabaseId = firebaseConfigJson.firestoreDatabaseId;

try {
  if (namedDatabaseId && namedDatabaseId !== '(default)') {
    console.log('Attempting to initialize Firestore with named database ID:', namedDatabaseId);
    dbInstance = getFirestore(app, namedDatabaseId);
  } else {
    console.log('No named database ID provided, using (default).');
    dbInstance = getFirestore(app);
  }
} catch (e) {
  console.warn('Failed to initialize Firestore with named database, falling back to (default):', e);
  dbInstance = getFirestore(app);
}
export const db = dbInstance;
import { getStorage } from 'firebase/storage';
export const storage = getStorage(app);

function canUseWebMessaging(): boolean {
  return typeof window !== 'undefined'
    && typeof navigator.serviceWorker?.addEventListener === 'function'
    && 'PushManager' in window
    && 'Notification' in window;
}

function createMessaging(): Messaging | null {
  if (!canUseWebMessaging()) return null;
  try {
    return getMessaging(app);
  } catch (error) {
    console.warn('Firebase messaging is unavailable in this WebView:', error);
    return null;
  }
}

export const messaging = createMessaging();

// Validate connection to Firestore
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if(error instanceof Error && error.message.includes('the client is offline')) {
      console.error("Please check your Firebase configuration. The client is offline.");
    }
  }
}
testConnection();
