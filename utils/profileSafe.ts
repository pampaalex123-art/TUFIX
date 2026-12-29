import type { Availability, Review, User, Worker } from '../types';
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
  return {
    ...worker,
    jobTypes: asArray<string>(worker.jobTypes),
    regions: asArray<string>(worker.regions),
    reviews: asArray<Review>(worker.reviews),
    certificates: asArray<string>(worker.certificates),
    credentialsHistory: asArray(worker.credentialsHistory),
    availability: asRecord<Availability>(worker.availability),
    availabilityOverrides: asRecord(worker.availabilityOverrides),
    paymentMethods: worker.paymentMethods && typeof worker.paymentMethods === 'object' ? worker.paymentMethods : {},
    rating: safeRating(worker.rating),
    avgJobCost:
      worker.avgJobCost && typeof worker.avgJobCost === 'object'
        ? worker.avgJobCost
        : { amount: 0, currency: worker.country === 'argentina' ? 'ARS' : 'BOB' },
    location: typeof worker.location === 'string' ? worker.location : '',
    bio: typeof worker.bio === 'string' ? worker.bio : '',
    name: typeof worker.name === 'string' ? worker.name : '',
    email: typeof worker.email === 'string' ? worker.email : '',
    signupDate: coerceProfileDateString(worker.signupDate),
    lastLoginDate: coerceProfileDateString(worker.lastLoginDate),
  };
}

export function normalizeUser(user: User): User {
  return {
    ...user,
    reviews: asArray<Review>(user.reviews),
    credentialsHistory: asArray(user.credentialsHistory),
    rating: safeRating(user.rating),
    location: typeof user.location === 'string' ? user.location : '',
    name: typeof user.name === 'string' ? user.name : '',
    email: typeof user.email === 'string' ? user.email : '',
    signupDate: coerceProfileDateString(user.signupDate),
    lastLoginDate: coerceProfileDateString(user.lastLoginDate),
  };
}
