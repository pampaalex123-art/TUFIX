import { ServiceCategory, type Availability, type Money, type Review, type User, type Worker } from '../../types';

/**
 * Fields that must never be copied onto `publicProfiles/{uid}` or written
 * back onto a profile document by the client. KYC bytes stay in Storage.
 * `password` and `credentialsHistory` are deleted by the migration; omitting
 * them here means a later profile save cannot put them back.
 */
export const SECRET_PROFILE_KEYS = [
  'password',
  'credentialsHistory',
  'idPhotoUrl',
  'selfiePhotoUrl',
] as const;

export const PUBLIC_PROFILE_FORBIDDEN_KEYS = [
  'email',
  'phone',
  'phoneNumber',
  'dni',
  'ci',
  'idNumber',
  'payoutDetails',
  'paymentMethods',
  'idPhotoUrl',
  'selfiePhotoUrl',
  'password',
  'credentialsHistory',
  'fcmToken',
  'activeSessionId',
  'kycStoragePaths',
  'kycSubmittedAt',
  'address',
  'coordinates',
  'location',
  'companyTaxId',
] as const;

const AVATAR_DATA_URL_LIMIT = 400_000;

export function stripSecretProfileFields<T extends Record<string, unknown>>(data: T): T {
  const next = { ...data };
  for (const key of SECRET_PROFILE_KEYS) delete next[key];
  return next;
}

export function jsonSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** City label for the directory. Street addresses (they contain a number) stay private. */
export function publicCity(location: unknown): string | undefined {
  if (typeof location !== 'string') return undefined;
  const first = location.split(',')[0]?.trim() ?? '';
  if (!first || first.length > 60 || /\d/.test(first)) return undefined;
  return first;
}

function asString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function asStringList(value: unknown, limit: number): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').slice(0, limit);
  return items.length > 0 ? items : undefined;
}

function asMoney(value: unknown): Money | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const amount = (value as { amount?: unknown }).amount;
  const currency = (value as { currency?: unknown }).currency;
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return undefined;
  return {
    amount,
    currency: typeof currency === 'string' && currency.trim() ? currency : 'BOB',
  };
}

function asService(value: unknown): ServiceCategory | undefined {
  if (typeof value !== 'string') return undefined;
  return (Object.values(ServiceCategory) as string[]).includes(value) ? value as ServiceCategory : undefined;
}

function asReviews(value: unknown): Review[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const review = item as Record<string, unknown>;
    const author = asString(review.author);
    const comment = typeof review.comment === 'string' ? review.comment : '';
    const date = typeof review.date === 'string' ? review.date : '';
    const rating = typeof review.rating === 'number' && Number.isFinite(review.rating) ? review.rating : 0;
    if (!author) return [];
    return [{ author, comment, date, rating }];
  });
}

function asAvailability(value: unknown): Availability | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Availability;
}

function publicAvatar(value: unknown): string {
  if (typeof value !== 'string' || !value) return '';
  if (value.includes('/kyc/')) return '';
  if (value.startsWith('https://') || value.startsWith('http://')) return value;
  if (/^data:image\/(jpeg|png|webp);base64,/i.test(value) && value.length <= AVATAR_DATA_URL_LIMIT) return value;
  return '';
}

function publicPortfolio(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const urls = value.filter((item): item is string =>
    typeof item === 'string'
    && /^https?:\/\//i.test(item)
    && !item.includes('/kyc/'),
  );
  return urls.length > 0 ? urls : undefined;
}

function asCountry(value: unknown): 'argentina' | 'bolivia' | undefined {
  return value === 'argentina' || value === 'bolivia' ? value : undefined;
}

function asVerification(value: unknown): 'pending' | 'approved' | 'declined' | undefined {
  return value === 'pending' || value === 'approved' || value === 'declined' ? value : undefined;
}

export interface PublicProfileRecord {
  id: string;
  name: string;
  avatarUrl: string;
  userType: 'user' | 'worker';
  service?: ServiceCategory;
  jobTypes?: string[];
  bio?: string;
  city?: string;
  country?: 'argentina' | 'bolivia';
  regions?: string[];
  hourlyRate?: number;
  pricing?: Money;
  currency?: string;
  availability?: Availability;
  availabilityOverrides?: Worker['availabilityOverrides'];
  rating: number;
  reviewCount: number;
  reviews: Review[];
  verificationStatus?: 'pending' | 'approved' | 'declined';
  portfolio?: string[];
}

/**
 * Directory document. Safe for every signed-in client. The forbidden keys are
 * dropped even when the source profile still has them.
 */
