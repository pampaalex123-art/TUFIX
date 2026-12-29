/**
 * Firestore emulator checks for the privacy rules.
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx tsx scripts/check-privacy-rules.ts
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function seed(env: RulesTestEnvironment) {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'users', 'client-1'), {
      name: 'Ana',
      email: 'ana@example.com',
      userType: 'user',
      password: 'legacy-secret',
      idNumber: '123',
    });
    await setDoc(doc(db, 'workers', 'worker-1'), {
      name: 'Luis',
      email: 'luis@example.com',
      userType: 'worker',
      verificationStatus: 'approved',
      password: 'legacy-secret',
    });
    await setDoc(doc(db, 'publicProfiles', 'worker-1'), {
      id: 'worker-1',
      name: 'Luis',
      userType: 'worker',
      service: 'Handyman',
    });
    await setDoc(doc(db, 'jobRequests', 'job-1'), {
      user: { id: 'client-1', name: 'Ana', avatarUrl: '', rating: 0, userType: 'user' },
      workerId: 'worker-1',
      status: 'accepted',
      invoiceId: 'inv-1',
    });
    await setDoc(doc(db, 'invoices', 'inv-1'), {
      jobId: 'job-1',
      userId: 'client-1',
      workerId: 'worker-1',
      status: 'pending',
      subtotal: 100,
      platformFee: 0,
      total: 100,
      currency: 'BOB',
    });
    await setDoc(doc(db, 'jobLocations', 'job-1'), {
      jobId: 'job-1',
      clientId: 'client-1',
      workerId: 'worker-1',
      location: 'Calle 123',
    });
  });
}

async function main() {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    console.log('check-privacy-rules: skipped (FIRESTORE_EMULATOR_HOST is not set)');
    return;
  }

  const [host, portText] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  const env = await initializeTestEnvironment({
    projectId: 'tufix-privacy-rules',
    firestore: {
      rules: readFileSync(path.join(root, 'firestore.rules'), 'utf8'),
      host: host || '127.0.0.1',
      port: Number(portText || '8080'),
    },
  });

  try {
    await seed(env);
    const clientDb = env.authenticatedContext('client-1').firestore();
    const workerDb = env.authenticatedContext('worker-1').firestore();
    const otherDb = env.authenticatedContext('other-1').firestore();
    const adminDb = env.authenticatedContext('admin-1', { admin: true }).firestore();

    await assertSucceeds(getDoc(doc(clientDb, 'users', 'client-1')));
    await assertFails(getDoc(doc(workerDb, 'users', 'client-1')));
    await assertSucceeds(getDoc(doc(adminDb, 'users', 'client-1')));
    await assertSucceeds(getDoc(doc(otherDb, 'publicProfiles', 'worker-1')));
    await assertFails(getDoc(doc(otherDb, 'workers', 'worker-1')));

    await assertSucceeds(updateDoc(doc(clientDb, 'users', 'client-1'), { name: 'Ana Maria' }));
    await assertFails(updateDoc(doc(clientDb, 'users', 'client-1'), { password: 'new-secret' }));
    const newClientDb = env.authenticatedContext('client-2').firestore();
    await assertSucceeds(setDoc(doc(newClientDb, 'users', 'client-2'), {
      name: 'Nuevo',
      userType: 'user',
    }));
    const badClientDb = env.authenticatedContext('client-3').firestore();
    await assertFails(setDoc(doc(badClientDb, 'users', 'client-3'), {
      name: 'Bad',
      userType: 'user',
      password: 'nope',
    }));

    await assertSucceeds(getDoc(doc(clientDb, 'jobLocations', 'job-1')));
    await assertFails(getDoc(doc(workerDb, 'jobLocations', 'job-1')));

    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'invoices', 'inv-1'), { status: 'held' });
    });
    await assertSucceeds(getDoc(doc(workerDb, 'jobLocations', 'job-1')));

    await assertSucceeds(setDoc(doc(adminDb, 'adminAuditLogs', 'log-1'), {
      adminId: 'admin-1',
      action: 'view_as_user',
      targetUserId: 'client-1',
      targetRole: 'user',
      createdAt: '2026-12-29T00:00:00.000Z',
    }));
    await assertFails(setDoc(doc(clientDb, 'adminAuditLogs', 'log-2'), {
      adminId: 'client-1',
      action: 'view_as_user',
      targetUserId: 'worker-1',
      targetRole: 'worker',
      createdAt: '2026-12-29T00:00:00.000Z',
    }));

    const rules = readFileSync(path.join(root, 'firestore.rules'), 'utf8');
    assert(rules.includes('match /tufixPaymentConfig/{docId}'), 'central QR rules remain');
    assert(rules.includes('disputePartyAppendsMessagesOnly'), 'dispute protections remain');
    console.log('check-privacy-rules: ok');
  } finally {
    await env.cleanup();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
