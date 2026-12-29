/**
 * Move exact addresses off existing jobs and trim the stored client snapshot.
 * Dry run by default. Prints counts only. Never prints addresses or profile secrets.
 *
 *   FIREBASE_SERVICE_ACCOUNT='...' npx tsx scripts/migrate-existing-jobs.ts
 *   FIREBASE_SERVICE_ACCOUNT='...' npx tsx scripts/migrate-existing-jobs.ts --apply
 *
 * The address is written to jobLocations before the job document is trimmed.
 * If that write fails, the job is left unchanged.
 */
import { getAdminDb, firestoreDatabaseId } from '../lib/firebaseAdmin';
import { approximateJobArea, toJobClientSnapshot } from '../utils/privacy';
import type { User } from '../types';

function needsJobMigration(data: FirebaseFirestore.DocumentData): boolean {
  const user = data.user && typeof data.user === 'object' ? data.user as Record<string, unknown> : {};
  const extraUserKeys = Object.keys(user).some((key) => !['id', 'name', 'avatarUrl', 'rating', 'userType'].includes(key));
  const location = typeof data.location === 'string' ? data.location : '';
  const coarse = approximateJobArea(location);
  const hasExactAddress = Boolean(location && location !== coarse) || Boolean(data.coordinates);
  return extraUserKeys || hasExactAddress;
}

async function main() {
  const apply = process.argv.includes('--apply');
  const db = getAdminDb();
  console.log(`database: ${firestoreDatabaseId()}`);
  console.log(`mode: ${apply ? 'apply' : 'dry-run'}`);

  const jobs = await db.collection('jobRequests').get();
  let candidates = 0;
  let moved = 0;
  let trimmed = 0;
  let skipped = 0;

  for (const snap of jobs.docs) {
    const data = snap.data();
    if (!needsJobMigration(data)) continue;
    candidates += 1;
    if (!apply) continue;

    const user = data.user && typeof data.user === 'object' ? data.user as User : null;
    const clientId = typeof user?.id === 'string' ? user.id : '';
    const workerId = typeof data.workerId === 'string' ? data.workerId : '';
    const location = typeof data.location === 'string' ? data.location : '';
    const coordinates = data.coordinates && typeof data.coordinates === 'object' ? data.coordinates : null;

    try {
      if (location || coordinates) {
        const existing = await db.collection('jobLocations').doc(snap.id).get();
        if (!existing.exists) {
          await db.collection('jobLocations').doc(snap.id).set({
            jobId: snap.id,
            clientId,
            workerId,
            location,
            coordinates,
            updatedAt: new Date().toISOString(),
          });
        }
        moved += 1;
      }
      await snap.ref.update({
        user: toJobClientSnapshot(user),
        location: approximateJobArea(location) || location,
        coordinates: null,
      });
      trimmed += 1;
    } catch {
      skipped += 1;
    }
  }

  console.log(`jobs scanned: ${jobs.size}`);
  console.log(`jobs needing migration: ${candidates}`);
  if (apply) {
    console.log(`addresses preserved: ${moved}`);
    console.log(`jobs trimmed: ${trimmed}`);
    console.log(`jobs left unchanged after a failed write: ${skipped}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'job migration failed');
  process.exit(1);
});
