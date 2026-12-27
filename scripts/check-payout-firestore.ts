/**
 * Writes a manual payout result through the Firestore emulator ruleset used by
 * Admin SDK semantics: undefined values must be rejected, and a cleaned manual
 * result must persist.
 */
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { firestoreRejectsUndefined, stripUndefined } from '../lib/payments/payout';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main() {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('FIRESTORE_EMULATOR_HOST is required');
  }
  initializeApp({ projectId: 'tufix-payout-check' });
  const db = getFirestore();
  const jobRef = db.collection('jobRequests').doc('job-manual');
  await jobRef.set({ adminPayoutStatus: 'processing', invoiceId: 'inv-1' });

  let rejected = false;
  try {
    await jobRef.update({
      adminPayoutStatus: 'approved',
      adminPayoutResult: { manual: true, error: undefined, recordedBy: 'admin-1' },
    });
  } catch (error) {
    rejected = error instanceof Error && /undefined/i.test(error.message);
  }
  assert(rejected, 'emulator rejects undefined adminPayoutResult.error');

  const safe = stripUndefined({ manual: true, error: undefined, recordedBy: 'admin-1', bankReference: 'BNB-1' });
  firestoreRejectsUndefined(safe, 'adminPayoutResult');
  await jobRef.update({
    adminPayoutStatus: 'approved',
    adminPayoutResult: safe,
  });
  const saved = await jobRef.get();
  assert(saved.data()?.adminPayoutStatus === 'approved', 'cleaned manual payout result can be stored');
  assert(saved.data()?.adminPayoutResult?.error === undefined, 'cleaned result omits the missing error field');
  console.log('check-payout-firestore: ok');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