export function toPublicProfile(
  source: Record<string, unknown>,
  uid: string,
  role: 'user' | 'worker',
): PublicProfileRecord {
  const pricing = asMoney(source.avgJobCost) ?? asMoney(source.pricing);
  const reviews = asReviews(source.reviews);
  const rating = typeof source.rating === 'number' && Number.isFinite(source.rating) ? source.rating : 0;
  const city = publicCity(source.city) ?? publicCity(source.location);
  const service = asService(source.service);
  const profile: PublicProfileRecord = {
    id: uid,
    name: asString(source.name) ?? 'TUFIX',
    avatarUrl: publicAvatar(source.avatarUrl),
    userType: role,
    rating,
    reviewCount: reviews.length,
    reviews,
  };
  if (service) profile.service = service;
  const jobTypes = asStringList(source.jobTypes, 30);
  if (jobTypes) profile.jobTypes = jobTypes;
  const bio = asString(source.bio);
  if (bio) profile.bio = bio;
  if (city) profile.city = city;
  const country = asCountry(source.country);
  if (country) profile.country = country;
  const regions = asStringList(source.regions, 20);
  if (regions) profile.regions = regions;
  if (pricing) {
    profile.pricing = pricing;
    profile.hourlyRate = pricing.amount;
    profile.currency = pricing.currency;
  }
  const availability = asAvailability(source.availability);
  if (availability) profile.availability = availability;
  const overrides = asAvailability(source.availabilityOverrides);
  if (overrides) profile.availabilityOverrides = overrides;
  const verificationStatus = asVerification(source.verificationStatus);
  if (verificationStatus) profile.verificationStatus = verificationStatus;
  const portfolio = publicPortfolio(source.portfolio) ?? publicPortfolio(source.certificates);
  if (portfolio) profile.portfolio = portfolio;
  return profile;
}

export function profileWritePlan(
  collectionName: 'users' | 'workers',
  id: string,
  data: Record<string, unknown>,
): { privateDoc: Record<string, unknown>; publicDoc: PublicProfileRecord } {
  const privateDoc = jsonSafe(stripSecretProfileFields({ ...data, id }));
  const role = collectionName === 'workers' ? 'worker' : 'user';
  return {
    privateDoc,
    publicDoc: jsonSafe(toPublicProfile(privateDoc, id, role)),
  };
}

const CLOSED_WEEK: Availability = {
  Sunday: null,
  Monday: null,
  Tuesday: null,
  Wednesday: null,
  Thursday: null,
  Friday: null,
  Saturday: null,
};

/** In-memory worker card. Private fields are blank; they are not on the directory document. */
export function publicProfileToWorker(source: Record<string, unknown>): Worker {
  const profile = toPublicProfile(source, asString(source.id) ?? '', source.userType === 'user' ? 'user' : 'worker');
  const pricing = profile.pricing ?? { amount: 0, currency: profile.currency || 'BOB' };
  return {
    id: profile.id,
    name: profile.name,
    email: '',
    service: profile.service ?? ServiceCategory.HANDYMAN,
    jobTypes: profile.jobTypes ?? [],
    location: profile.city ?? '',
    regions: profile.regions ?? [],
    avgJobCost: pricing,
    bio: profile.bio ?? '',
    avatarUrl: profile.avatarUrl,
    rating: profile.rating,
    reviews: profile.reviews,
    availability: profile.availability ?? CLOSED_WEEK,
    availabilityOverrides: profile.availabilityOverrides,
    signupDate: '',
    lastLoginDate: '',
    idNumber: '',
    phoneNumber: { code: '', number: '' },
    verificationStatus: profile.verificationStatus ?? 'pending',
    country: profile.country,
    userType: 'worker',
    certificates: profile.portfolio,
  };
}

export function publicProfileToUser(source: Record<string, unknown>): User {
  const profile = toPublicProfile(source, asString(source.id) ?? '', 'user');
  return {
    id: profile.id,
    name: profile.name,
    email: '',
    location: profile.city ?? '',
    avatarUrl: profile.avatarUrl,
    signupDate: '',
    lastLoginDate: '',
    rating: profile.rating,
    reviews: profile.reviews,
    idNumber: '',
    phoneNumber: { code: '', number: '' },
    verificationStatus: profile.verificationStatus,
    country: profile.country,
    userType: 'user',
  };
}

/** Job documents are shared with the hired worker. Keep contact fields, drop secrets and KYC paths. */
export function jobUserSnapshot(user: Record<string, unknown>): Record<string, unknown> {
  const next = stripSecretProfileFields({ ...user });
  delete next.kycStoragePaths;
  delete next.kycSubmittedAt;
  delete next.fcmToken;
  delete next.activeSessionId;
  delete next.paymentMethods;
  delete next.credentialsHistory;
  delete next.password;
  return jsonSafe(next);
}
