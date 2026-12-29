/**
 * Firestore emulator checks for the privacy rules, run against both the
 * prelock ruleset and the final lock.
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
      rating: 4,
      reviews: [],
      password: 'legacy-secret',
      idNumber: '123',
    });
    await setDoc(doc(db, 'users', 'dual-1'), {
      name: 'Admin Client',
      email: 'admin@example.com',
      userType: 'admin',
      rating: 0,
      reviews: [],
    });
    await setDoc(doc(db, 'workers', 'worker-1'), {
      name: 'Luis',
      email: 'luis@example.com',
      userType: 'worker',
      verificationStatus: 'pending',
      rating: 0,
      reviews: [],
      password: 'legacy-secret',
      paymentMethods: { cardNumber: '4111111111111111', cardExpiry: '12/30' },
    });
    await setDoc(doc(db, 'workers', 'sparse-1'), {
      name: 'Sparse',
      userType: 'worker',
    });
    await setDoc(doc(db, 'workers', 'dual-1'), {
      name: 'Admin Worker',
      email: 'admin@example.com',
      userType: 'worker',
      verificationStatus: 'approved',
      rating: 5,
      reviews: [],
      certificates: [],
    });
    await setDoc(doc(db, 'publicProfiles', 'client-1'), {
      id: 'client-1',
      name: 'Ana',
      userType: 'user',
      rating: 4,
      reviews: [],
    });
    await setDoc(doc(db, 'publicWorkerProfiles', 'worker-1'), {
      id: 'worker-1',
      name: 'Luis',
      userType: 'worker',
      verificationStatus: 'pending',
      rating: 3,
      reviews: [],
      certificates: [],
    });
    await setDoc(doc(db, 'jobRequests', 'job-1'), {
      user: { id: 'client-1', name: 'Ana', avatarUrl: '', rating: 0, userType: 'user' },
      workerId: 'worker-1',
      status: 'accepted',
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
    await setDoc(doc(db, 'invoices', 'inv-other'), {
      jobId: 'job-other',
      userId: 'client-1',
      workerId: 'worker-1',
      status: 'held',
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

async function runRuleset(rulesFile: string, locked: boolean) {
  const [host, portText] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  const env = await initializeTestEnvironment({
    projectId: `tufix-privacy-${locked ? 'lock' : 'prelock'}`,
    firestore: {
      rules: readFileSync(path.join(root, rulesFile), 'utf8'),
      host: host || '127.0.0.1',
      port: Number(portText || '8080'),
    },
  });

  try {
    await seed(env);
    const clientDb = env.authenticatedContext('client-1').firestore();
    const workerDb = env.authenticatedContext('worker-1').firestore();
    const dualDb = env.authenticatedContext('dual-1').firestore();
    const otherDb = env.authenticatedContext('other-1').firestore();
    const sparseDb = env.authenticatedContext('sparse-1').firestore();
    const adminDb = env.authenticatedContext('admin-1', { admin: true }).firestore();

    await assertSucceeds(getDoc(doc(clientDb, 'users', 'client-1')));
    if (locked) {
      await assertFails(getDoc(doc(workerDb, 'users', 'client-1')));
      await assertFails(getDoc(doc(otherDb, 'workers', 'worker-1')));
    } else {
      await assertSucceeds(getDoc(doc(workerDb, 'users', 'client-1')));
      await assertSucceeds(getDoc(doc(otherDb, 'workers', 'worker-1')));
    }
    await assertSucceeds(getDoc(doc(adminDb, 'users', 'client-1')));
    await assertSucceeds(getDoc(doc(otherDb, 'publicProfiles', 'client-1')));
    await assertSucceeds(getDoc(doc(otherDb, 'publicWorkerProfiles', 'worker-1')));

    await assertFails(setDoc(doc(workerDb, 'publicWorkerProfiles', 'worker-1'), {
      id: 'worker-1',
      name: 'Luis',
      userType: 'worker',
      verificationStatus: 'approved',
      rating: 3,
      reviews: [],
      certificates: [],
    }));
    await assertFails(setDoc(doc(workerDb, 'publicWorkerProfiles', 'worker-1'), {
      id: 'worker-1',
      name: 'Luis',
      userType: 'worker',
      verificationStatus: 'pending',
      rating: 5,
      reviews: [],
      certificates: [],
    }));
    await assertSucceeds(setDoc(doc(workerDb, 'publicWorkerProfiles', 'worker-1'), {
      id: 'worker-1',
      name: 'Luis Nuevo',
      userType: 'worker',
      verificationStatus: 'pending',
      rating: 0,
      reviews: [],
    }));
    await assertSucceeds(setDoc(doc(sparseDb, 'publicWorkerProfiles', 'sparse-1'), {
      id: 'sparse-1',
      name: 'Sparse',
      userType: 'worker',
    }));
    await assertSucceeds(setDoc(doc(adminDb, 'publicWorkerProfiles', 'worker-1'), {
      id: 'worker-1',
      name: 'Luis',
      userType: 'worker',
      verificationStatus: 'pending',
      rating: 0,
      reviews: [],
    }));
    await assertFails(updateDoc(doc(workerDb, 'workers', 'worker-1'), {
      paymentMethods: { cardNumber: '4000000000000002', cardExpiry: '12/30' },
    }));
    await assertSucceeds(updateDoc(doc(workerDb, 'workers', 'worker-1'), {
      name: 'Luis',
      paymentMethods: { cardNumber: '4111111111111111', cardExpiry: '12/30' },
    }));
    await assertFails(setDoc(doc(workerDb, 'invoices', 'inv-forged'), {
      jobId: 'job-1',
      userId: 'client-1',
      workerId: 'worker-1',
      status: 'pending',
      boliviaPaymentStatus: 'verified',
      subtotal: 10,
      platformFee: 0,
      total: 10,
      currency: 'BOB',
    }));
    await assertFails(setDoc(doc(otherDb, 'publicWorkerProfiles', 'other-1'), {
      id: 'other-1',
      name: 'Fake',
      userType: 'worker',
      verificationStatus: 'approved',
      rating: 5,
      reviews: [],
      certificates: [],
    }));

    await assertSucceeds(setDoc(doc(dualDb, 'publicProfiles', 'dual-1'), {
      id: 'dual-1',
      name: 'Admin Client',
      userType: 'user',
      rating: 0,
      reviews: [],
    }));
    await assertSucceeds(setDoc(doc(dualDb, 'publicWorkerProfiles', 'dual-1'), {
      id: 'dual-1',
      name: 'Admin Worker',
      userType: 'worker',
      verificationStatus: 'approved',
      rating: 5,
      reviews: [],
      certificates: [],
    }));

    await assertSucceeds(updateDoc(doc(clientDb, 'users', 'client-1'), { name: 'Ana Maria' }));
    await assertFails(updateDoc(doc(clientDb, 'users', 'client-1'), { password: 'new-secret' }));
    await assertSucceeds(updateDoc(doc(clientDb, 'users', 'client-1'), { name: 'Ana Maria' }));

    await assertFails(setDoc(doc(otherDb, 'jobLocations', 'job-1'), {
      jobId: 'job-1',
      clientId: 'other-1',
      workerId: 'worker-1',
      location: 'Otra calle',
    }));
    await assertFails(setDoc(doc(clientDb, 'jobLocations', 'job-missing'), {
      jobId: 'job-missing',
      clientId: 'client-1',
      workerId: 'worker-1',
      location: 'Calle 9',
    }));

    await assertSucceeds(getDoc(doc(clientDb, 'jobLocations', 'job-1')));
    await assertFails(getDoc(doc(workerDb, 'jobLocations', 'job-1')));

    await assertFails(updateDoc(doc(workerDb, 'jobRequests', 'job-1'), { invoiceId: 'inv-other' }));
    await assertSucceeds(updateDoc(doc(workerDb, 'jobRequests', 'job-1'), { invoiceId: 'inv-1' }));
    await assertFails(getDoc(doc(workerDb, 'jobLocations', 'job-1')));

    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'invoices', 'inv-1'), { status: 'held' });
    });
    await assertSucceeds(getDoc(doc(workerDb, 'jobLocations', 'job-1')));

    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'invoices', 'inv-1'), {
        status: 'pending',
        boliviaPaymentStatus: 'verified',
      });
    });
    await assertFails(getDoc(doc(workerDb, 'jobLocations', 'job-1')));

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
  } finally {
    await env.cleanup();
  }
}

async function main() {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    console.log('check-privacy-rules: skipped (FIRESTORE_EMULATOR_HOST is not set)');
    return;
  }

  await runRuleset('firestore.rules.prelock', false);
  await runRuleset('firestore.rules', true);

  const rules = readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  assert(rules.includes('match /tufixPaymentConfig/{docId}'), 'central QR rules remain');
  assert(rules.includes('disputePartyAppendsMessagesOnly'), 'dispute protections remain');
  console.log('check-privacy-rules: ok');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
