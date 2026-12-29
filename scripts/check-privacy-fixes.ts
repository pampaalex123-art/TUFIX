/**
 * Privacy checks for password removal, public profiles, jobs, cache, and chat video.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHAT_VIDEO_UPLOADS_ENABLED,
  approximateJobArea,
  coarsePublicLocation,
  paymentReleasesExactAddress,
  preservePrivateProfileFields,
  privateProfileWrite,
  profileHasStoredSecrets,
  sanitizeJobForViewer,
  sanitizeSessionCache,
  stripSecretFields,
  toJobClientSnapshot,
  toPublicProfile,
} from '../utils/privacy';
import { normalizeUser, normalizeWorker } from '../utils/profileSafe';
import type { JobRequest, User, Worker } from '../types';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

function checkHelpers() {
  const stripped = stripSecretFields({ id: 'u1', password: 'secret', credentialsHistory: [{ password: 'secret' }], name: 'Ana' });
  assert(!('password' in stripped) && !('credentialsHistory' in stripped), 'stripSecretFields drops credential fields');

  const publicWorker = toPublicProfile({
    id: 'w1',
    name: 'Luis',
    email: 'luis@example.com',
    password: 'secret',
    phoneNumber: { code: '+591', number: '70000000' },
    idNumber: '123',
    idPhotoUrl: 'data:image/png;base64,abc',
    location: 'Calle 123, La Paz',
    service: 'Handyman',
    verificationStatus: 'approved',
  }, 'worker');
  assert(!('email' in publicWorker) && !('password' in publicWorker) && !('idNumber' in publicWorker), 'public worker omits private fields');
  assert(publicWorker.location === 'La Paz', 'street addresses are reduced to a coarse public location');
  assert(!('certificates' in publicWorker), 'a signup without certificates does not invent an empty certificates list');
  assert(coarsePublicLocation('Sopocachi, La Paz, Bolivia | Notes: gate code') === 'Sopocachi, La Paz', 'map results keep neighborhood and city and drop notes');
  assert(coarsePublicLocation('Calle Comercio') === '', 'a street without a city is not published');

  const snapshot = toJobClientSnapshot({
    id: 'c1',
    name: 'Ana',
    email: 'ana@example.com',
    password: 'secret',
    avatarUrl: 'https://example.com/a.png',
    rating: 4,
  } as User);
  assert(snapshot.id === 'c1' && snapshot.name === 'Ana' && !('email' in snapshot) && !('password' in snapshot), 'job client snapshot keeps only needed fields');

  const job = {
    id: 'job-1',
    user: { id: 'c1', name: 'Ana', email: 'ana@example.com', password: 'secret', location: 'Calle 1' },
    workerId: 'w1',
    location: 'Av. 100, Sopocachi',
    coordinates: { lat: -16.5, lng: -68.1 },
  } as unknown as JobRequest;
  const workerView = sanitizeJobForViewer(job, 'worker');
  assert(!('password' in (workerView.user as unknown as Record<string, unknown>)), 'worker job view drops nested password');
  assert(workerView.coordinates === undefined, 'worker job view drops exact coordinates before overlay');
  assert(approximateJobArea('Av. 100, Sopocachi') === 'Sopocachi', 'job area keeps the neighborhood or city');
  const coarse = toPublicProfile({
    id: 'w1',
    name: 'Luis',
    coordinates: { lat: -16.51234, lng: -68.12345 },
    service: 'Handyman',
    verificationStatus: 'approved',
  }, 'worker');
  assert(JSON.stringify(coarse.coordinates) === JSON.stringify({ lat: -16.51, lng: -68.12 }), 'public worker coordinates are coarsened');
  const preserved = preservePrivateProfileFields(
    { id: 'w1', name: 'Luis', paymentMethods: {} },
    { id: 'w1', name: 'Luis', paymentMethods: { qr: true }, idPhotoUrl: 'data:image/png;base64,abc', payoutDetails: { bank: '1' } },
  );
  assert((preserved.paymentMethods as { qr?: boolean }).qr === true, 'a trimmed save cannot wipe payout methods');
  assert(preserved.idPhotoUrl === 'data:image/png;base64,abc', 'a trimmed save cannot wipe KYC photos');
  assert(paymentReleasesExactAddress('held') && paymentReleasesExactAddress('released'), 'held or released invoices unlock the address');
  assert(!paymentReleasesExactAddress('partially_refunded'), 'refund states do not unlock the address');
  assert(!paymentReleasesExactAddress('pending'), 'unverified payment keeps the address locked');

  const cache = sanitizeSessionCache({
    id: 'c1',
    name: 'Ana',
    email: 'ana@example.com',
    password: 'secret',
    credentialsHistory: [{ password: 'secret' }],
    idNumber: '999',
    idPhotoUrl: 'data:image/png;base64,abc',
    phoneNumber: { code: '+591', number: '71111111' },
  });
  assert(cache && !('password' in cache) && !('idNumber' in cache) && !('idPhotoUrl' in cache), 'session cache drops secrets and KYC fields');
  assert(cache?.email === 'ana@example.com', 'session cache keeps the owner email needed after reload');

  const write = privateProfileWrite({ id: 'c1', name: 'Ana', password: 'secret', credentialsHistory: [] });
  assert(!('password' in write) && !('credentialsHistory' in write), 'profile writes never include credential fields');
  assert(profileHasStoredSecrets({ password: 'x' }), 'secret detector finds a stored password');
  assert(CHAT_VIDEO_UPLOADS_ENABLED === false, 'chat video uploads stay off by default');

  const user = normalizeUser({ id: 'c1', name: 'Ana', email: 'a@b.c', password: 'secret', credentialsHistory: [{ email: 'a', password: 'secret', updatedAt: 'x' }] } as User);
  const worker = normalizeWorker({ id: 'w1', name: 'Luis', email: 'w@b.c', password: 'secret', credentialsHistory: [{ email: 'w', password: 'secret', updatedAt: 'x' }] } as Worker);
  assert(user.password === '' && (user.credentialsHistory || []).length === 0, 'normalized client ignores stored passwords');
  assert(worker.password === '' && (worker.credentialsHistory || []).length === 0, 'normalized worker ignores stored passwords');
}

function checkSource() {
  const app = source('App.tsx');
  const messaging = source('components/shared/MessagingScreen.tsx');
  const clientAdmin = source('components/admin/ClientProfileAdminView.tsx');
  const workerAdmin = source('components/admin/WorkerProfileAdminView.tsx');
  const rules = source('firestore.rules');
  const storage = source('storage.rules');
  const purge = source('scripts/migrate-purge-passwords.ts');
  const backfill = source('scripts/migrate-backfill-public-profiles.ts');

  assert(!app.includes('password: formData.password'), 'signup no longer writes the password onto the profile');
  assert(!app.includes('credentialsHistory: [{ email: formData.email, password: formData.password'), 'signup no longer writes password history');
  assert(!app.includes('updateCredentialsHistory'), 'profile saves no longer rebuild password history');
  assert(!app.includes('falling back to the job record'), 'job writes never copy the exact address back onto the job');
  assert(app.includes('publicWorkerProfiles'), 'the app reads worker public profiles from their own collection');
  assert(source('scripts/migrate-purge-passwords.ts').includes('FIREBASE_SERVICE_ACCOUNT'), 'password purge is a CLI script');
  assert(source('scripts/migrate-existing-jobs.ts').includes('dry-run'), 'existing job migration is dry-run by default');
  assert(source('scripts/migrate-purge-passwords.ts').includes('--clear-card-secrets'), 'card cleanup is a separate opt-in');
  assert(app.includes('writeBatch'), 'bookings save the job and address together when rules allow');
  assert(!app.includes('setJobRequests([])'), 'clear-all no longer deletes local collections');
  assert(!source('components/admin/AdminDashboard.tsx').includes('migrate-purge-passwords'), 'admin UI does not run the password purge');
  assert(app.includes('toJobClientSnapshot'), 'new jobs store a slim client snapshot');
  assert(app.includes('writePrivateProfile'), 'profile saves go through the secret-stripping writer');
  assert(app.includes('legacyDirectoryReadable'), 'frontend can still read the live directory before stricter rules');
  assert(app.includes("getDoc(doc(db, 'users', uid))") && app.includes("getDoc(doc(db, 'workers', uid))"), 'login still reads the signed-in account private profiles');
  assert(app.includes("collection(db, 'workers')"), 'legacy directory probe still exists for the pre-lock rollout');
  assert(!messaging.includes('pixeldrain.com') && !messaging.includes('tmpfiles.org'), 'chat uploads no longer fall back to public hosts');
  assert(messaging.includes('CHAT_VIDEO_UPLOADS_ENABLED'), 'chat video uploads are behind a switch');
  assert(!clientAdmin.includes('user.password') && !workerAdmin.includes('worker.password'), 'admin screens no longer render passwords');
  assert(clientAdmin.includes('view as this user') && workerAdmin.includes('send password reset link'), 'admin support actions replace password viewing');
  assert(rules.includes('match /publicProfiles/{profileId}'), 'publicProfiles rules exist');
  assert(rules.includes('allow read: if isOwner(userId) || isAdmin();'), 'full client profiles are owner or admin only');
  assert(rules.includes('allow read: if isOwner(workerId) || isAdmin();'), 'full worker profiles are owner or admin only');
  assert(rules.includes('match /jobLocations/{jobId}'), 'exact job addresses live in a separate collection');
  assert(rules.includes('invoiceIdSetOnce(jobId)'), 'invoice locks from later PRs remain');
  assert(rules.includes('match /publicWorkerProfiles/{profileId}'), 'worker public profiles are stored separately from client public profiles');
  assert(rules.includes('publicWorkerMatchesPrivate'), 'public worker protected fields must match the private profile');
  assert(rules.includes('invoiceBelongsToJob'), 'job address unlock requires the invoice for that same job');
  assert(rules.includes('workerConfirmedUpdateOk()'), 'worker confirmation locks remain');
  assert(storage.includes('isConversationParticipant'), 'chat media reads are limited to participants and admins');
  assert(purge.includes('dry-run'), 'purge script stays dry-run by default');
  assert(purge.includes('profiles with stored secrets'), 'purge script reports counts only');
  assert(!purge.includes('console.log(doc') && !purge.includes('data.password'), 'purge script does not print secret values');
  assert(backfill.includes('dry-run'), 'public profile backfill is dry-run by default');
  assert(source('scripts/migrate-purge-passwords.ts').includes('--apply'), 'purge requires an explicit apply flag');
}

checkHelpers();
checkSource();
console.log('check-privacy-fixes: ok');
