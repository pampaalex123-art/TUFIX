/**
 * Optional Firestore rules emulator checks for the Step 3 restrictions.
 * Not part of the production build. Run with the Firestore emulator:
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx tsx scripts/check-payout-dispute-rules.ts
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
import { doc, setDoc, updateDoc } from 'firebase/firestore';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function seed(env: RulesTestEnvironment) {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'jobRequests', 'job-1'), {
      user: { id: 'client-1' },
      workerId: 'worker-1',
      status: 'in_progress',
      client_confirmed: false,
      worker_confirmed: false,
      invoiceId: 'inv-1',
    });
    await setDoc(doc(db, 'invoices', 'inv-1'), {
      jobId: 'job-1',
      userId: 'client-1',
      workerId: 'worker-1',
      subtotal: 100,
      platformFee: 0,
      total: 100,
      currency: 'BOB',
      status: 'held',
      boliviaPaymentStatus: 'pending_verification',
    });
    await setDoc(doc(db, 'jobRequests', 'job-2'), {
      user: { id: 'client-1' },
      workerId: 'worker-1',
      status: 'worker_completed',
      invoiceId: 'inv-2',
    });
    await setDoc(doc(db, 'jobRequests', 'job-legacy'), {
      user: { id: 'client-1' },
      workerId: 'worker-1',
      status: 'accepted',
    });
    await setDoc(doc(db, 'jobRequests', 'job-other'), {
      user: { id: 'client-2' },
      workerId: 'worker-2',
      status: 'accepted',
    });
    await setDoc(doc(db, 'invoices', 'inv-2'), {
      jobId: 'job-2',
      userId: 'client-1',
      workerId: 'worker-1',
      subtotal: 80,
      platformFee: 0,
      total: 80,
      currency: 'BOB',
      status: 'held',
    });
    await setDoc(doc(db, 'disputes', 'disp-1'), {
      jobId: 'job-1',
      raisedById: 'client-1',
      clientId: 'client-1',
      workerId: 'worker-1',
      status: 'open',
      messages: [],
    });
    await setDoc(doc(db, 'messages', 'msg-1'), {
      senderId: 'worker-1',
      receiverId: 'client-1',
      text: 'hola',
      isRead: false,
    });
    await setDoc(doc(db, 'messages', 'call-1'), {
      callerId: 'client-1',
      receiverId: 'worker-1',
      status: 'ringing',
    });
  });
}

async function main() {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    console.log('check-payout-dispute-rules: skipped (FIRESTORE_EMULATOR_HOST is not set)');
    return;
  }

  const [host, portText] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  const env = await initializeTestEnvironment({
    projectId: 'tufix-rules-check',
    firestore: {
      rules: readFileSync(path.join(root, 'firestore.rules'), 'utf8'),
      host: host || '127.0.0.1',
      port: Number(portText || '8080'),
    },
  });

  try {
    await seed(env);
    const workerDb = env.authenticatedContext('worker-1').firestore();
    const clientDb = env.authenticatedContext('client-1').firestore();
    const adminDb = env.authenticatedContext('admin-1', { admin: true }).firestore();
    const strangerDb = env.authenticatedContext('stranger-1').firestore();
    const otherWorkerDb = env.authenticatedContext('worker-2').firestore();

    await assertSucceeds(updateDoc(doc(workerDb, 'jobRequests', 'job-1'), {
      status: 'worker_completed',
      worker_confirmed: true,
      workerCompletedAt: '2026-12-29T00:00:00.000Z',
    }));

    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'jobRequests', 'job-1'), {
        status: 'in_progress',
        worker_confirmed: false,
      });
    });

    await assertFails(updateDoc(doc(clientDb, 'jobRequests', 'job-1'), {
      worker_confirmed: true,
    }));
    await assertFails(updateDoc(doc(workerDb, 'jobRequests', 'job-1'), {
      worker_confirmed: true,
    }));

    await assertSucceeds(updateDoc(doc(clientDb, 'jobRequests', 'job-1'), {
      disputeId: 'disp-1',
    }));
    await assertFails(updateDoc(doc(clientDb, 'jobRequests', 'job-1'), {
      disputeId: 'disp-other',
    }));
    await assertFails(updateDoc(doc(clientDb, 'jobRequests', 'job-1'), {
      disputeId: '',
    }));

    await assertFails(updateDoc(doc(clientDb, 'invoices', 'inv-1'), {
      boliviaPaymentStatus: 'verified',
    }));
    await assertFails(updateDoc(doc(workerDb, 'invoices', 'inv-1'), {
      boliviaPaymentStatus: 'verified',
    }));

    await assertFails(updateDoc(doc(clientDb, 'disputes', 'disp-1'), {
      status: 'resolved',
      resolution: 'client win',
    }));
    await assertSucceeds(updateDoc(doc(clientDb, 'disputes', 'disp-1'), {
      messages: [{ id: 'm1', senderId: 'client-1', text: 'need help', timestamp: '2026-12-29T00:00:00.000Z' }],
    }));
    await assertFails(updateDoc(doc(adminDb, 'disputes', 'disp-1'), {
      status: 'resolved',
      resolution: 'admin decision',
      fundResolution: { action: 'release_full' },
    }));
    await assertSucceeds(updateDoc(doc(adminDb, 'disputes', 'disp-1'), {
      status: 'under_review',
    }));
    await assertFails(setDoc(doc(clientDb, 'disputeSettlements', 'job-1'), {
      jobId: 'job-1',
      writtenBy: 'server',
      action: 'release_full',
      payoutAuthorized: true,
      workerPayoutAmount: 100,
    }));
    await assertFails(setDoc(doc(adminDb, 'disputeSettlements', 'job-1'), {
      jobId: 'job-1',
      writtenBy: 'server',
      action: 'release_full',
      payoutAuthorized: true,
      workerPayoutAmount: 100,
    }));
    await assertFails(updateDoc(doc(workerDb, 'jobRequests', 'job-1'), {
      adminPayoutStatus: 'approved',
    }));
    await assertSucceeds(setDoc(doc(workerDb, 'invoices', 'inv-legacy'), {
      jobId: 'job-legacy',
      userId: 'client-1',
      workerId: 'worker-1',
      subtotal: 50,
      platformFee: 0,
      total: 50,
      currency: 'BOB',
      status: 'pending',
    }));
    await assertFails(setDoc(doc(otherWorkerDb, 'invoices', 'inv-stolen'), {
      jobId: 'job-legacy',
      userId: 'client-1',
      workerId: 'worker-2',
      subtotal: 50,
      platformFee: 0,
      total: 50,
      currency: 'BOB',
      status: 'pending',
    }));
    await assertFails(setDoc(doc(workerDb, 'invoices', 'inv-wrong-client'), {
      jobId: 'job-legacy',
      userId: 'client-2',
      workerId: 'worker-1',
      subtotal: 50,
      platformFee: 0,
      total: 50,
      currency: 'BOB',
      status: 'pending',
    }));
    await assertFails(setDoc(doc(workerDb, 'invoices', 'inv-missing-job'), {
      jobId: 'job-missing',
      userId: 'client-1',
      workerId: 'worker-1',
      subtotal: 50,
      platformFee: 0,
      total: 50,
      currency: 'BOB',
      status: 'pending',
    }));
    await assertFails(setDoc(doc(clientDb, 'invoices', 'inv-client'), {
      jobId: 'job-legacy',
      userId: 'client-1',
      workerId: 'worker-1',
      subtotal: 50,
      platformFee: 0,
      total: 50,
      currency: 'BOB',
      status: 'pending',
    }));

    await assertSucceeds(setDoc(doc(workerDb, 'disputes', 'disp-2'), {
      jobId: 'job-2',
      raisedById: 'worker-1',
      clientId: 'client-1',
      workerId: 'worker-1',
      invoiceId: 'inv-2',
      status: 'open',
      messages: [],
      reason: 'client never confirmed',
    }));
    await assertFails(setDoc(doc(strangerDb, 'disputes', 'disp-stranger'), {
      jobId: 'job-2',
      raisedById: 'stranger-1',
      clientId: 'client-1',
      workerId: 'worker-1',
      status: 'open',
      messages: [],
    }));
    await assertFails(setDoc(doc(workerDb, 'disputes', 'disp-wrong-client'), {
      jobId: 'job-2',
      raisedById: 'worker-1',
      clientId: 'client-2',
      workerId: 'worker-1',
      status: 'open',
      messages: [],
    }));
    await assertFails(setDoc(doc(workerDb, 'disputes', 'disp-wrong-job'), {
      jobId: 'job-other',
      raisedById: 'worker-1',
      clientId: 'client-1',
      workerId: 'worker-1',
      status: 'open',
      messages: [],
    }));
    await assertFails(setDoc(doc(clientDb, 'disputes', 'disp-forged'), {
      jobId: 'job-2',
      raisedById: 'client-1',
      clientId: 'client-1',
      workerId: 'worker-1',
      status: 'resolved',
      resolution: 'forged',
      fundResolution: { action: 'refund_full' },
      messages: [],
    }));
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'disputeSettlements', 'job-1'), {
        jobId: 'job-1',
        disputeId: 'disp-1',
        invoiceId: 'inv-1',
        clientId: 'client-1',
        workerId: 'worker-1',
        action: 'refund_partial',
        writtenBy: 'server',
        schemaVersion: 1,
        payoutAuthorized: true,
        workerPayoutAmount: 40,
        refundAmount: 50,
        tufixFee: 0,
        receivedAmount: 100,
        decidedBy: 'admin-1',
        decidedAt: '2026-12-29T00:00:00.000Z',
      });
    });
    await assertFails(updateDoc(doc(clientDb, 'disputeSettlements', 'job-1'), {
      workerPayoutAmount: 100,
      refundAmount: 0,
    }));
    await assertFails(updateDoc(doc(adminDb, 'disputeSettlements', 'job-1'), {
      workerPayoutAmount: 99,
    }));
    await assertFails(updateDoc(doc(workerDb, 'disputeSettlements', 'job-1'), {
      payoutAuthorized: true,
      action: 'release_full',
    }));

    await assertSucceeds(updateDoc(doc(clientDb, 'messages', 'msg-1'), { isRead: true }));
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'messages', 'msg-1'), { isRead: false, text: 'hola' });
    });
    await assertFails(updateDoc(doc(clientDb, 'messages', 'msg-1'), { text: 'changed' }));
    await assertSucceeds(updateDoc(doc(workerDb, 'messages', 'call-1'), { status: 'rejected' }));

    const rules = readFileSync(path.join(root, 'firestore.rules'), 'utf8');
    assert(rules.includes('match /tufixPaymentConfig/{docId}'), 'central QR rules remain in place');
    assert(rules.includes('match /workerPaymentQr/{workerId}'), 'worker QR rules remain in place');
    console.log('check-payout-dispute-rules: ok');
  } finally {
    await env.cleanup();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
