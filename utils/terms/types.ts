export type TermsLoadState = 'loading' | 'ready' | 'error';

export type TermsVersionKind = 'baseline' | 'save' | 'restore';

export interface TermsActor {
  uid: string;
  email: string;
}

export interface TermsVersion {
  id: string;
  content: string;
  savedAt: string;
  savedByUid: string;
  savedByEmail: string;
  kind: TermsVersionKind;
  revision: number;
  restoredFromId?: string;
}

export interface TermsLiveSnapshot {
  /** Live text from systemConfig/termsAndServices, or null when the document has no usable text. */
  liveContent: string | null;
  revision: number;
}

export interface TermsSaveInput {
  content: string;
  expectedRevision: number;
  actor: TermsActor;
  kind: 'save' | 'restore';
  restoredFromId?: string;
  /** Used only when the live document has no text yet, so the first archive matches what users currently see. */
  fallbackLiveContent: string;
}

export interface TermsSaveResult {
  content: string;
  revision: number;
}

export class TermsStaleError extends Error {
  constructor() {
    super('terms-stale');
    this.name = 'TermsStaleError';
  }
}

export class TermsNotReadyError extends Error {
  constructor() {
    super('terms-not-ready');
    this.name = 'TermsNotReadyError';
  }
}

export interface TermsStore {
  loadLive(): Promise<TermsLiveSnapshot>;
  listVersions(): Promise<TermsVersion[]>;
  save(input: TermsSaveInput): Promise<TermsSaveResult>;
}

export const TERMS_LIVE_COLLECTION = 'systemConfig';
export const TERMS_LIVE_DOC = 'termsAndServices';
export const TERMS_META_COLLECTION = 'adminTermsMeta';
export const TERMS_META_DOC = 'live';
export const TERMS_VERSIONS_COLLECTION = 'adminTermsVersions';
export const TERMS_MAX_CONTENT_CHARS = 200000;
