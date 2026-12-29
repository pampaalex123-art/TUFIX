/**
 * Firestore emulator checks for admin-only, append-only terms history.
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx tsx scripts/check-terms-rules.ts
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
import { deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const versionDoc = {
  content: 'Archived terms',
  savedAt: '2026-12-29T00:00:00.000Z',
  savedByUid: 'admin-1',
  savedByEmail: 'admin@example.test',
  kind: 'baseline',
  revision: 1,
};

async function seed(env: RulesTestEnvironment) {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'systemConfig', 'termsAndServices'), { termsContent: 'LIVE TERMS' });
    await setDoc(doc(db, 'adminTermsVersions', 'v1'), versionDoc);
    await setDoc(doc(db, 'adminTermsMeta', 'live'), {
      revision: 1,
      currentVersionId: 'v1',
      updatedAt: '2026-12-29T00:00:00.000Z',
    });
  });
}

async function main() {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    console.log('check-terms-rules: skipped (FIRESTORE_EMULATOR_HOST is not set)');
    return;
  }

  const [host, portText] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  const env = await initializeTestEnvironment({
    projectId: 'tufix-terms-rules',
    firestore: {
      rules: readFileSync(path.join(root, 'firestore.rules'), 'utf8'),
      host: host || '127.0.0.1',
      port: Number(portText || '8080'),
    },
  });

  try {
    await env.clearFirestore();
    await seed(env);
    const anonDb = env.unauthenticatedContext().firestore();
    const userDb = env.authenticatedContext('user-1').firestore();
    const adminDb = env.authenticatedContext('admin-1', { admin: true, email: 'admin@example.test' }).firestore();

    await assertSucceeds(getDoc(doc(anonDb, 'systemConfig', 'termsAndServices')));
    await assertFails(getDoc(doc(anonDb, 'adminTermsVersions', 'v1')));
    await assertFails(getDoc(doc(userDb, 'adminTermsVersions', 'v1')));
    await assertFails(getDoc(doc(userDb, 'adminTermsMeta', 'live')));
    await assertSucceeds(getDoc(doc(adminDb, 'adminTermsVersions', 'v1')));
    await assertSucceeds(getDoc(doc(adminDb, 'adminTermsMeta', 'live')));

    await assertFails(setDoc(doc(userDb, 'systemConfig', 'termsAndServices'), { termsContent: 'hacked' }, { merge: true }));
    await assertFails(setDoc(doc(userDb, 'adminTermsVersions', 'v2'), { ...versionDoc, revision: 2, kind: 'save' }));
    await assertSucceeds(setDoc(doc(adminDb, 'systemConfig', 'termsAndServices'), { termsContent: 'UPDATED LIVE' }, { merge: true }));

    await assertSucceeds(setDoc(doc(adminDb, 'adminTermsVersions', 'v2'), {
      content: 'UPDATED LIVE',
      savedAt: '2026-12-29T01:00:00.000Z',
      savedByUid: 'admin-1',
      savedByEmail: 'admin@example.test',
      kind: 'save',
      revision: 2,
    }));
    await assertFails(setDoc(doc(adminDb, 'adminTermsVersions', 'v3'), {
      content: 'spoof',
      savedAt: '2026-12-29T01:00:00.000Z',
      savedByUid: 'someone-else',
      savedByEmail: 'admin@example.test',
      kind: 'save',
      revision: 3,
    }));
    await assertFails(updateDoc(doc(adminDb, 'adminTermsVersions', 'v1'), { content: 'rewritten' }));
    await assertFails(deleteDoc(doc(adminDb, 'adminTermsVersions', 'v1')));
    await assertFails(updateDoc(doc(userDb, 'adminTermsVersions', 'v1'), { content: 'rewritten' }));

    await assertSucceeds(setDoc(doc(adminDb, 'adminTermsMeta', 'live'), {
      revision: 2,
      currentVersionId: 'v2',
      updatedAt: '2026-12-29T01:00:00.000Z',
    }));
    await assertFails(deleteDoc(doc(adminDb, 'adminTermsMeta', 'live')));

    const publicLive = await getDoc(doc(anonDb, 'systemConfig', 'termsAndServices'));
    assert(publicLive.data()?.termsContent === 'UPDATED LIVE', 'live terms stay publicly readable');
    assert(!('savedByEmail' in (publicLive.data() || {})), 'editor identity is not stored on the public terms document');

    console.log('check-terms-rules: ok');
  } finally {
    await env.cleanup();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
