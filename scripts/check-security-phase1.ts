/**
 * Security phase 1 checks (C1, C2, C5, H3, H4, H5).
 * Runs without Firebase credentials: handlers are exercised with in-memory deps.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import resetPasswordHandler from '../api/auth/reset-password';
import { handleMercadoPagoAuthUrl } from '../api/mercadopago/auth-url';
import { handleMercadoPagoCallback } from '../api/mercadopago/callback';
import { handleSendOtp } from '../api/send-otp';
import { handleVerifyOtp } from '../api/verify-otp';
import { handleSendNotification } from '../api/notifications/send';
import { hasAdminClaim, nextAdminClaims } from '../lib/security/adminClaim';
import {
  MemoryOAuthStates,
  authorizeOAuthStart,
  buildOAuthState,
  createOAuthNonce,
  isOAuthNonce,
  oauthTokenWriteTarget,
} from '../lib/security/oauthState';
import {
  OTP_MAX_ATTEMPTS,
  OTP_MAX_SENDS,
  buildOtpChallenge,
  checkOtp,
  reserveOtpSend,
  validatePhone,
  type OtpChallenge,
  type RateWindow,
} from '../lib/security/otp';
import { decideNotification, jobSnapshotFromDoc } from '../lib/security/notifications';
import { isAllowedOrigin } from '../lib/http';
import { loginErrorKey } from '../utils/authErrors';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

function mockRes() {
  return {
    statusCode: 200,
    headers: {} as Record<string, string | number>,
    body: undefined as unknown,
    redirectUrl: '',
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
    redirect(url: string) {
      this.redirectUrl = url;
      return this;
    },
  };
}

function mockReq(partial: {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  query?: Record<string, string>;
}) {
  return {
    method: partial.method || 'POST',
    headers: partial.headers || {},
    body: partial.body,
    query: partial.query || {},
  };
}

async function checkPasswordReset() {
  const res = mockRes();
  await resetPasswordHandler(mockReq({ method: 'POST', body: { uid: 'victim', password: 'new', collectionName: 'users' } }) as never, res as never);
  assert(res.statusCode === 410, `reset-password must return 410, got ${res.statusCode}`);
  const body = JSON.stringify(res.body);
  assert(!body.includes('victim'), 'reset-password must not echo a uid');
  assert(res.headers['Access-Control-Allow-Origin'] !== '*', 'reset-password must not use wildcard CORS');

  const app = source('App.tsx');
  const recovery = source('components/new/PasswordRecoveryScreen.tsx');
  assert(!app.includes('handleSendRecoveryCode'), 'client recovery code sender was removed');
  assert(!app.includes('handleVerifyRecoveryCode'), 'client recovery code check was removed');
  assert(!app.includes('handleResetPassword'), 'client password reset handler was removed');
  assert(!app.includes('/api/auth/reset-password'), 'client no longer calls the reset API');
  assert(!app.includes("userType: isAdminEmail ? 'admin'"), 'signup no longer writes userType admin');
  assert(!app.includes("userType: 'admin' }"), 'login no longer patches userType admin');
  assert(recovery.includes('sendPasswordResetEmail'), 'recovery uses Firebase Auth email reset');
  assert(!recovery.includes('onVerifyCode'), 'recovery no longer verifies a local code');
  assert(!recovery.includes('Math.random'), 'recovery does not generate a code in the browser');
}

async function checkOAuth() {
  assert(!authorizeOAuthStart({ requestedHolding: true, isAdminClaim: false }).ok, 'holding account requires the admin claim');
  assert(authorizeOAuthStart({ requestedHolding: true, isAdminClaim: true }).ok, 'admin claim can start the holding flow');
  const workerStart = authorizeOAuthStart({ requestedHolding: false, isAdminClaim: false });
  assert(workerStart.ok && workerStart.isAdmin === false, 'worker flow does not set the admin flag');

  const nonce = createOAuthNonce();
  assert(isOAuthNonce(nonce) && nonce.length === 64, 'nonce is 32 bytes of hex');
  assert(oauthTokenWriteTarget({ uid: 'worker-1', isAdmin: false }).kind === 'worker', 'worker state writes the worker doc');
  assert(oauthTokenWriteTarget({ uid: 'admin-uid', isAdmin: false }).id === 'admin-uid', 'a false flag never selects the holding account');
  assert(oauthTokenWriteTarget({ uid: 'admin-uid', isAdmin: true }).kind === 'holding', 'only the stored flag selects the holding account');

  const states = new MemoryOAuthStates();
  const now = 1_000_000;
  const saved: { nonce?: string; record?: ReturnType<typeof buildOAuthState> } = {};
  const authRes = mockRes();
  await handleMercadoPagoAuthUrl(mockReq({
    method: 'GET',
    headers: { authorization: 'Bearer worker-token', origin: 'https://tufix.vercel.app' },
    query: { workerId: 'someone-else', isAdmin: 'false' },
  }) as never, authRes as never, {
    verifyIdToken: async () => ({ uid: 'worker-1', admin: false }),
    saveState: async (value, record) => {
      saved.nonce = value;
      saved.record = record;
      states.put(value, record);
    },
    now: () => now,
    randomNonce: () => nonce,
    clientId: 'mp-client',
    redirectUri: 'https://tufix.vercel.app/api/mercadopago/callback',
  });
  assert(authRes.statusCode === 200, 'authenticated worker can start OAuth');
  const authUrl = new URL((authRes.body as { url: string }).url);
  assert(authUrl.searchParams.get('state') === nonce, 'OAuth state is only the nonce');
  assert(!authUrl.search.includes('workerId'), 'OAuth state does not carry a worker id');
  assert(!authUrl.search.includes('admin'), 'OAuth state does not carry an admin flag');
  assert(saved.record?.uid === 'worker-1' && saved.record.isAdmin === false, 'nonce is bound to the token uid');
  assert(authRes.headers['Access-Control-Allow-Origin'] === 'https://tufix.vercel.app', 'known app origin is echoed');
  assert(authRes.headers['Access-Control-Allow-Credentials'] === undefined, 'CORS does not enable credentials');

  const holdingDenied = mockRes();
  let holdingSaved = false;
  await handleMercadoPagoAuthUrl(mockReq({
    method: 'GET',
    headers: { authorization: 'Bearer worker-token' },
    query: { isAdmin: 'true' },
  }) as never, holdingDenied as never, {
    verifyIdToken: async () => ({ uid: 'worker-1', admin: false }),
    saveState: async () => { holdingSaved = true; },
    now: () => now,
    randomNonce: () => nonce,
    clientId: 'mp-client',
    redirectUri: 'https://example.test/callback',
  });
  assert(holdingDenied.statusCode === 403 && !holdingSaved, 'non-admin holding-account attempt is rejected before a nonce is stored');

  const unauth = mockRes();
  await handleMercadoPagoAuthUrl(mockReq({ method: 'GET' }) as never, unauth as never, {
    verifyIdToken: async () => ({ uid: 'x' }),
    saveState: async () => undefined,
    now: () => now,
    randomNonce: () => nonce,
    clientId: 'mp-client',
    redirectUri: 'https://example.test/callback',
  });
  assert(unauth.statusCode === 401, 'auth-url requires a bearer token');

  const writes: string[] = [];
  const deps = {
    consume: (value: string, at: number) => states.consume(value, at),
    now: () => now + 1000,
    exchangeCode: async () => ({ accessToken: 'tok', refreshToken: 'ref', userId: 9, linkedAt: 't' }),
    writeHolding: async () => { writes.push('holding'); },
    writeWorker: async (uid: string) => { writes.push(`worker:${uid}`); },
    baseUrl: 'https://tufix.vercel.app',
  };

  const forged = mockRes();
  await handleMercadoPagoCallback(mockReq({ method: 'GET', query: { code: 'c', state: 'admin=true' } }) as never, forged as never, deps);
  assert(forged.redirectUrl.includes('mp_error=invalid_state'), 'forged state is rejected');
  assert(writes.length === 0, 'forged state writes no tokens');

  const missing = mockRes();
  await handleMercadoPagoCallback(mockReq({ method: 'GET', query: { code: 'c', state: createOAuthNonce() } }) as never, missing as never, deps);
  assert(missing.redirectUrl.includes('mp_error=invalid_state'), 'missing nonce is rejected');

  const ok = mockRes();
  await handleMercadoPagoCallback(mockReq({ method: 'GET', query: { code: 'c', state: nonce } }) as never, ok as never, deps);
  assert(ok.redirectUrl.includes('mp_success=worker'), 'valid nonce completes the worker link');
  assert(writes.join(',') === 'worker:worker-1', 'tokens are written only for the stored uid');

  const reused = mockRes();
  await handleMercadoPagoCallback(mockReq({ method: 'GET', query: { code: 'c', state: nonce } }) as never, reused as never, deps);
  assert(reused.redirectUrl.includes('mp_error=invalid_state'), 'reused nonce is rejected');
  assert(writes.join(',') === 'worker:worker-1', 'a reused nonce does not write again');

  const expiredNonce = createOAuthNonce();
  states.put(expiredNonce, buildOAuthState('worker-1', false, now - 11 * 60 * 1000));
  const expired = mockRes();
  await handleMercadoPagoCallback(mockReq({ method: 'GET', query: { code: 'c', state: expiredNonce } }) as never, expired as never, {
    ...deps,
    now: () => now,
  });
  assert(expired.redirectUrl.includes('mp_error=expired_state'), 'expired nonce is rejected');
  const expiredAgain = await states.consume(expiredNonce, now);
  assert(!expiredAgain.ok, 'expired nonce cannot be reused');

  const adminNonce = createOAuthNonce();
  states.put(adminNonce, buildOAuthState('admin-uid', true, now));
  const holding = mockRes();
  await handleMercadoPagoCallback(mockReq({ method: 'GET', query: { code: 'c', state: adminNonce } }) as never, holding as never, deps);
  assert(holding.redirectUrl.includes('mp_success=admin'), 'admin nonce links the holding account');
  assert(writes.includes('holding'), 'holding tokens are stored only for an admin nonce');
}

async function checkOtpFlow() {
  assert(!validatePhone('+541112223344', false).ok, 'Argentina numbers are rejected while the flag is off');
  assert(validatePhone('+54 11 1234 5678', true).ok, 'Argentina numbers are allowed when the flag is on');
  const bolivia = validatePhone('+591 7000 0000', false);
  assert(bolivia.ok && bolivia.ok && bolivia.e164 === '+59170000000', 'Bolivia numbers stay allowed');
  assert(!validatePhone('+1 202 555 0100', true).ok, 'other country codes are rejected');

  const rates = new Map<string, RateWindow>();
  const challenges = new Map<string, OtpChallenge>();
  let smsCode: string = '';
  const deps = {
    verifyIdToken: async (token: string) => {
      if (token === 'bad') throw new Error('bad');
      return { uid: token };
    },
    now: () => 5_000_000,
    argentinaEnabled: false,
    pepper: 'test-pepper',
    loadRate: async (key: string) => rates.get(key) ?? null,
    saveRate: async (key: string, window: RateWindow) => { rates.set(key, window); },
    saveChallenge: async (challenge: OtpChallenge) => { challenges.set(challenge.uid, challenge); },
    deleteChallenge: async (uid: string) => { challenges.delete(uid); },
    nextCode: () => '4821',
    sendSms: async (_to: string, code: string) => { smsCode = code; },
  };

  const unauth = mockRes();
  await handleSendOtp(mockReq({ method: 'POST', body: { phoneNumber: '+59170000000', code: '1111' } }) as never, unauth as never, deps);
  assert(unauth.statusCode === 401, 'send-otp rejects missing credentials');
  assert(smsCode === '', 'unauthenticated send does not create a code');

  const badToken = mockRes();
  await handleSendOtp(mockReq({
    method: 'POST',
    headers: { authorization: 'Bearer bad', origin: 'https://evil.example' },
    body: { phoneNumber: '+59170000000' },
  }) as never, badToken as never, deps);
  assert(badToken.statusCode === 401, 'send-otp rejects an invalid token');
  assert(badToken.headers['Access-Control-Allow-Origin'] === undefined, 'unknown origins are not reflected');
  assert(badToken.headers['Access-Control-Allow-Credentials'] === undefined, 'OTP CORS does not allow credentials');

  const sent = mockRes();
  await handleSendOtp(mockReq({
    method: 'POST',
    headers: { authorization: 'Bearer worker-1', origin: 'http://localhost:5173' },
    body: { phoneNumber: '+591 7000 0000', code: '9999' },
  }) as never, sent as never, deps);
  assert(sent.statusCode === 200, 'authenticated send succeeds');
  assert(String(smsCode) === '4821', 'the code is generated on the server');
  assert(!JSON.stringify(sent.body).includes('4821'), 'the HTTP response does not contain the code');
  assert(!JSON.stringify(sent.body).includes('9999'), 'a client-supplied code is ignored');
  const stored = challenges.get('worker-1');
  assert(stored && stored.codeHash !== '4821' && stored.phone === '+59170000000', 'only a hash of the code is stored');

  for (let i = 0; i < OTP_MAX_SENDS - 1; i += 1) {
    const again = mockRes();
    await handleSendOtp(mockReq({
      method: 'POST',
      headers: { authorization: 'Bearer worker-1' },
      body: { phoneNumber: '+59170000000' },
    }) as never, again as never, deps);
    assert(again.statusCode === 200, `send ${i + 2} inside the window should pass`);
  }
  const limited = mockRes();
  await handleSendOtp(mockReq({
    method: 'POST',
    headers: { authorization: 'Bearer worker-1' },
    body: { phoneNumber: '+59170000000' },
  }) as never, limited as never, deps);
  assert(limited.statusCode === 429, 'per-uid rate limit blocks another send');

  const otherUser = mockRes();
  await handleSendOtp(mockReq({
    method: 'POST',
    headers: { authorization: 'Bearer worker-2' },
    body: { phoneNumber: '+59170000000' },
  }) as never, otherUser as never, deps);
  assert(otherUser.statusCode === 429, 'per-phone rate limit blocks a different uid');

  const argentina = mockRes();
  await handleSendOtp(mockReq({
    method: 'POST',
    headers: { authorization: 'Bearer worker-3' },
    body: { phoneNumber: '+541112223333' },
  }) as never, argentina as never, deps);
  assert(argentina.statusCode === 400, 'disabled Argentina prefix is rejected');

  const storedForCheck = challenges.get('worker-1');
  assert(storedForCheck, 'a challenge was stored');
  const wrong = checkOtp(storedForCheck, '0000', 'test-pepper', 5_000_000);
  assert(wrong.status === 'mismatch', 'wrong code does not verify');
  const right = checkOtp(buildOtpChallenge('worker-1', '+59170000000', '4821', 'test-pepper', 5_000_000), '4821', 'test-pepper', 5_000_000);
  assert(right.status === 'ok', 'the server-side hash verifies the real code');

  const verifyDeps = {
    verifyIdToken: deps.verifyIdToken,
    now: () => 5_000_000,
    argentinaEnabled: false,
    pepper: 'test-pepper',
    loadChallenge: async (uid: string) => challenges.get(uid) ?? null,
    saveChallenge: async (challenge: OtpChallenge) => { challenges.set(challenge.uid, challenge); },
    deleteChallenge: async (uid: string) => { challenges.delete(uid); },
  };
  challenges.set('worker-1', buildOtpChallenge('worker-1', '+59170000000', '4821', 'test-pepper', 5_000_000));
  const noAuth = mockRes();
  await handleVerifyOtp(mockReq({ method: 'POST', body: { phoneNumber: '+59170000000', code: '4821' } }) as never, noAuth as never, verifyDeps);
  assert(noAuth.statusCode === 401, 'verify-otp rejects missing credentials');

  const verified = mockRes();
  await handleVerifyOtp(mockReq({
    method: 'POST',
    headers: { authorization: 'Bearer worker-1' },
    body: { phoneNumber: '+59170000000', code: '4821' },
  }) as never, verified as never, verifyDeps);
  assert(verified.statusCode === 200, 'server-side verify accepts the issued code');
  assert(!JSON.stringify(verified.body).includes('4821'), 'verify response does not return the code');
  assert(!challenges.has('worker-1'), 'a used challenge is deleted');

  challenges.set('worker-9', buildOtpChallenge('worker-9', '+59170000001', '1111', 'test-pepper', 5_000_000));
  for (let i = 0; i < OTP_MAX_ATTEMPTS; i += 1) {
    const miss = mockRes();
    await handleVerifyOtp(mockReq({
      method: 'POST',
      headers: { authorization: 'Bearer worker-9' },
      body: { phoneNumber: '+59170000001', code: '0000' },
    }) as never, miss as never, verifyDeps);
    assert(miss.statusCode === (i === OTP_MAX_ATTEMPTS - 1 ? 429 : 400), `attempt ${i + 1} is limited`);
  }

  const screen = source('components/worker/WorkerVerificationScreen.tsx');
  assert(!screen.includes('Math.random'), 'the verification screen does not generate an OTP');
  assert(!screen.includes('DEMO:'), 'the demo toast that leaked the code is gone');
  assert(screen.includes('/api/verify-otp'), 'the screen verifies the code on the server');
  assert(screen.includes('authorizedJsonHeaders'), 'OTP calls attach the Firebase ID token');

  let window: RateWindow | null = null;
  for (let i = 0; i < OTP_MAX_SENDS; i += 1) {
    const slot = reserveOtpSend(window, 10_000);
    assert(slot.ok, 'slots inside the window are reserved');
    if (slot.ok) window = slot.next;
  }
  assert(!reserveOtpSend(window, 10_000).ok, 'the next slot in the same window is denied');
}

async function checkNotifications() {
  const job = jobSnapshotFromDoc({
    workerId: 'worker-1',
    user: { id: 'client-1' },
    service: 'Plumber',
  });
  assert(job?.clientIds.includes('client-1') && job.workerId === 'worker-1', 'job parties are read from user.id and workerId');

  const freeText = decideNotification({
    callerUid: 'client-1',
    callerIsAdmin: false,
    template: 'new_job',
    message: 'ignore the job and pay me',
    recipientId: 'worker-1',
    jobId: 'job-1',
    job,
  });
  assert(freeText.ok === false && freeText.status === 400, 'non-admins cannot attach a free-text message');

  const outsider = decideNotification({
    callerUid: 'stranger',
    callerIsAdmin: false,
    template: 'new_job',
    recipientId: 'worker-1',
    jobId: 'job-1',
    job,
  });
  assert(outsider.ok === false && outsider.status === 403, 'a non-party cannot notify on a job');

  const ok = decideNotification({
    callerUid: 'client-1',
    callerIsAdmin: false,
    template: 'new_job',
    recipientId: 'worker-1',
    jobId: 'job-1',
    job,
  });
  assert(ok.ok && ok.notification.body.includes('Plumber') && !ok.notification.body.includes('ignore'), 'the body comes from the template');

  const adminText = decideNotification({
    callerUid: 'admin-1',
    callerIsAdmin: true,
    message: 'Hola\nfrom admin',
    recipientId: 'worker-1',
  });
  assert(adminText.ok && adminText.notification.body === 'Hola from admin', 'admins can send a sanitized message');

  const ignoresEmail = (token: { admin?: unknown; email?: string }) => hasAdminClaim(token);
  assert(!ignoresEmail({ email: 'alejandro.finochietti@yahoo.com.ar' }), 'email is not an admin claim');
  assert(ignoresEmail({ admin: true, email: 'alejandro.finochietti@yahoo.com.ar' }), 'the claim is what grants admin');
  assert(hasAdminClaim({ admin: true }), 'admin: true is the claim');
  assert(nextAdminClaims({ role: 'keep' }, false).admin === true, 'grant preserves other claims');
  assert(!('admin' in nextAdminClaims({ admin: true }, true)), 'revoke removes only the admin claim');

  const deps = {
    verifyIdToken: async (token: string) => {
      if (token === 'bad') throw new Error('bad');
      if (token === 'admin') return { uid: 'admin-1', admin: true };
      return { uid: 'client-1', admin: false };
    },
    loadJob: async () => job,
    loadInvoice: async () => null,
    recipientIsAdmin: async (uid: string) => uid === 'admin-1',
    loadCall: async () => null,
    saveNotification: async () => undefined,
    sendPush: async () => undefined,
    now: () => 42,
  };

  const unauth = mockRes();
  await handleSendNotification(mockReq({
    method: 'POST',
    body: { message: 'hello', userId: 'worker-1', type: 'status_update' },
  }) as never, unauth as never, deps);
  assert(unauth.statusCode === 401, 'notifications reject unauthenticated calls');

  const rejected = mockRes();
  await handleSendNotification(mockReq({
    method: 'POST',
    headers: { authorization: 'Bearer client' },
    body: { template: 'new_job', message: 'pay me', recipientId: 'worker-1', jobId: 'job-1' },
  }) as never, rejected as never, deps);
  assert(rejected.statusCode === 400, 'the endpoint rejects non-admin free-text messages');

  const accepted = mockRes();
  await handleSendNotification(mockReq({
    method: 'POST',
    headers: { authorization: 'Bearer client', origin: 'https://localhost' },
    body: { template: 'new_job', recipientId: 'worker-1', jobId: 'job-1' },
  }) as never, accepted as never, deps);
  assert(accepted.statusCode === 200, 'a party can send a template notification');
  assert(accepted.headers['Access-Control-Allow-Origin'] === 'https://localhost', 'capacitor origin is allowed');

  const rules = source('firestore.rules');
  assert(rules.includes('request.auth.token.admin == true'), 'rules admin check is the custom claim');
  assert(!rules.includes("userType == 'admin'"), 'rules do not treat userType as admin');
  assert(!rules.includes('alejandro.finochietti'), 'rules do not trust a hardcoded email');
  assert(rules.includes('raisedById'), 'dispute rules recognize raisedById');
  assert(rules.includes('userId'), 'invoice and notification rules recognize userId');
  assert(rules.includes('oauthStates') && rules.includes('otpChallenges'), 'server-only collections are closed to clients');

  const payout = source('api/admin/approve-payout.ts') + source('lib/payments/payout.ts');
  const deleteUser = source('api/admin/delete-user.ts');
  assert(!payout.includes('adminEmails') && !deleteUser.includes('adminEmails'), 'admin routes no longer keep an email allowlist');
  assert(payout.includes('hasAdminClaim') && deleteUser.includes('hasAdminClaim'), 'admin routes check the custom claim');
  assert(payout.includes('getAdminDb') && deleteUser.includes('getAdminDb'), 'updated admin routes use the named Firestore database');
  assert(source('lib/firebaseAdmin.ts').includes('FIREBASE_DATABASE_ID'), 'database id stays configurable');

  const screen = source('components/worker/MercadoPagoConnect.tsx');
  assert(screen.includes('authorizedJsonHeaders'), 'Mercado Pago connect sends the ID token');
  assert(isAllowedOrigin('https://evil.example') === false, 'arbitrary origins stay blocked');

  const login = source('components/shared/LoginScreen.tsx');
  assert(login.includes('"incorrect email or password": "Incorrect email or password"'), 'EN login keeps a generic credential error');
  assert(login.includes('"incorrect email or password": "Correo o contraseña incorrectos"'), 'ES login keeps a generic credential error');
  assert(loginErrorKey({ code: 'auth/invalid-credential' }) === 'incorrect email or password', 'invalid-credential stays generic');
  assert(loginErrorKey({ code: 'auth/wrong-password' }) === 'incorrect email or password', 'wrong-password stays generic');
  assert(loginErrorKey({ code: 'auth/user-not-found' }) === 'incorrect email or password', 'user-not-found stays generic');
  assert(loginErrorKey({ code: 'auth/invalid-email' }) === 'invalid email address', 'invalid email is mapped');
  assert(loginErrorKey({ code: 'auth/too-many-requests' }) === 'too many login attempts', 'rate-limited login is mapped');
  assert(loginErrorKey({ code: 'auth/user-disabled' }) === 'account disabled', 'disabled accounts are mapped');
  assert(loginErrorKey({ code: 'auth/network-request-failed' }) === 'network login error', 'network login failures are mapped');
  assert(source('App.tsx').includes('loginErrorKey'), 'login handler maps Firebase auth codes');

  const vercel = source('vercel.json');
  assert(vercel.includes('/api/support/reply'), 'support reply rewrite is preserved');
  assert(vercel.includes('/api/payments/escrow'), 'escrow rewrite is preserved');
  assert(vercel.includes('/api/mercadopago/webhook'), 'mercado pago webhook rewrite is preserved');
  assert(vercel.includes('"destination": "/index.html"'), 'SPA fallback rewrite is preserved');
  assert(vercel.includes('X-Content-Type-Options') && vercel.includes('nosniff'), 'nosniff header is set');
  assert(vercel.includes('Referrer-Policy') && vercel.includes('strict-origin-when-cross-origin'), 'referrer policy is set');
  assert(vercel.includes('X-Frame-Options') && vercel.includes('SAMEORIGIN'), 'framing is limited to the same origin');
  assert(vercel.includes('camera=(self)') && vercel.includes('microphone=(self)') && vercel.includes('geolocation=(self)') && vercel.includes('payment=(self)'), 'camera, mic, geo, and payment stay allowed for self');
  assert(!vercel.includes('Content-Security-Policy'), 'a blocking CSP is not enabled yet');
}

async function main() {
  await checkPasswordReset();
  await checkOAuth();
  await checkOtpFlow();
  await checkNotifications();
  console.log('security phase 1 checks passed');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
