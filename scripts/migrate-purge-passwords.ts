/**
 * Remove plaintext `password` and `credentialsHistory` from profile documents.
 *
 * Dry-run is the default. Nothing is written unless you pass `--apply`.
 * `--revoke-tokens` is only honored together with `--apply`. It calls
 * `revokeRefreshTokens` for each Auth user whose profile had those fields,
 * so existing sessions die. It does not email a reset link. People who no
 * longer know their Firebase Auth password use the in-app recovery screen,
 * which calls `sendPasswordResetEmail`.
 *
 * Targets the named database:
 *   process.env.FIREBASE_DATABASE_ID || 'ai-studio-acef3cf3-6ef6-44a2-af30-033b89100744'
 *
 * Usage:
 *   FIREBASE_SERVICE_ACCOUNT='{"type":"service_account",...}' \
 *     npx tsx scripts/migrate-purge-passwords.ts
 *   FIREBASE_SERVICE_ACCOUNT='{"type":"service_account",...}' \
 *     npx tsx scripts/migrate-purge-passwords.ts --apply
 *   FIREBASE_SERVICE_ACCOUNT='{"type":"service_account",...}' \
 *     npx tsx scripts/migrate-purge-passwords.ts --apply --revoke-tokens
 */
import { FieldValue } from 'firebase-admin/firestore';
import { firestoreDatabaseId, getAdminAuth, getAdminDb } from '../lib/firebaseAdmin';

const PROFILE_COLLECTIONS = ['users', 'workers'] as const;

function hasOwn(data: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(data, key);
}

async function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const apply = args.includes('--apply');
  const revokeTokens = args.includes('--revoke-tokens');
  if (revokeTokens && !apply) {
    console.error('--revoke-tokens only runs with --apply.');
    process.exit(1);
  }

  console.log(`Firestore database id: ${firestoreDatabaseId()}`);
  console.log(apply ? 'Mode: APPLY' : 'Mode: dry-run (pass --apply to write)');

  const db = getAdminDb();
  const auth = getAdminAuth();
  let profiles = 0;
  let jobs = 0;
  let revoked = 0;
  let missingAuth = 0;

  for (const collectionName of PROFILE_COLLECTIONS) {
    const snap = await db.collection(collectionName).get();
    for (const item of snap.docs) {
      const data = item.data() as Record<string, unknown>;
      const fields = ['password', 'credentialsHistory'].filter((key) => hasOwn(data, key));
      if (fields.length === 0) continue;
      profiles += 1;
      console.log(`${apply ? 'delete' : 'would delete'} ${collectionName}/${item.id}: ${fields.join(', ')}`);
      if (!apply) continue;
      await item.ref.update({
        password: FieldValue.delete(),
        credentialsHistory: FieldValue.delete(),
      });
      if (!revokeTokens) continue;
      try {
        await auth.revokeRefreshTokens(item.id);
        revoked += 1;
        console.log(`revoked refresh tokens for ${item.id}`);
      } catch (error) {
        missingAuth += 1;
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`could not revoke tokens for ${item.id}: ${message}`);
      }
    }
  }

  const jobsSnap = await db.collection('jobRequests').get();
  for (const item of jobsSnap.docs) {
    const user = item.data().user;
    if (!user || typeof user !== 'object') continue;
    const record = user as Record<string, unknown>;
    const fields = ['password', 'credentialsHistory'].filter((key) => hasOwn(record, key));
    if (fields.length === 0) continue;
    jobs += 1;
    console.log(`${apply ? 'delete' : 'would delete'} jobRequests/${item.id}: user.${fields.join(', user.')}`);
    if (!apply) continue;
    await item.ref.update({
      'user.password': FieldValue.delete(),
      'user.credentialsHistory': FieldValue.delete(),
    });
  }

  console.log(`Profiles with plaintext credentials: ${profiles}`);
  console.log(`Job snapshots with plaintext credentials: ${jobs}`);
  if (apply && revokeTokens) {
    console.log(`Refresh tokens revoked: ${revoked}`);
    console.log(`Auth users missing or not revocable: ${missingAuth}`);
  }
  if (!apply) console.log('Dry-run only. Re-run with --apply to delete the fields.');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
