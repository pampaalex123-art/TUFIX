import type { Coordinates, JobRequest, User, Worker } from '../types';

/** Chat video uploads stay off until Firebase Storage is confirmed and rules are published. */
export const CHAT_VIDEO_UPLOADS_ENABLED = false;

export const SECRET_PROFILE_FIELDS = ['password', 'credentialsHistory'] as const;

export const PUBLIC_PROFILE_FIELDS = [
  'id',
  'name',
  'avatarUrl',
  'userType',
  'country',
  'rating',
  'reviews',
  'service',
  'jobTypes',
  'location',
  'regions',
  'avgJobCost',
  'bio',
  'availability',
  'availabilityOverrides',
  'verificationStatus',
  'certificates',
  'signupDate',
  'coordinates',
] as const;

export const JOB_CLIENT_FIELDS = ['id', 'name', 'avatarUrl', 'rating', 'userType'] as const;

const CACHE_DROP_FIELDS = [
  'password',
  'credentialsHistory',
  'idPhotoUrl',
  'selfiePhotoUrl',
  'idNumber',
  'paymentMethods',
  'fcmToken',
  'payoutDetails',
] as const;

const PRIVATE_PRESERVE_FIELDS = [
  'idPhotoUrl',
  'selfiePhotoUrl',
  'idNumber',
  'paymentMethods',
  'payoutDetails',
  'phoneNumber',
  'email',
  'coordinates',
  'fcmToken',
  'activeSessionId',
] as const;

type AnyRecord = Record<string, unknown>;

function asRecord(value: unknown): AnyRecord | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as AnyRecord;
  return null;
}

export function stripSecretFields<T extends AnyRecord>(record: T): T {
  const next = { ...record };
  delete next.password;
  delete next.credentialsHistory;
  return next;
}

export function stripSecretsDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripSecretsDeep(item)) as T;
  }
  const record = asRecord(value);
  if (!record) return value;
  const next: AnyRecord = {};
  for (const [key, nested] of Object.entries(record)) {
    if (key === 'password' || key === 'credentialsHistory') continue;
    next[key] = stripSecretsDeep(nested);
  }
  return next as T;
}

export function profileHasStoredSecrets(record: unknown): boolean {
  const data = asRecord(record);
  if (!data) return false;
  if (typeof data.password === 'string' && data.password.length > 0) return true;
  if (Array.isArray(data.credentialsHistory) && data.credentialsHistory.length > 0) return true;
  const nestedUser = asRecord(data.user);
  if (nestedUser && profileHasStoredSecrets(nestedUser)) return true;
  return false;
}

