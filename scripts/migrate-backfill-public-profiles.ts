/**
 * Backfill publicProfiles from users and workers.
 * Dry run by default. Prints counts only. Never prints profile secrets.
 *
 *   FIREBASE_SERVICE_ACCOUNT='...' npx tsx scripts/migrate-backfill-public-profiles.ts
 *   FIREBASE_SERVICE_ACCOUNT='...' npx tsx scripts/migrate-backfill-public-profiles.ts --apply
 *
 * Do not run this from the coding agent. The owner can also use the admin
 * Settings button after publicProfiles writes are allowed.
 */
import { getAdminDb, firestoreDatabaseId } from '../lib/firebaseAdmin';
import { toPublicProfile } from '../utils/privacy';

async function main() {
  const apply = process.argv.includes('--apply');
  const db = getAdminDb();
  console.log(`database: ${firestoreDatabaseId()}`);
  console.log(`mode: ${apply ? 'apply' : 'dry-run'}`);

  const users = await db.collection('users').get();
  const workers = await db.collection('workers').get();
  let wouldWrite = 0;
  let written = 0;

  for (const snap of users.docs) {
    wouldWrite += 1;
    if (apply) {
      await db.collection('publicProfiles').doc(snap.id).set(
        toPublicProfile({ ...snap.data(), id: snap.id }, 'user'),
        { merge: true },
      );
      written += 1;
    }
  }
  for (const snap of workers.docs) {
    wouldWrite += 1;
    if (apply) {
      await db.collection('publicWorkerProfiles').doc(snap.id).set(
        toPublicProfile({ ...snap.data(), id: snap.id }, 'worker'),
        { merge: true },
      );
      written += 1;
    }
  }

  console.log(`users scanned: ${users.size}`);
  console.log(`workers scanned: ${workers.size}`);
  console.log(`public profiles ${apply ? 'written' : 'that would be written'}: ${apply ? written : wouldWrite}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'backfill failed');
  process.exit(1);
});
