import type { VercelRequest, VercelResponse } from '@vercel/node';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';

const initFirebase = () => {
  if (!getApps().length) {
    initializeApp({
      credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}')),
    });
  }
  return { db: getFirestore(), auth: getAuth() };
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const { db, auth } = initFirebase();
    const { uid, password, collectionName } = req.body;

    if (!uid || !password || !collectionName) {
      return res.status(400).json({ error: 'uid, password, and collectionName are required' });
    }

    if (collectionName !== 'users' && collectionName !== 'workers') {
      return res.status(400).json({ error: 'Invalid collectionName' });
    }

    // 1. Update in Firebase Auth
    await auth.updateUser(uid, { password });

    // 2. Fetch current doc to get current history
    const docRef = db.collection(collectionName).doc(uid);
    const docSnap = await docRef.get();
    const currentData = docSnap.data();

    const history = currentData?.credentialsHistory || [];
    const newHistory = [...history, {
      email: currentData?.email || '',
      password: password,
      updatedAt: new Date().toISOString()
    }];

    // 3. Update in Firestore
    await docRef.update({
      password: password,
      credentialsHistory: newHistory
    });

    return res.status(200).json({ success: true, message: 'Password reset successfully' });
  } catch (error: any) {
    console.error('Password Reset Error:', error);
    return res.status(500).json({ error: error.message || 'Failed to reset password' });
  }
}
