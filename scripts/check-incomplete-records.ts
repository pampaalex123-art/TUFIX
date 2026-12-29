/**
 * Incomplete client and provider records must stay in Firestore, stay out of
 * booking, and never render as "Invalid Date". Login must not recreate fake
 * profiles or create stub documents with merge writes.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decideLoginProfile,
  formatProfileDate,
  isBookableWorker,
  isCompleteProfile,
  isEmptyProfileStub,
  parseProfileDate,
} from '../utils/profileRecords';
import { normalizeWorker } from '../utils/profileSafe';
import type { Worker } from '../types';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

function checkClassification() {
  const stub = { id: 'stub-1', activeSessionId: 'sess_1', fcmToken: 'token' };
  const incomplete = { id: 'partial-1', location: 'Bolivia' };
  const complete = { id: 'worker-1', name: 'Ana', email: 'ana@example.com', verificationStatus: 'approved' };
  const pending = { id: 'worker-2', name: 'Luis', email: 'luis@example.com', verificationStatus: 'pending' };
  const missingStatus = { id: 'worker-3', name: 'Old', email: 'old@example.com' };

  assert(isEmptyProfileStub(stub), 'a session/FCM-only document is an empty stub');
  assert(!isCompleteProfile(stub), 'a stub is not a complete profile');
  assert(!isCompleteProfile(incomplete), 'a record with no name or email is incomplete');
  assert(isCompleteProfile(complete), 'a named provider is complete');
  assert(isBookableWorker(complete), 'an approved complete worker can be booked');
  assert(!isBookableWorker(pending), 'a pending worker cannot be booked');
  assert(!isBookableWorker(missingStatus), 'a missing verification status is not treated as approved');
  assert(!isBookableWorker(stub), 'a stub cannot be booked');
}

function checkDates() {
  assert(formatProfileDate(undefined, 'Unknown date') === 'Unknown date', 'missing dates use the fallback');
  assert(formatProfileDate('', 'Unknown date') === 'Unknown date', 'empty dates use the fallback');
  assert(!formatProfileDate('not-a-date', 'Unknown date').includes('Invalid'), 'bad strings never render Invalid Date');
  const iso = formatProfileDate('2026-12-28T12:00:00.000Z', 'Unknown date', 'en-US');
  assert(iso !== 'Unknown date' && !iso.includes('Invalid'), 'ISO signup dates still format');

  const timestamp = { seconds: 1766880000, nanoseconds: 0, toDate: () => new Date(1766880000 * 1000) };
  assert(parseProfileDate(timestamp)?.getTime() === 1766880000 * 1000, 'Firestore Timestamps are readable');
  assert(!formatProfileDate(timestamp, 'Unknown date', 'en-US').includes('Invalid'), 'Timestamps never render Invalid Date');

  const normalized = normalizeWorker({ id: 'w', signupDate: timestamp } as unknown as Worker);
  assert(typeof normalized.signupDate === 'string' && normalized.signupDate.includes('T'), 'normalizeWorker stores Timestamps as ISO strings');
}

function checkLoginDecisions() {
  const client = { id: 'u1', name: 'Ana', email: 'ana@example.com' };
  const worker = { id: 'w1', name: 'Luis', email: 'luis@example.com' };
  const stub = { id: 'w1', activeSessionId: 'sess_1' };

  assert(
    decideLoginProfile({ requested: 'worker', dualRole: false, requestedDoc: null, otherDoc: client }).action === 'wrong_role',
    'a client signing in as a worker is sent to client sign-in',
  );
  assert(
    decideLoginProfile({ requested: 'user', dualRole: false, requestedDoc: null, otherDoc: worker }).action === 'wrong_role',
    'a worker signing in as a client is sent to provider sign-in',
  );
  assert(
    decideLoginProfile({ requested: 'worker', dualRole: false, requestedDoc: null, otherDoc: null }).action === 'missing_profile',
    'a missing profile is not silently recreated',
  );
  assert(
    decideLoginProfile({ requested: 'worker', dualRole: true, requestedDoc: null, otherDoc: client }).action === 'use_other_for_dual_role',
    'the dual-role admin can still enter when only the client profile exists',
  );
  assert(
    decideLoginProfile({ requested: 'worker', dualRole: true, requestedDoc: stub, otherDoc: client }).action === 'use_other_for_dual_role',
    'the dual-role admin is not blocked by an incomplete worker stub',
  );
  assert(
    decideLoginProfile({ requested: 'worker', dualRole: false, requestedDoc: worker, otherDoc: null }).action === 'use_requested',
    'a real worker profile still logs in',
  );
}

function checkSourceGuards() {
  const app = source('App.tsx');
  assert(!app.includes('Recreate worker if missing'), 'login no longer recreates a missing worker profile');
  assert(!app.includes('Recreate user if missing'), 'login no longer recreates a missing client profile');
  assert(!app.includes('Restored service provider profile.'), 'login no longer writes fake worker defaults');
  assert(!app.includes("555-555-5555"), 'login no longer stores the placeholder phone number');
  assert(!app.includes("regions: ['Downtown']"), 'worker signup no longer stores the Downtown placeholder region');
  assert(app.includes('regions: []'), 'worker signup starts with an empty service-area list');
  assert(app.includes('decideLoginProfile'), 'login classifies missing and cross-role profiles');
  assert(app.includes("await updateDoc(profileRef, { activeSessionId: sessionId })"), 'session writes update an existing profile only');
  assert(!app.includes('setDoc(doc(db, primary, uid), { activeSessionId: sessionId }, { merge: true })'), 'session writes no longer merge-create a profile stub');
  assert(app.includes('if (existingProfile.exists())'), 'FCM and onboarding writes check that the profile exists');
  assert(app.includes('isBookableWorker(w)'), 'clients are only offered complete approved workers');
  assert(app.includes("account is client use client login"), 'cross-role worker login returns the client sign-in message');
  assert(app.includes("account is worker use worker login"), 'cross-role client login returns the provider sign-in message');

  const admin = source('components/admin/AdminDashboard.tsx');
  assert(admin.includes('formatProfileDate'), 'admin lists format dates through the safe helper');
  assert(!admin.includes('new Date(worker.signupDate).toLocaleDateString()'), 'admin provider cards no longer call toLocaleDateString on a raw signupDate');
  assert(!admin.includes('new Date(user.signupDate).toLocaleDateString()'), 'admin client cards no longer call toLocaleDateString on a raw signupDate');
  assert(admin.includes('incomplete provider records'), 'admin still shows incomplete provider records');
  assert(admin.includes('incomplete client records'), 'admin still shows incomplete client records');
  assert(admin.includes('break-words'), 'admin mobile cards wrap long names and locations');

  const bolivia = source('components/shared/BoliviaPaymentModal.tsx');
  assert(bolivia.includes('modal-overlay'), 'the Bolivia payment sheet sits above the bottom menu');
  assert(bolivia.includes('modal-footer-safe'), 'the deposit confirm button keeps safe-area padding');
  assert(bolivia.includes("t('qr already paid')"), 'the Ya realicé el pago action is still present');

  const rules = source('firestore.rules');
  assert(rules.includes('workerVerificationOnCreateOk'), 'Firestore rules were left in place');
}

function main() {
  checkClassification();
  checkDates();
  checkLoginDecisions();
  checkSourceGuards();
  console.log('incomplete record handling check passed');
}

main();
