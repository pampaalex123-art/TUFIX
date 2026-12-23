import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAdminAuth, getAdminBucket, getAdminDb } from '../../lib/firebaseAdmin';
import { applyCors, bearerToken } from '../../lib/http';
import { hasAdminClaim } from '../../lib/security/adminClaim';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res, ['POST', 'OPTIONS']);
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const idToken = bearerToken(req);
  if (!idToken) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const db = getAdminDb();
    const auth = getAdminAuth();

    const decodedToken = await auth.verifyIdToken(idToken);
    if (!hasAdminClaim(decodedToken)) {
      return res.status(403).json({ error: 'Forbidden: Only admins can delete users' });
    }

    const { uid, collectionName } = req.body;

    if (!uid || !collectionName) {
      return res.status(400).json({ error: 'uid and collectionName are required' });
    }

    const validCollections = ['users', 'workers'];
    if (!validCollections.includes(collectionName)) {
      return res.status(400).json({ error: 'Invalid collection name' });
    }

    console.log(`Admin ${decodedToken.email} deleting ${collectionName} user: ${uid}`);

    // 1. Delete from Firebase Auth
    try {
      await auth.deleteUser(uid);
    } catch (authError: any) {
      const errStr = String(authError.message || authError || '');
      const isNotFound = authError.code === 'auth/user-not-found' || 
                         errStr.includes('user-not-found') || 
                         errStr.includes('NOT_FOUND') ||
                         authError.status === 404 ||
                         authError.code === 5;
      if (!isNotFound) {
        throw authError;
      }
      console.log(`User ${uid} not in Firebase Auth or not found, skipping auth deletion`);
    }

  // 2. Delete the private profile, the public directory card, and KYC objects.
  try {
    await db.collection(collectionName).doc(uid).delete();
  } catch (fsError: any) {
    console.warn(`Firestore doc ${uid} not found, may already be deleted`);
  }
  try {
    await db.collection('publicProfiles').doc(uid).delete();
  } catch (fsError: any) {
    console.warn(`publicProfiles/${uid} was not deleted: ${fsError?.message || fsError}`);
  }
  try {
    await getAdminBucket().deleteFiles({ prefix: `kyc/${uid}/` });
  } catch (storageError: any) {
    console.warn(`KYC objects for ${uid} were not deleted: ${storageError?.message || storageError}`);
  }

    // 3. Clean up related data
    const batch = db.batch();

    // Delete related job requests
    const jobsQuery = await db.collection('jobRequests')
      .where(collectionName === 'workers' ? 'workerId' : 'user.id', '==', uid)
      .get();
    jobsQuery.docs.forEach((doc: any) => batch.delete(doc.ref));

    // Delete related notifications
    const notifsQuery = await db.collection('notifications')
      .where('userId', '==', uid)
      .get();
    notifsQuery.docs.forEach((doc: any) => batch.delete(doc.ref));

    await batch.commit();
    console.log(`Cleaned up related data for user: ${uid}`);

    return res.status(200).json({ 
      success: true, 
      message: `${collectionName === 'workers' ? 'Worker' : 'User'} deleted successfully` 
    });

  } catch (error: any) {
    console.error('Delete User Error:', error);
    return res.status(500).json({ error: error.message || 'Failed to delete user' });
  }
}