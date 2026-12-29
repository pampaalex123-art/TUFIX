import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  runTransaction,
} from 'firebase/firestore';
import { db } from '../../firebase';
import {
  TERMS_LIVE_COLLECTION,
  TERMS_LIVE_DOC,
  TERMS_MAX_CONTENT_CHARS,
  TERMS_META_COLLECTION,
  TERMS_META_DOC,
  TERMS_VERSIONS_COLLECTION,
  TermsLiveSnapshot,
  TermsSaveInput,
  TermsSaveResult,
  TermsStaleError,
  TermsStore,
  TermsVersion,
  TermsVersionKind,
} from './types';

function liveRef() {
  return doc(db, TERMS_LIVE_COLLECTION, TERMS_LIVE_DOC);
}

function metaRef() {
  return doc(db, TERMS_META_COLLECTION, TERMS_META_DOC);
}

function versionsCol() {
  return collection(db, TERMS_VERSIONS_COLLECTION);
}

function asVersion(id: string, data: Record<string, unknown>): TermsVersion | null {
  if (typeof data.content !== 'string') return null;
  if (typeof data.savedAt !== 'string') return null;
  if (typeof data.savedByUid !== 'string') return null;
  if (typeof data.savedByEmail !== 'string') return null;
  if (typeof data.revision !== 'number') return null;
  const kind = data.kind;
  if (kind !== 'baseline' && kind !== 'save' && kind !== 'restore') return null;
  const version: TermsVersion = {
    id,
    content: data.content,
    savedAt: data.savedAt,
    savedByUid: data.savedByUid,
    savedByEmail: data.savedByEmail,
    kind: kind as TermsVersionKind,
    revision: data.revision,
  };
  if (typeof data.restoredFromId === 'string' && data.restoredFromId) {
    version.restoredFromId = data.restoredFromId;
  }
  return version;
}

export function createFirestoreTermsStore(): TermsStore {
  return {
    async loadLive(): Promise<TermsLiveSnapshot> {
      const [liveSnap, metaSnap] = await Promise.all([getDoc(liveRef()), getDoc(metaRef())]);
      const raw = liveSnap.data()?.termsContent;
      const liveContent = typeof raw === 'string' && raw.trim() ? raw : null;
      const revision = typeof metaSnap.data()?.revision === 'number' ? metaSnap.data()!.revision : 0;
      return { liveContent, revision };
    },

    async listVersions(): Promise<TermsVersion[]> {
      const snap = await getDocs(query(versionsCol(), orderBy('revision', 'desc')));
      return snap.docs
        .map((item) => asVersion(item.id, item.data() as Record<string, unknown>))
        .filter((item): item is TermsVersion => item !== null);
    },

    async save(input: TermsSaveInput): Promise<TermsSaveResult> {
      const content = input.content;
      if (!content.trim()) throw new Error('terms-empty');
      if (content.length > TERMS_MAX_CONTENT_CHARS) throw new Error('terms-too-long');

      return runTransaction(db, async (tx) => {
        const liveSnap = await tx.get(liveRef());
        const metaSnap = await tx.get(metaRef());
        const currentRevision = typeof metaSnap.data()?.revision === 'number' ? metaSnap.data()!.revision : 0;
        if (input.expectedRevision !== currentRevision) throw new TermsStaleError();

        const rawLive = liveSnap.data()?.termsContent;
        const currentLive = typeof rawLive === 'string' && rawLive.trim()
          ? rawLive
          : input.fallbackLiveContent;
        const now = new Date().toISOString();
        let nextRevision = currentRevision;

        if (currentRevision === 0) {
          const baselineRef = doc(versionsCol());
          tx.set(baselineRef, {
            content: currentLive,
            savedAt: now,
            savedByUid: input.actor.uid,
            savedByEmail: input.actor.email,
            kind: 'baseline',
            revision: 1,
          });
          nextRevision = 1;
        }

        nextRevision += 1;
        const versionRef = doc(versionsCol());
        const versionPayload: Record<string, unknown> = {
          content,
          savedAt: now,
          savedByUid: input.actor.uid,
          savedByEmail: input.actor.email,
          kind: input.kind,
          revision: nextRevision,
        };
        if (input.restoredFromId) versionPayload.restoredFromId = input.restoredFromId;
        tx.set(versionRef, versionPayload);
        tx.set(liveRef(), { termsContent: content }, { merge: true });
        tx.set(metaRef(), {
          revision: nextRevision,
          currentVersionId: versionRef.id,
          updatedAt: now,
        });

        return { content, revision: nextRevision };
      });
    },
  };
}
