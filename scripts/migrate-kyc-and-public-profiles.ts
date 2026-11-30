/**
 * Move legacy base64 KYC photos into Storage and backfill `publicProfiles`.
 *
 * Dry-run is the default. Nothing is uploaded or written unless you pass `--apply`.
 *
 * For each `users` and `workers` document:
 *   - data-URL `idPhotoUrl` / `selfiePhotoUrl` are uploaded to `kyc/{uid}/id.<ext>`
 *     and `kyc/{uid}/selfie.<ext>`
 *   - the document stores `kycStoragePaths` and `kycSubmittedAt`
 *   - the base64 fields are deleted
 *   - `publicProfiles/{uid}` is replaced with the safe directory projection
 *
 * Nested base64 photos on `jobRequests.user` are deleted after the profile copy
 * is the one stored in Storage. They are not uploaded a second time.
 *
 * Also writes `systemConfig/supportRouting` with `{ adminUids }` from Auth
 * custom claims so clients can address the admin without listing `users`.
 *
 * Targets the named database:
 *   process.env.FIREBASE_DATABASE_ID || 'ai-studio-acef3cf3-6ef6-44a2-af30-033b89100744'
 *
 * Usage:
 *   FIREBASE_SERVICE_ACCOUNT='{"type":"service_account",...}' \
 *     npx tsx scripts/migrate-kyc-and-public-profiles.ts
 *   FIREBASE_SERVICE_ACCOUNT='{"type":"service_account",...}' \
 *     npx tsx scripts/migrate-kyc-and-public-profiles.ts --apply
 */
import { FieldValue } from 'firebase-admin/firestore';
import { firestoreDatabaseId, getAdminAuth, getAdminBucket, getAdminDb } from '../lib/firebaseAdmin';
import { kycObjectPath, parseKycDataUrl, type KycSlot } from '../lib/security/kycImage';
import { profileWritePlan } from '../lib/security/publicProfile';
import type { KycStoragePaths } from '../types';

const PROFILE_COLLECTIONS = ['users', 'workers'] as const;

function isDataUrl(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith('data:image/');
}

async function uploadDataUrl(uid: string, slot: KycSlot, dataUrl: string): Promise<string> {
  const image = parseKycDataUrl(dataUrl);
  const path = kycObjectPath(uid, slot, image.ext);
  await getAdminBucket().file(path).save(Buffer.from(image.bytes), {
    resumable: false,
    metadata: { contentType: image.contentType },
  });
  return path;
}

async function adminUids(): Promise<string[]> {
  const auth = getAdminAuth();
  const uids: string[] = [];
  let pageToken: string | undefined;
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const user of page.users) {
      if (user.customClaims?.admin === true) uids.push(user.uid);
    }
    pageToken = page.pageToken;
  } while (pageToken);
  return uids;
}

async function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const apply = args.includes('--apply');
  console.log(`Firestore database id: ${firestoreDatabaseId()}`);
  console.log(apply ? 'Mode: APPLY' : 'Mode: dry-run (pass --apply to write)');

  const db = getAdminDb();
  let uploaded = 0;
  let stripped = 0;
  let profiles = 0;
  let jobPhotos = 0;
  const failures: string[] = [];

  for (const collectionName of PROFILE_COLLECTIONS) {
    const snap = await db.collection(collectionName).get();
    for (const item of snap.docs) {
      const data = item.data() as Record<string, unknown>;
      profiles += 1;
      const paths: KycStoragePaths = {
        ...(data.kycStoragePaths && typeof data.kycStoragePaths === 'object'
          ? data.kycStoragePaths as KycStoragePaths
          : {}),
      };
      const photoFields: { field: 'idPhotoUrl' | 'selfiePhotoUrl'; slot: KycSlot; key: keyof KycStoragePaths }[] = [
        { field: 'idPhotoUrl', slot: 'id', key: 'id' },
        { field: 'selfiePhotoUrl', slot: 'selfie', key: 'selfie' },
      ];
      let changedPhotos = false;
      let docFailed = false;
      for (const photo of photoFields) {
        const value = data[photo.field];
        if (typeof value !== 'string' || !value) continue;
        if (!isDataUrl(value)) {
          console.warn(`${collectionName}/${item.id} ${photo.field} is not a data URL (${value.slice(0, 32)}…). Left in place.`);
          continue;
        }
        changedPhotos = true;
        stripped += 1;
        try {
          parseKycDataUrl(value);
          if (apply) {
            paths[photo.key] = await uploadDataUrl(item.id, photo.slot, value);
            uploaded += 1;
          }
          console.log(`${apply ? 'upload' : 'would upload'} ${collectionName}/${item.id} ${photo.field} -> kyc/${item.id}/${photo.slot}.* (${value.length} chars)`);
        } catch (error) {
          docFailed = true;
          const message = error instanceof Error ? error.message : String(error);
          failures.push(`${collectionName}/${item.id} ${photo.field}: ${message}`);
          console.error(`FAILED ${collectionName}/${item.id} ${photo.field}: ${message}`);
        }
      }

      const plan = profileWritePlan(collectionName, item.id, data);
      console.log(`${apply ? 'upsert' : 'would upsert'} publicProfiles/${item.id} (${plan.publicDoc.userType})`);
      if (!apply) continue;
      if (changedPhotos && !docFailed) {
        await item.ref.update({
          kycStoragePaths: paths,
          kycSubmittedAt: typeof data.kycSubmittedAt === 'string' ? data.kycSubmittedAt : new Date().toISOString(),
          idPhotoUrl: FieldValue.delete(),
          selfiePhotoUrl: FieldValue.delete(),
        });
      }
      await db.collection('publicProfiles').doc(item.id).set(plan.publicDoc);
    }
  }

  const jobs = await db.collection('jobRequests').get();
  for (const item of jobs.docs) {
    const user = item.data().user;
    if (!user || typeof user !== 'object') continue;
    const record = user as Record<string, unknown>;
    const removable = ['idPhotoUrl', 'selfiePhotoUrl'].filter((key) => typeof record[key] === 'string' && isDataUrl(record[key]));
    if (removable.length === 0) continue;
    jobPhotos += 1;
    console.log(`${apply ? 'delete' : 'would delete'} jobRequests/${item.id}: user.${removable.join(', user.')}`);
    if (!apply) continue;
    await item.ref.update({
      'user.idPhotoUrl': FieldValue.delete(),
      'user.selfiePhotoUrl': FieldValue.delete(),
    });
  }

  const uids = await adminUids();
  console.log(`${apply ? 'write' : 'would write'} systemConfig/supportRouting adminUids=${uids.join(',') || '(none)'}`);
  if (apply && uids.length > 0) {
    await db.collection('systemConfig').doc('supportRouting').set({ adminUids: uids }, { merge: true });
  } else if (apply) {
    console.warn('No Auth user has { admin: true }. supportRouting was not written. Run scripts/set-admin-claim.ts first, then re-apply.');
  }

  console.log(`Profiles scanned: ${profiles}`);
  console.log(`Base64 photos ${apply ? 'uploaded' : 'found'}: ${apply ? uploaded : stripped}`);
  console.log(`Job snapshots with base64 photos: ${jobPhotos}`);
  if (failures.length > 0) {
    console.error(`${failures.length} photo upload(s) failed. Those base64 fields were left in place.`);
    process.exit(1);
  }
  if (!apply) console.log('Dry-run only. Re-run with --apply to upload and write.');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