const STREET_HINT = /\d|(?:^|\s)(?:calle|avenida|av\.?|jr\.?|pasaje|edificio|nro\.?|número|#|piso|depto|departamento)\b/i;
const NOTE_HINT = /\|\s*notes?:.*$/i;
const COUNTRY_ONLY = /^(bolivia|argentina)$/i;

function stripLocationNotes(location: string): string {
  return location.replace(NOTE_HINT, '').replace(/\s+/g, ' ').trim();
}

function looksLikeStreet(part: string): boolean {
  return STREET_HINT.test(part);
}

/** Neighborhood plus city when that can be told apart from a street. Otherwise empty. */
export function coarsePublicLocation(location: unknown): string {
  if (typeof location !== 'string') return '';
  const trimmed = stripLocationNotes(location);
  if (!trimmed) return '';
  const parts = trimmed.split(',').map((part) => part.trim()).filter(Boolean);
  const safeParts = parts.filter((part) => !looksLikeStreet(part) && !/^notes?:/i.test(part));
  if (safeParts.length === 0) return '';
  if (safeParts.length === 1) {
    return COUNTRY_ONLY.test(safeParts[0]) ? '' : safeParts[0];
  }
  const withoutCountry = COUNTRY_ONLY.test(safeParts[safeParts.length - 1])
    ? safeParts.slice(0, -1)
    : safeParts;
  if (withoutCountry.length === 0) return '';
  return withoutCountry.slice(-2).join(', ');
}

export function coarsenCoordinates(value: unknown): Coordinates | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const lat = Number((value as Coordinates).lat);
  const lng = Number((value as Coordinates).lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  return {
    lat: Math.round(lat * 100) / 100,
    lng: Math.round(lng * 100) / 100,
  };
}

export function approximateJobArea(location: unknown): string {
  const coarse = coarsePublicLocation(location);
  if (coarse) return coarse;
  if (typeof location === 'string' && location.trim()) return 'Área aproximada';
  return '';
}

function copyIfPresent(target: AnyRecord, source: AnyRecord, key: string) {
  if (source[key] !== undefined) target[key] = source[key];
}

export function toPublicProfile(record: AnyRecord, kind: 'user' | 'worker'): AnyRecord {
  const source = stripSecretFields(record);
  const publicProfile: AnyRecord = {
    id: typeof source.id === 'string' ? source.id : '',
    name: typeof source.name === 'string' ? source.name : '',
    avatarUrl: typeof source.avatarUrl === 'string' ? source.avatarUrl : '',
    userType: kind === 'worker' ? 'worker' : 'user',
  };

  copyIfPresent(publicProfile, source, 'rating');
  copyIfPresent(publicProfile, source, 'reviews');
  if (source.country === 'argentina' || source.country === 'bolivia') {
    publicProfile.country = source.country;
  }
  if (typeof source.signupDate === 'string') publicProfile.signupDate = source.signupDate;

  if (kind === 'worker') {
    copyIfPresent(publicProfile, source, 'service');
    copyIfPresent(publicProfile, source, 'jobTypes');
    copyIfPresent(publicProfile, source, 'regions');
    copyIfPresent(publicProfile, source, 'avgJobCost');
    copyIfPresent(publicProfile, source, 'bio');
    copyIfPresent(publicProfile, source, 'availability');
    copyIfPresent(publicProfile, source, 'availabilityOverrides');
    copyIfPresent(publicProfile, source, 'verificationStatus');
    copyIfPresent(publicProfile, source, 'certificates');
    if (typeof source.location === 'string') {
      publicProfile.location = coarsePublicLocation(source.location) || 'Área aproximada';
    }
    const coarse = coarsenCoordinates(source.coordinates);
    if (coarse) publicProfile.coordinates = coarse;
  }

  return publicProfile;
}

export function publicProfileToWorker(profile: AnyRecord): Worker {
  return {
    id: String(profile.id || ''),
    name: typeof profile.name === 'string' ? profile.name : '',
    email: '',
    password: '',
    service: (profile.service as Worker['service']) || ('Handyman' as Worker['service']),
    jobTypes: Array.isArray(profile.jobTypes) ? profile.jobTypes as string[] : [],
    location: typeof profile.location === 'string' ? profile.location : '',
    regions: Array.isArray(profile.regions) ? profile.regions as string[] : [],
    avgJobCost: (profile.avgJobCost as Worker['avgJobCost']) || { amount: 0, currency: 'BOB' },
    bio: typeof profile.bio === 'string' ? profile.bio : '',
    avatarUrl: typeof profile.avatarUrl === 'string' ? profile.avatarUrl : '',
    rating: typeof profile.rating === 'number' ? profile.rating : 0,
    reviews: Array.isArray(profile.reviews) ? profile.reviews as Worker['reviews'] : [],
    availability: (profile.availability as Worker['availability']) || {},
    availabilityOverrides: (profile.availabilityOverrides as Worker['availabilityOverrides']) || {},
    signupDate: typeof profile.signupDate === 'string' ? profile.signupDate : '',
    lastLoginDate: '',
    idNumber: '',
    phoneNumber: { code: '', number: '' },
    verificationStatus: (profile.verificationStatus as Worker['verificationStatus']) || 'pending',
    country: profile.country === 'argentina' || profile.country === 'bolivia' ? profile.country : undefined,
    userType: 'worker',
    certificates: Array.isArray(profile.certificates) ? profile.certificates as string[] : [],
    coordinates: coarsenCoordinates(profile.coordinates),
  };
}

export function publicProfileToUser(profile: AnyRecord): User {
  return {
    id: String(profile.id || ''),
    name: typeof profile.name === 'string' ? profile.name : '',
    email: '',
    password: '',
    location: '',
    avatarUrl: typeof profile.avatarUrl === 'string' ? profile.avatarUrl : '',
    signupDate: typeof profile.signupDate === 'string' ? profile.signupDate : '',
    lastLoginDate: '',
    rating: typeof profile.rating === 'number' ? profile.rating : 0,
    reviews: Array.isArray(profile.reviews) ? profile.reviews as User['reviews'] : [],
    idNumber: '',
    phoneNumber: { code: '', number: '' },
    country: profile.country === 'argentina' || profile.country === 'bolivia' ? profile.country : undefined,
    userType: 'user',
  };
}

export function toJobClientSnapshot(user: Partial<User> | null | undefined): Pick<User, 'id' | 'name' | 'avatarUrl' | 'rating' | 'userType'> {
  return {
    id: typeof user?.id === 'string' ? user.id : '',
    name: typeof user?.name === 'string' ? user.name : '',
    avatarUrl: typeof user?.avatarUrl === 'string' ? user.avatarUrl : '',
    rating: typeof user?.rating === 'number' ? user.rating : 0,
    userType: user?.userType === 'admin' ? 'admin' : 'user',
  };
}

export function jobStillHasLegacyAddress(job: JobRequest): boolean {
  const location = typeof job.location === 'string' ? job.location.trim() : '';
  if (!location) return false;
  const coarse = approximateJobArea(location);
  return location !== coarse || Boolean(job.coordinates);
}

export function sanitizeJobForViewer(
  job: JobRequest,
  viewer: 'client' | 'worker' | 'admin',
  options?: { revealLegacyAddress?: boolean },
): JobRequest {
  const next = stripSecretsDeep({ ...job, user: toJobClientSnapshot(job.user) as User });
  if (viewer === 'worker' && !options?.revealLegacyAddress) {
    return {
      ...next,
      location: approximateJobArea(job.location) || job.location,
      coordinates: undefined,
    };
  }
  return next;
}

export function sanitizeSessionCache(record: unknown): AnyRecord | null {
  const data = asRecord(record);
  if (!data) return null;
  const next = stripSecretFields({ ...data });
  for (const field of CACHE_DROP_FIELDS) delete next[field];
  // Keep the owner's phone, country, location, and coordinates so booking and
  // marketplace inference still work until the private profile snapshot returns.
  return next;
}

export function privateProfileWrite(record: AnyRecord): AnyRecord {
  const next = stripSecretsDeep({ ...record });
  delete next.password;
  delete next.credentialsHistory;
  return next;
}

/** Keep private KYC and payout fields when a trimmed cache object is saved. */
export function preservePrivateProfileFields(
  incoming: AnyRecord,
  existing: AnyRecord | null | undefined,
): AnyRecord {
  const next = privateProfileWrite(incoming);
  if (!existing) return next;
  for (const field of PRIVATE_PRESERVE_FIELDS) {
    if ((next[field] === undefined || next[field] === '' || (field === 'paymentMethods' && (!next[field] || Object.keys(next[field] as object).length === 0)))
      && existing[field] !== undefined) {
      next[field] = existing[field];
    }
  }
  return next;
}

export function jobLocationDoc(input: {
  jobId: string;
  clientId: string;
  workerId: string;
  location: string;
  coordinates?: Coordinates;
}) {
  return {
    jobId: input.jobId,
    clientId: input.clientId,
    workerId: input.workerId,
    location: input.location,
    coordinates: input.coordinates || null,
    updatedAt: new Date().toISOString(),
  };
}

export function paymentReleasesExactAddress(invoiceStatus: unknown): boolean {
  return invoiceStatus === 'held' || invoiceStatus === 'released';
}
