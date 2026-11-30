/**
 * Grant or remove the Firebase Auth custom claim `{ admin: true }`.
 *
 * Firestore rules and the admin API trust this claim only. Run it for
 * Alejandro's Auth UID and have him sign out and back in BEFORE deploying
 * firestore.rules. Until the refreshed ID token carries `admin: true`, the
 * admin dashboard and admin API routes will be denied.
 *
 * Usage:
 *   FIREBASE_SERVICE_ACCOUNT='{"type":"service_account",...}' \
 *     npx tsx scripts/set-admin-claim.ts <firebaseAuthUid>
 *
 *   FIREBASE_SERVICE_ACCOUNT='{"type":"service_account",...}' \
 *     npx tsx scripts/set-admin-claim.ts <firebaseAuthUid> --revoke
 *
 * FIREBASE_DATABASE_ID is optional. Auth claims are not stored in Firestore.
 * When the API does use Firestore it reads the same id as the web client:
 *   process.env.FIREBASE_DATABASE_ID || 'ai-studio-acef3cf3-6ef6-44a2-af30-033b89100744'
 */
import { getAdminAuth, firestoreDatabaseId } from '../lib/firebaseAdmin';
import { nextAdminClaims } from '../lib/security/adminClaim';

async function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const revoke = args.includes('--revoke');
  const uid = args.find((arg) => !arg.startsWith('--'));

  if (!uid) {
    console.error('Usage: npx tsx scripts/set-admin-claim.ts <firebaseAuthUid> [--revoke]');
    console.error('Requires FIREBASE_SERVICE_ACCOUNT to be the service account JSON string.');
    process.exit(1);
  }

  console.log(`Firestore database id (API): ${firestoreDatabaseId()}`);
  const auth = getAdminAuth();
  const user = await auth.getUser(uid);
  const claims = nextAdminClaims(user.customClaims as Record<string, unknown> | undefined, revoke);
  await auth.setCustomUserClaims(uid, claims);
  console.log(`${revoke ? 'Removed' : 'Granted'} { admin: true } for ${user.uid} (${user.email || 'no email'}).`);
  console.log('The user must sign out and sign in again so the ID token picks up the claim.');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
