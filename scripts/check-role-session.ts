/**
 * Dual-role admin login must land on ROLE_SELECTOR and stay there until the
 * person picks Admin, Client, or Worker. Firestore profile snapshots keep
 * userType 'admin' and must not override that choice or a later reload.
 */
import {
  DUAL_ROLE_EMAIL,
  dashboardScreenForRole,
  isDualRoleAccount,
  nextScreenForSession,
  sessionRoleAfterProfileSnapshot,
  sessionRoleForLogin,
} from '../utils/roleSession';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const ADMIN_PROFILE = 'admin';

function route(input: {
  hasUser: boolean;
  email?: string | null;
  sessionRole?: string | null;
  screen: string;
  profileUserType?: string | null;
  verificationStatus?: string | null;
}) {
  return nextScreenForSession(input);
}

function main() {
  assert(isDualRoleAccount(DUAL_ROLE_EMAIL), 'dual-role email is recognized');
  assert(isDualRoleAccount('  Alejandro.Finochietti@yahoo.com.ar  '), 'match is trimmed and case-insensitive');
  assert(!isDualRoleAccount('ana@example.com'), 'regular email is not dual-role');

  // --- Login ---
  const pending = sessionRoleForLogin({
    accountKind: 'user',
    email: DUAL_ROLE_EMAIL,
    profileUserType: ADMIN_PROFILE,
  });
  assert(pending === null, 'dual-role login does not persist admin before a choice');

  const loginScreen = route({
    hasUser: true,
    email: DUAL_ROLE_EMAIL,
    sessionRole: pending,
    screen: 'AUTH',
    profileUserType: ADMIN_PROFILE,
  });
  assert(loginScreen === 'ROLE_SELECTOR', 'dual-role login lands on ROLE_SELECTOR');

  const workerFormLogin = sessionRoleForLogin({
    accountKind: 'worker',
    email: DUAL_ROLE_EMAIL,
    profileUserType: 'worker',
  });
  assert(workerFormLogin === null, 'the same email on the worker form also waits for a choice');

  // Picker stays open when the profile listener delivers userType admin.
  const whilePicking = sessionRoleAfterProfileSnapshot(pending, ADMIN_PROFILE, DUAL_ROLE_EMAIL);
  assert(whilePicking === null, 'snapshot during the picker does not invent an admin session');
  assert(
    route({
      hasUser: true,
      email: DUAL_ROLE_EMAIL,
      sessionRole: whilePicking,
      screen: 'ROLE_SELECTOR',
      profileUserType: ADMIN_PROFILE,
    }) === null,
    'ROLE_SELECTOR stays up while the profile snapshot is applied',
  );
  assert(
    route({
      hasUser: true,
      email: DUAL_ROLE_EMAIL,
      sessionRole: null,
      screen: 'ADMIN_DASHBOARD',
      profileUserType: ADMIN_PROFILE,
    }) === 'ROLE_SELECTOR',
    'a profile-admin session with no explicit role is sent back to the picker',
  );

  // --- Explicit choices ---
  for (const role of ['admin', 'user', 'worker'] as const) {
    const home = dashboardScreenForRole(role);
    assert(
      route({
        hasUser: true,
        email: DUAL_ROLE_EMAIL,
        sessionRole: role,
        screen: 'ROLE_SELECTOR',
        profileUserType: ADMIN_PROFILE,
      }) === null,
      `click handler owns leaving the picker for ${role}; the effect must not race it`,
    );
    assert(
      route({
        hasUser: true,
        email: DUAL_ROLE_EMAIL,
        sessionRole: role,
        screen: 'AUTH',
        profileUserType: ADMIN_PROFILE,
      }) === home,
      `reload with explicit ${role} opens ${home}`,
    );
  }

  // Snapshot while Client or Worker must not bounce to the admin dashboard.
  const clientAfterSnapshot = sessionRoleAfterProfileSnapshot('user', ADMIN_PROFILE, DUAL_ROLE_EMAIL);
  assert(clientAfterSnapshot === 'user', 'client choice survives a profile snapshot');
  assert(
    route({
      hasUser: true,
      email: DUAL_ROLE_EMAIL,
      sessionRole: clientAfterSnapshot,
      screen: 'USER_DASHBOARD',
      profileUserType: ADMIN_PROFILE,
    }) === null,
    'client dashboard stays put when the profile snapshot says admin',
  );
  assert(
    route({
      hasUser: true,
      email: DUAL_ROLE_EMAIL,
      sessionRole: 'user',
      screen: 'MY_JOBS',
      profileUserType: ADMIN_PROFILE,
    }) === null,
    'a client session snapshot stays on the current screen, not admin',
  );
  assert(
    route({
      hasUser: true,
      email: DUAL_ROLE_EMAIL,
      sessionRole: 'user',
      screen: 'ADMIN_DASHBOARD',
      profileUserType: ADMIN_PROFILE,
    }) === 'USER_DASHBOARD',
    'profile admin cannot keep a client session on the admin dashboard',
  );

  const workerAfterSnapshot = sessionRoleAfterProfileSnapshot('worker', ADMIN_PROFILE, DUAL_ROLE_EMAIL);
  assert(workerAfterSnapshot === 'worker', 'worker choice survives a profile snapshot');
  assert(
    route({
      hasUser: true,
      email: DUAL_ROLE_EMAIL,
      sessionRole: workerAfterSnapshot,
      screen: 'WORKER_DASHBOARD',
      profileUserType: ADMIN_PROFILE,
    }) === null,
    'worker dashboard stays put when the profile snapshot says admin',
  );
  assert(
    route({
      hasUser: true,
      email: DUAL_ROLE_EMAIL,
      sessionRole: 'worker',
      screen: 'JOB_DETAILS',
      profileUserType: ADMIN_PROFILE,
    }) === null,
    'a worker session snapshot stays on the current screen, not admin',
  );

  // --- Reload before a choice ---
  assert(
    route({
      hasUser: true,
      email: DUAL_ROLE_EMAIL,
      sessionRole: null,
      screen: 'AUTH',
      profileUserType: ADMIN_PROFILE,
    }) === 'ROLE_SELECTOR',
    'reload with no explicit role returns to ROLE_SELECTOR',
  );

  // --- Switch role and logout ---
  const switched = sessionRoleAfterProfileSnapshot(null, ADMIN_PROFILE, DUAL_ROLE_EMAIL);
  assert(switched === null, 'clearing the session role stays cleared after a snapshot');
  assert(
    route({
      hasUser: true,
      email: DUAL_ROLE_EMAIL,
      sessionRole: switched,
      screen: 'USER_DASHBOARD',
      profileUserType: ADMIN_PROFILE,
    }) === 'ROLE_SELECTOR',
    'switching roles reopens the picker instead of forcing admin',
  );
  assert(
    route({
      hasUser: false,
      email: DUAL_ROLE_EMAIL,
      sessionRole: null,
      screen: 'ADMIN_DASHBOARD',
      profileUserType: ADMIN_PROFILE,
    }) === 'AUTH',
    'logout from the admin dashboard returns to auth',
  );
  assert(
    route({
      hasUser: false,
      email: DUAL_ROLE_EMAIL,
      sessionRole: null,
      screen: 'ROLE_SELECTOR',
    }) === 'AUTH',
    'logout from the picker returns to auth',
  );
  assert(
    route({
      hasUser: false,
      sessionRole: null,
      screen: 'AUTH',
    }) === null,
    'signed-out auth screen stays',
  );

  // --- Regular users are unchanged ---
  assert(
    sessionRoleForLogin({ accountKind: 'user', email: 'ana@example.com', profileUserType: 'user' }) === 'user',
    'regular client login stays a client session',
  );
  assert(
    sessionRoleForLogin({ accountKind: 'worker', email: 'pro@example.com', profileUserType: 'worker' }) === 'worker',
    'regular worker login stays a worker session',
  );
  assert(
    route({
      hasUser: true,
      email: 'ana@example.com',
      sessionRole: 'user',
      screen: 'AUTH',
      profileUserType: 'user',
    }) === 'USER_DASHBOARD',
    'regular client still opens the client dashboard',
  );
  assert(
    route({
      hasUser: true,
      email: 'ana@example.com',
      sessionRole: 'user',
      screen: 'MY_JOBS',
      profileUserType: 'user',
    }) === null,
    'regular client snapshot stays on the current inner screen',
  );
  assert(
    route({
      hasUser: true,
      email: 'pro@example.com',
      sessionRole: 'worker',
      screen: 'AUTH',
      profileUserType: 'worker',
    }) === 'WORKER_DASHBOARD',
    'regular worker still opens the worker dashboard',
  );
  assert(
    route({
      hasUser: true,
      email: 'pro@example.com',
      sessionRole: 'worker',
      screen: 'AUTH',
      profileUserType: 'worker',
      verificationStatus: 'pending',
    }) === 'VERIFICATION_PENDING',
    'a pending worker reload does not open the worker dashboard',
  );
  assert(
    route({
      hasUser: true,
      email: 'pro@example.com',
      sessionRole: 'worker',
      screen: 'WORKER_VERIFICATION',
      profileUserType: 'worker',
      verificationStatus: 'pending',
    }) === null,
    'a pending worker stays on the verification screen',
  );
  assert(
    route({
      hasUser: true,
      email: 'ana@example.com',
      sessionRole: null,
      screen: 'USER_DASHBOARD',
      profileUserType: 'user',
    }) === 'AUTH',
    'a regular account with no session role still returns to auth',
  );
  assert(
    route({ hasUser: false, sessionRole: null, screen: 'PASSWORD_RECOVERY' }) === null,
    'password recovery stays available while signed out',
  );
  assert(
    route({ hasUser: false, sessionRole: null, screen: 'WORKER_VERIFICATION' }) === null,
    'worker verification stays available while signed out',
  );
  assert(
    route({ hasUser: false, sessionRole: null, screen: 'VERIFICATION_PENDING' }) === null,
    'verification pending stays available while signed out',
  );
  assert(
    route({
      hasUser: true,
      email: 'ana@example.com',
      sessionRole: 'company',
      screen: 'AUTH',
    }) === null,
    'an unrecognized stored role is not forced to a dashboard',
  );

  console.log('dual-role session check passed');
}

main();
