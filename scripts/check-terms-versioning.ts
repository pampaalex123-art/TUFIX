/**
 * In-memory terms versioning: archive on first save, restore, stale writes, and no writes before save.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMemoryTermsStore } from '../utils/terms/memoryStore';
import { TermsStaleError } from '../utils/terms/types';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const actor = { uid: 'admin-1', email: 'admin@example.test' };
const live = 'LIVE TERMS BEFORE FEATURE';

async function main() {
  const store = createMemoryTermsStore({ liveContent: live, revision: 0 });
  assert(store.writes === 0, 'creating the store does not write');
  const loaded = await store.loadLive();
  assert(loaded.liveContent === live, 'load returns the live text');
  assert((await store.listVersions()).length === 0, 'history starts empty');
  assert(store.writes === 0, 'reading does not write');

  const first = await store.save({
    content: 'NEW LIVE TERMS',
    expectedRevision: 0,
    actor,
    kind: 'save',
    fallbackLiveContent: live,
  });
  assert(first.revision === 2, 'first save archives baseline then writes the new version');
  const afterFirst = store.snapshot();
  assert(afterFirst.liveContent === 'NEW LIVE TERMS', 'live text updates on save');
  assert(afterFirst.versions.length === 2, 'first save keeps the previous live text');
  assert(afterFirst.versions[0].kind === 'baseline', 'first archived version is the baseline');
  assert(afterFirst.versions[0].content === live, 'baseline keeps the text that was live before the first save');
  assert(afterFirst.versions[0].savedByUid === actor.uid, 'baseline records who captured it');
  assert(afterFirst.versions[1].savedByEmail === actor.email, 'save records the editor email');
  assert(!!afterFirst.versions[1].savedAt, 'save records when');

  let stale = false;
  try {
    await store.save({
      content: 'STALE OVERWRITE',
      expectedRevision: 0,
      actor,
      kind: 'save',
      fallbackLiveContent: live,
    });
  } catch (error) {
    stale = error instanceof TermsStaleError;
  }
  assert(stale, 'a stale editor cannot overwrite a newer save');
  assert(store.snapshot().liveContent === 'NEW LIVE TERMS', 'stale save leaves live text unchanged');

  const restored = await store.save({
    content: live,
    expectedRevision: 2,
    actor: { uid: 'admin-2', email: 'other-admin@example.test' },
    kind: 'restore',
    restoredFromId: afterFirst.versions[0].id,
    fallbackLiveContent: 'NEW LIVE TERMS',
  });
  assert(restored.revision === 3, 'restore creates a new version');
  const afterRestore = store.snapshot();
  assert(afterRestore.liveContent === live, 'restore publishes the earlier text');
  assert(afterRestore.versions.length === 3, 'restore keeps earlier versions');
  assert(afterRestore.versions[2].kind === 'restore', 'restore is recorded as a restore');
  assert(afterRestore.versions[2].savedByUid === 'admin-2', 'restore records who restored');

  const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
  assert(app.includes("setTermsLoadState('error')"), 'a failed terms load is tracked');
  assert(!app.includes('setTermsContent(defaultTermsContent)'), 'a failed load no longer swaps in placeholder text for saving');
  assert(app.includes('termsLoadState'), 'admin editor receives the terms load state');
  assert(!app.includes('terms-qa'), 'production App does not mount the QA harness');

  const qa = readFileSync(path.join(root, 'terms-qa.tsx'), 'utf8');
  assert(!qa.includes("from './firebase'"), 'QA harness does not import Firebase');
  assert(!qa.includes('createFirestoreTermsStore'), 'QA harness does not use the production terms store');

  const rules = readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  assert(rules.includes('match /adminTermsVersions/{versionId}'), 'version history has its own collection');
  assert(rules.includes('allow update, delete: if false'), 'saved versions cannot be updated or deleted');
  assert(rules.includes('match /adminTermsMeta/{docId}'), 'revision metadata is admin-only');

  console.log('check-terms-versioning: ok');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
