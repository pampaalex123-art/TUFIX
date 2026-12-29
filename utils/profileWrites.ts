import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { privateProfileWrite, toPublicProfile } from './privacy';

export async function writePrivateProfile(
  collectionName: 'users' | 'workers',
  uid: string,
  data: Record<string, unknown>,
  options?: { create?: boolean },
) {
  const payload = privateProfileWrite({ ...data, id: uid });
  const ref = doc(db, collectionName, uid);
  if (options?.create) {
    await setDoc(ref, payload);
  } else {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, payload);
    } else {
      await setDoc(ref, payload, { merge: true });
    }
  }
  await writePublicProfile(uid, payload, collectionName === 'workers' ? 'worker' : 'user');
}

export async function writePublicProfile(
  uid: string,
  data: Record<string, unknown>,
  kind: 'user' | 'worker',
  options?: { required?: boolean },
) {
  const publicProfile = toPublicProfile({ ...data, id: uid }, kind);
  try {
    await setDoc(doc(db, 'publicProfiles', uid), publicProfile, { merge: true });
  } catch (error) {
    // Current published rules deny publicProfiles. The private write already succeeded.
    if (options?.required) throw error;
    console.warn('Public profile write skipped until publicProfiles rules are published.', error);
  }
}

export async function patchPrivateProfile(
  collectionName: 'users' | 'workers',
  uid: string,
  patch: Record<string, unknown>,
) {
  const safePatch = privateProfileWrite(patch);
  await updateDoc(doc(db, collectionName, uid), safePatch);
  const snap = await getDoc(doc(db, collectionName, uid));
  if (snap.exists()) {
    await writePublicProfile(uid, { ...snap.data(), id: uid }, collectionName === 'workers' ? 'worker' : 'user');
  }
}
