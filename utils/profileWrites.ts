import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { preservePrivateProfileFields, privateProfileWrite, toPublicProfile } from './privacy';

function publicCollectionFor(kind: 'user' | 'worker') {
  return kind === 'worker' ? 'publicWorkerProfiles' : 'publicProfiles';
}

export async function writePrivateProfile(
  collectionName: 'users' | 'workers',
  uid: string,
  data: Record<string, unknown>,
  options?: { create?: boolean },
) {
  const ref = doc(db, collectionName, uid);
  const existing = options?.create ? null : await getDoc(ref);
  const payload = preservePrivateProfileFields(
    { ...data, id: uid },
    existing?.exists() ? existing.data() as Record<string, unknown> : null,
  );
  if (options?.create || !existing?.exists()) {
    await setDoc(ref, payload);
  } else {
    await setDoc(ref, payload, { merge: true });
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
    await setDoc(doc(db, publicCollectionFor(kind), uid), publicProfile, { merge: true });
  } catch (error) {
    // Current published rules deny the public directory. The private write already succeeded.
    if (options?.required) throw error;
    console.warn('Public profile write skipped until public directory rules are published.', error);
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
