/**
 * Security phase 2 checks (C3 plaintext passwords, H6 private KYC and publicProfiles).
 * Runs without Firebase credentials.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleKycUrl } from '../api/admin/kyc-url';
import { isKycObjectPath, parseKycDataUrl } from '../lib/security/kycImage';
import {
  PUBLIC_PROFILE_FORBIDDEN_KEYS,
  profileWritePlan,
  toPublicProfile,
} from '../lib/security/publicProfile';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.git') continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

const SECRET_WRITE_ALLOWLIST = new Set([
  'components/auth/AuthForm.tsx',
  'components/new/PasswordRecoveryScreen.tsx',
  'components/shared/LoginScreen.tsx',
  'scripts/check-security-phase1.ts',
  'scripts/check-security-phase2.ts',
  'scripts/check-role-session.ts',
  'scripts/migrate-purge-passwords.ts',
  'scripts/migrate-kyc-and-public-profiles.ts',
  'lib/security/publicProfile.ts',
  'api/auth/reset-password.ts',
]);

function checkNoSecretWrites() {
  const offenders: string[] = [];
  for (const file of walk(root)) {
    const relative = path.relative(root, file).split(path.sep).join('/');
    if (SECRET_WRITE_ALLOWLIST.has(relative)) continue;
    const text = readFileSync(file, 'utf8');
    if (text.includes('credentialsHistory') || text.includes('idPhotoUrl') || text.includes('selfiePhotoUrl') || /password\s*:/.test(text)) {
      offenders.push(relative);
    }
  }
  assert(offenders.length === 0, `secret profile fields are still referenced in: ${offenders.join(', ')}`);

  const app = source('App.tsx');
  assert(!app.includes('updateCredentialsHistory'), 'credential history helper was removed');
  assert(app.includes('publicProfiles'), 'clients read the public directory');
  assert(app.includes("project: isAdminSession ? undefined : 'worker'"), 'non-admins do not subscribe to the full workers collection');
  assert(app.includes("project: isAdminSession ? undefined : 'user'"), 'non-admins do not subscribe to the full users collection');
  assert(app.includes('kycStoragePaths'), 'verification stores storage paths');

  const purge = source('scripts/migrate-purge-passwords.ts');
  assert(purge.includes("args.includes('--apply')"), 'password migration is not apply-by-default');
  assert(purge.includes('FieldValue.delete()'), 'password migration deletes the fields');
  assert(purge.includes('--revoke-tokens'), 'password migration documents token revocation');
  assert(purge.includes('firestoreDatabaseId()'), 'password migration uses the configured database id');
  assert(!purge.includes("password: '") && !purge.includes('password: "'), 'password migration does not write a password value');

  const kyc = source('scripts/migrate-kyc-and-public-profiles.ts');
  assert(kyc.includes("args.includes('--apply')"), 'KYC migration is not apply-by-default');
  assert(kyc.includes('firestoreDatabaseId()'), 'KYC migration uses the configured database id');
  assert(kyc.includes('publicProfiles'), 'KYC migration backfills the directory');
  assert(kyc.includes('FieldValue.delete()'), 'KYC migration deletes base64 fields');
}

function checkProjection() {
  const sourceProfile = {
    id: 'uid-1',
    name: 'Ana',
    email: 'ana@example.com',
    phone: '+59170000000',
    phoneNumber: { code: '+591', number: '70000000' },
    dni: '123',
    ci: '456',
    idNumber: '789',
    payoutDetails: { bank: 'secret' },
    paymentMethods: { bankAccount: '999' },
    idPhotoUrl: 'data:image/jpeg;base64,AAAA',
    selfiePhotoUrl: 'data:image/png;base64,BBBB',
    password: 'plaintext',
    credentialsHistory: [{ email: 'ana@example.com', password: 'old' }],
    fcmToken: 'push-token',
    activeSessionId: 'sess',
    kycStoragePaths: { id: 'kyc/uid-1/id.jpg' },
    kycSubmittedAt: '2026-01-01T00:00:00.000Z',
    address: 'Calle 10 #123',
    coordinates: { lat: 1, lng: 2 },
    location: 'Calle 10 #123, La Paz',
    companyTaxId: 'TAX',
    city: 'La Paz',
    country: 'bolivia',
    service: 'Plumber',
    jobTypes: ['Leak Repair'],
    bio: 'Arreglo cañerías',
    avatarUrl: 'https://example.com/avatar.jpg',
    rating: 4.5,
    reviews: [{ author: 'Luis', rating: 5, comment: 'Bien', date: '2026', email: 'hidden@example.com' }],
    verificationStatus: 'approved',
    certificates: ['https://example.com/portfolio.jpg', 'data:image/jpeg;base64,CCCC', 'https://example.com/kyc/secret.jpg'],
    avgJobCost: { amount: 80, currency: 'BOB' },
    availability: { Monday: { start: '09:00', end: '17:00' } },
    regions: ['Centro'],
    userType: 'worker',
  };

  const profile = toPublicProfile(sourceProfile, 'uid-1', 'worker');
  const serialized = JSON.stringify(profile);
  for (const key of PUBLIC_PROFILE_FORBIDDEN_KEYS) {
    assert(!(key in profile), `public profile still has ${key}`);
  }
  assert(!serialized.includes('ana@example.com'), 'email value was copied');
  assert(!serialized.includes('plaintext'), 'password value was copied');
  assert(!serialized.includes('70000000'), 'phone value was copied');
  assert(!serialized.includes('push-token'), 'fcm token was copied');
  assert(!serialized.includes('kyc/uid-1'), 'KYC path was copied');
  assert(!serialized.includes('hidden@example.com'), 'review email was copied');
  assert(!serialized.includes('data:image'), 'image bytes were copied');
  assert(profile.userType === 'worker', 'role is worker');
  assert(profile.name === 'Ana' && profile.city === 'La Paz', 'safe directory fields are kept');
  assert(profile.hourlyRate === 80 && profile.currency === 'BOB', 'pricing is public');
  assert(profile.reviewCount === 1 && profile.reviews[0].author === 'Luis', 'reviews are the public text only');
  assert(profile.verificationStatus === 'approved', 'verification status is public');
  assert(profile.portfolio?.length === 1 && profile.portfolio[0].startsWith('https://example.com/portfolio'), 'portfolio keeps ordinary https files');
  assert(publicCityStaysPrivate(), 'a street address is not published as a city');

  const plan = profileWritePlan('workers', 'uid-1', sourceProfile);
  assert(!('password' in plan.privateDoc) && !('idPhotoUrl' in plan.privateDoc), 'profile writes drop secrets');
  assert(!('email' in plan.publicDoc) && plan.publicDoc.userType === 'worker', 'directory write is the projection');
}

function publicCityStaysPrivate(): boolean {
  const profile = toPublicProfile({ name: 'Ana', location: 'Av. 6 de Agosto 123' }, 'uid-2', 'user');
  return profile.city === undefined && profile.userType === 'user';
}

function matchBlock(rules: string, header: string): string {
  const start = rules.indexOf(header);
  assert(start >= 0, `missing ${header} rule`);
  const open = rules.indexOf('{', start + header.length);
  let depth = 0;
  for (let i = open; i < rules.length; i += 1) {
    if (rules[i] === '{') depth += 1;
    else if (rules[i] === '}') {
      depth -= 1;
      if (depth === 0) return rules.slice(start, i + 1);
    }
  }
  throw new Error(`unclosed ${header} rule`);
}

function checkRules() {
  const firestore = source('firestore.rules');
  const users = matchBlock(firestore, 'match /users/{userId}');
  const workers = matchBlock(firestore, 'match /workers/{workerId}');
  const directory = matchBlock(firestore, 'match /publicProfiles/{uid}');
  assert(users.includes('allow read: if isOwner(userId) || isAdmin();'), 'users reads are owner or admin');
  assert(workers.includes('allow read: if isOwner(workerId) || isAdmin();'), 'workers reads are owner or admin');
  assert(!users.includes('allow read: if isAuthenticated();'), 'users are not readable by every signed-in account');
  assert(!workers.includes('allow read: if isAuthenticated();'), 'workers are not readable by every signed-in account');
  assert(directory.includes('allow read: if isAuthenticated();'), 'the directory is readable by signed-in users');
  assert(directory.includes('publicProfileSafe()'), 'directory writes are filtered');
  assert(firestore.includes('noPlaintextSecrets()'), 'profile writes reject plaintext secrets');
  assert(firestore.includes("request.auth.token.admin == true"), 'admin is still the custom claim');
  assert(!firestore.includes('alejandro.finochietti'), 'rules do not trust a hardcoded email');

  const storage = source('storage.rules');
  const kyc = matchBlock(storage, 'match /kyc/{uid}/{fileName}');
  assert(kyc.includes('request.auth.token.admin == true'), 'KYC reads require the admin claim');
  assert(!kyc.includes('allow read: if true'), 'KYC is not public');
  assert(kyc.includes('image/jpeg') && kyc.includes('image/png') && kyc.includes('image/webp'), 'KYC writes are images');
  assert(kyc.includes('5 * 1024 * 1024'), 'KYC writes are size capped');
  assert(kyc.includes('request.auth.uid == uid'), 'KYC writes are the owner only');
  assert(storage.includes('match /avatars/{userId}'), 'avatar uploads stay allowed');
  assert(storage.includes('match /chat_videos/{videoId}'), 'chat video uploads stay allowed');
  assert(storage.includes('match /portfolio/{userId}/{fileName}'), 'portfolio uploads have a public path');
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {} as Record<string, string | number>,
    body: undefined as unknown,
    setHeader(name: string, value: string | number) {
      this.headers[name] = value;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
}

function mockReq(partial: { method?: string; headers?: Record<string, string>; body?: unknown }) {
  return {
    method: partial.method || 'POST',
    headers: partial.headers || {},
    body: partial.body,
    query: {},
  };
}

async function checkKycEndpoint() {
  const tiny = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')}`;
  const parsed = parseKycDataUrl(tiny);
  assert(parsed.contentType === 'image/png' && parsed.bytes.length === 4, 'png data urls parse');
  let rejected = false;
  try {
    parseKycDataUrl('data:image/gif;base64,AAAA');
  } catch {
    rejected = true;
  }
  assert(rejected, 'gif is not an accepted KYC type');
  assert(isKycObjectPath('worker-1', 'kyc/worker-1/id.jpg'), 'own KYC path is accepted');
  assert(!isKycObjectPath('worker-1', 'kyc/worker-2/id.jpg'), 'another account path is rejected');
  assert(!isKycObjectPath('worker-1', 'avatars/worker-1'), 'non-KYC paths are rejected');

  const deps = {
    verifyIdToken: async (token: string) => {
      if (token === 'admin') return { uid: 'admin-1', admin: true };
      if (token === 'user') return { uid: 'user-1', admin: false };
      throw new Error('bad');
    },
    loadKycPaths: async (uid: string) => (
      uid === 'worker-1' ? { id: 'kyc/worker-1/id.jpg', selfie: 'kyc/worker-2/selfie.jpg' } : null
    ),
    signReadUrl: async (objectPath: string) => `https://signed.example/${objectPath}?exp=600`,
  };

  const missing = mockRes();
  await handleKycUrl(mockReq({ method: 'POST', body: { uid: 'worker-1', slot: 'id' } }) as never, missing as never, deps);
  assert(missing.statusCode === 401, 'KYC URL requires an ID token');

  const user = mockRes();
  await handleKycUrl(mockReq({
    method: 'POST',
    headers: { authorization: 'Bearer user' },
    body: { uid: 'worker-1', slot: 'id' },
  }) as never, user as never, deps);
  assert(user.statusCode === 403, 'KYC URL requires the admin claim');

  const ok = mockRes();
  await handleKycUrl(mockReq({
    method: 'POST',
    headers: { authorization: 'Bearer admin', origin: 'https://localhost' },
    body: { uid: 'worker-1', slot: 'id' },
  }) as never, ok as never, deps);
  assert(ok.statusCode === 200, 'admin receives a signed URL');
  const body = ok.body as { url?: string };
  assert(body.url?.includes('kyc/worker-1/id.jpg') && body.url.includes('exp=600'), 'the URL is the stored object');
  assert(ok.headers['Access-Control-Allow-Origin'] === 'https://localhost', 'KYC URL uses the same origin allowlist');

  const foreign = mockRes();
  await handleKycUrl(mockReq({
    method: 'POST',
    headers: { authorization: 'Bearer admin' },
    body: { uid: 'worker-1', slot: 'selfie' },
  }) as never, foreign as never, deps);
  assert(foreign.statusCode === 404, 'a stored path outside that uid is not signed');
}

async function main() {
  checkNoSecretWrites();
  checkProjection();
  checkRules();
  await checkKycEndpoint();
  console.log('security phase 2 checks passed');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
