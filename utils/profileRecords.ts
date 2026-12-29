/**
 * Incomplete Firestore profile documents.
 *
 * Session, FCM, and onboarding writes used setDoc(..., { merge: true }).
 * Firestore creates the document when it is missing, so a workers/{uid} or
 * users/{uid} stub can appear with only technical fields. Those stubs have no
 * name, email, or signupDate. Admin then rendered a blank card and
 * `new Date(undefined)` as "Invalid Date".
 *
 * Login also used to recreate a full fake profile when the requested role
 * document was missing. That path is separate: it wrote a name from the email
 * prefix. This module only classifies records and formats dates. It never
 * deletes or rewrites stored data.
 */

export type ProfileRecord = {
  id?: string;
  name?: unknown;
  email?: unknown;
  signupDate?: unknown;
  lastLoginDate?: unknown;
  verificationStatus?: unknown;
  avatarUrl?: unknown;
  location?: unknown;
};

const TECHNICAL_ONLY_KEYS = new Set([
  'id',
  'activeSessionId',
  'fcmToken',
  'has_completed_onboarding',
  'has_completed_menu_onboarding',
]);

function trimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function profileName(record: ProfileRecord | null | undefined): string {
  return trimmedString(record?.name);
}

export function profileEmail(record: ProfileRecord | null | undefined): string {
  return trimmedString(record?.email);
}

export function hasProfileIdentity(record: ProfileRecord | null | undefined): boolean {
  return Boolean(profileName(record) || profileEmail(record));
}

/** A usable client or provider profile has a name or an email. */
export function isCompleteProfile(record: ProfileRecord | null | undefined): boolean {
  return hasProfileIdentity(record);
}

/**
 * Empty stub: no identity fields, and every stored key is a technical write
 * such as a session id, FCM token, or onboarding flag.
 */
export function isEmptyProfileStub(record: ProfileRecord | null | undefined): boolean {
  if (!record || hasProfileIdentity(record)) return false;
  const data = record as Record<string, unknown>;
  const keys = Object.keys(data).filter((key) => data[key] !== undefined);
  if (keys.length === 0) return true;
  return keys.every((key) => TECHNICAL_ONLY_KEYS.has(key));
}

export function isIncompleteProfile(record: ProfileRecord | null | undefined): boolean {
  return !isCompleteProfile(record);
}

/** Clients may book only approved workers that also have a real profile. */
export function isBookableWorker(record: ProfileRecord | null | undefined): boolean {
  return isCompleteProfile(record) && record?.verificationStatus === 'approved';
}

export function parseProfileDate(value: unknown): Date | null {
  if (value == null || value === '') return null;

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  if (typeof value === 'string') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  if (typeof value === 'object') {
    const maybeTimestamp = value as {
      toDate?: () => Date;
      seconds?: unknown;
      _seconds?: unknown;
      nanoseconds?: unknown;
    };
    if (typeof maybeTimestamp.toDate === 'function') {
      try {
        const date = maybeTimestamp.toDate();
        return date instanceof Date && !Number.isNaN(date.getTime()) ? date : null;
      } catch {
        return null;
      }
    }
    const seconds = typeof maybeTimestamp.seconds === 'number'
      ? maybeTimestamp.seconds
      : typeof maybeTimestamp._seconds === 'number'
        ? maybeTimestamp._seconds
        : null;
    if (seconds != null) {
      const date = new Date(seconds * 1000);
      return Number.isNaN(date.getTime()) ? null : date;
    }
  }

  return null;
}

export function coerceProfileDateString(value: unknown): string {
  const date = parseProfileDate(value);
  if (date) return date.toISOString();
  return typeof value === 'string' ? value : '';
}

export function formatProfileDate(
  value: unknown,
  fallback: string,
  locale?: string,
): string {
  const date = parseProfileDate(value);
  if (!date) return fallback;
  return date.toLocaleDateString(locale);
}

export function profileDisplayName(
  record: ProfileRecord | null | undefined,
  unnamedLabel: string,
): string {
  return profileName(record) || profileEmail(record) || unnamedLabel;
}

export type LoginProfileDecision =
  | { action: 'use_requested' }
  | { action: 'use_other_for_dual_role' }
  | { action: 'wrong_role'; expected: 'user' | 'worker' }
  | { action: 'missing_profile' }
  | { action: 'incomplete_profile' };

/**
 * Decide what login should do when the requested role document is missing or
 * incomplete. Dual-role accounts may continue with the other existing profile.
 * Regular accounts are pointed at the other sign-in. Nothing is created.
 */
export function decideLoginProfile(input: {
  requested: 'user' | 'worker';
  dualRole: boolean;
  requestedDoc: ProfileRecord | null;
  otherDoc: ProfileRecord | null;
}): LoginProfileDecision {
  const requestedComplete = isCompleteProfile(input.requestedDoc);
  const otherComplete = isCompleteProfile(input.otherDoc);

  if (requestedComplete) return { action: 'use_requested' };

  if (input.dualRole && (otherComplete || input.otherDoc)) {
    return { action: 'use_other_for_dual_role' };
  }

  if (otherComplete) {
    return {
      action: 'wrong_role',
      expected: input.requested === 'worker' ? 'user' : 'worker',
    };
  }

  if (input.requestedDoc) return { action: 'incomplete_profile' };
  return { action: 'missing_profile' };
}
