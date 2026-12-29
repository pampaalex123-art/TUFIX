/**
 * Remove stored password and credentialsHistory fields.
 * Dry run by default. Prints counts only. Never prints secret values.
 *
 *   FIREBASE_SERVICE_ACCOUNT='...' npx tsx scripts/migrate-purge-passwords.ts
 *   FIREBASE_SERVICE_ACCOUNT='...' npx tsx scripts/migrate-purge-passwords.ts --apply
 *
 * Do not run this until the owner approves the cleanup after a dry run.
 * The live app ignores leftover password fields and does not delete them.
 */
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb, firestoreDatabaseId } from '../lib/firebaseAdmin';
import { profileHasStoredSecrets } from '../utils/privacy';

async function main() {
  const apply = process.argv.includes('--apply');
  const db = getAdminDb();
  console.log(`database: ${firestoreDatabaseId()}`);
  console.log(`mode: ${apply ? 'apply' : 'dry-run'}`);

  let profilesWithSecrets = 0;
  let jobsWithSecrets = 0;
  let profilesCleaned = 0;
  let jobsCleaned = 0;

  for (const collectionName of ['users', 'workers'] as const) {
    const snap = await db.collection(collectionName).get();
    for (const doc of snap.docs) {
      if (!profileHasStoredSecrets(doc.data())) continue;
      profilesWithSecrets += 1;
      if (apply) {
        await doc.ref.update({
          password: FieldValue.delete(),
          credentialsHistory: FieldValue.delete(),
        });
        profilesCleaned += 1;
      }
    }
  }

  const jobs = await db.collection('jobRequests').get();
  for (const doc of jobs.docs) {
    const data = doc.data();
    if (!profileHasStoredSecrets(data)) continue;
    jobsWithSecrets += 1;
    if (apply) {
      const user = data.user && typeof data.user === 'object' ? { ...data.user } : {};
      delete (user as { password?: unknown }).password;
      delete (user as { credentialsHistory?: unknown }).credentialsHistory;
      await doc.ref.update({ user });
      jobsCleaned += 1;
    }
  }

  console.log(`profiles with stored secrets: ${profilesWithSecrets}`);
  console.log(`jobs with stored secrets: ${jobsWithSecrets}`);
  if (apply) {
    console.log(`profiles cleaned: ${profilesCleaned}`);
    console.log(`jobs cleaned: ${jobsCleaned}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'purge failed');
  process.exit(1);
});
