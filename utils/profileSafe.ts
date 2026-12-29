import type { Availability, Review, User, Worker } from '../types';
import { stripSecretFields } from './privacy';
import { coerceProfileDateString } from './profileRecords';

/** Older Firestore documents may omit array fields that newer screens map over. */
export function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export function asRecord<T extends Record<string, unknown>>(value: unknown): T {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as T;
  return {} as T;
}

export function safeRating(value: unknown): number {
  const rating = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(rating) ? rating : 0;
}

export function normalizeWorker(worker: Worker): Worker {
  const safe = stripSecretFields(worker as unknown as Record<string, unknown>) as unknown as Worker;
  return {
    ...safe,
    password: '',
    jobTypes: asArray<string>(safe.jobTypes),
    regions: asArray<string>(safe.regions),
    reviews: asArray<Review>(safe.reviews),
    certificates: asArray<string>(safe.certificates),
    credentialsHistory: [],
    availability: asRecord<Availability>(safe.availability),
    availabilityOverrides: asRecord(safe.availabilityOverrides),
    paymentMethods: safe.paymentMethods && typeof safe.paymentMethods === 'object' ? safe.paymentMethods : {},
    rating: safeRating(safe.rating),
    avgJobCost:
      safe.avgJobCost && typeof safe.avgJobCost === 'object'
        ? safe.avgJobCost
        : { amount: 0, currency: safe.country === 'argentina' ? 'ARS' : 'BOB' },
    location: typeof safe.location === 'string' ? safe.location : '',
    bio: typeof safe.bio === 'string' ? safe.bio : '',
    name: typeof safe.name === 'string' ? safe.name : '',
    email: typeof safe.email === 'string' ? safe.email : '',
    signupDate: coerceProfileDateString(safe.signupDate),
    lastLoginDate: coerceProfileDateString(safe.lastLoginDate),
  };
}

export function normalizeUser(user: User): User {
  const safe = stripSecretFields(user as unknown as Record<string, unknown>) as unknown as User;
  return {
    ...safe,
    password: '',
    reviews: asArray<Review>(safe.reviews),
    credentialsHistory: [],
    rating: safeRating(safe.rating),
    location: typeof safe.location === 'string' ? safe.location : '',
    name: typeof safe.name === 'string' ? safe.name : '',
    email: typeof safe.email === 'string' ? safe.email : '',
    signupDate: coerceProfileDateString(safe.signupDate),
    lastLoginDate: coerceProfileDateString(safe.lastLoginDate),
  };
}
