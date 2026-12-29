import {
  TERMS_MAX_CONTENT_CHARS,
  TermsLiveSnapshot,
  TermsSaveInput,
  TermsSaveResult,
  TermsStaleError,
  TermsStore,
  TermsVersion,
} from './types';

export interface MemoryTermsSeed {
  liveContent: string | null;
  revision?: number;
  versions?: TermsVersion[];
}

export function createMemoryTermsStore(seed: MemoryTermsSeed): TermsStore & {
  writes: number;
  snapshot(): { liveContent: string | null; revision: number; versions: TermsVersion[] };
} {
  let liveContent = seed.liveContent;
  let revision = seed.revision ?? 0;
  let versions = [...(seed.versions ?? [])];
  let writes = 0;
  let chain = Promise.resolve();

  const runExclusive = async <T,>(fn: () => T | Promise<T>): Promise<T> => {
    const previous = chain;
    let release: () => void = () => {};
    chain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  };

  return {
    get writes() {
      return writes;
    },
    snapshot() {
      return { liveContent, revision, versions: [...versions] };
    },
    async loadLive(): Promise<TermsLiveSnapshot> {
      return { liveContent, revision };
    },
    async listVersions(): Promise<TermsVersion[]> {
      return [...versions].sort((a, b) => b.revision - a.revision);
    },
    async save(input: TermsSaveInput): Promise<TermsSaveResult> {
      return runExclusive(() => {
        const content = input.content;
        if (!content.trim()) throw new Error('terms-empty');
        if (content.length > TERMS_MAX_CONTENT_CHARS) throw new Error('terms-too-long');
        if (input.expectedRevision !== revision) throw new TermsStaleError();

        const now = new Date().toISOString();
        const currentLive = (liveContent && liveContent.trim()) ? liveContent : input.fallbackLiveContent;

        if (revision === 0 && versions.length === 0) {
          versions.push({
            id: `baseline-${Date.now()}`,
            content: currentLive,
            savedAt: now,
            savedByUid: input.actor.uid,
            savedByEmail: input.actor.email,
            kind: 'baseline',
            revision: 1,
          });
          revision = 1;
        }

        const nextRevision = revision + 1;
        const version: TermsVersion = {
          id: `v-${nextRevision}-${Date.now()}`,
          content,
          savedAt: now,
          savedByUid: input.actor.uid,
          savedByEmail: input.actor.email,
          kind: input.kind,
          revision: nextRevision,
          ...(input.restoredFromId ? { restoredFromId: input.restoredFromId } : {}),
        };
        versions.push(version);
        liveContent = content;
        revision = nextRevision;
        writes += 1;
        return { content, revision };
      });
    },
  };
}
