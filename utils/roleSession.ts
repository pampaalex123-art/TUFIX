/**
 * Session role for the dual-role admin account.
 *
 * Admin authority is the Firebase Auth custom claim `{ admin: true }`
 * (scripts/set-admin-claim.ts). The client must not write `userType: 'admin'`
 * to Firestore. Older profile documents may still contain that field; it is
 * not the role for this session. Writing it into the session before
 * ROLE_SELECTOR, or routing from it when a profile snapshot arrives, skips
 * the picker and pulls Client/Worker mode back to the admin dashboard.
 */

export const DUAL_ROLE_EMAIL = 'alejandro.finochietti@yahoo.com.ar';

export type ExplicitSessionRole = 'user' | 'worker' | 'admin';

export type SessionEntryScreen =
  | 'AUTH'
  | 'ROLE_SELECTOR'
  | 'USER_DASHBOARD'
  | 'WORKER_DASHBOARD'
  | 'ADMIN_DASHBOARD';

const SIGNED_OUT_HOLD_SCREENS = new Set([
  'PASSWORD_RECOVERY',
  'WORKER_VERIFICATION',
  'VERIFICATION_PENDING',
]);

export function isDualRoleAccount(email: string | null | undefined): boolean {
  return (email || '').trim().toLowerCase() === DUAL_ROLE_EMAIL;
}

export function dashboardScreenForRole(
  role: ExplicitSessionRole,
): 'USER_DASHBOARD' | 'WORKER_DASHBOARD' | 'ADMIN_DASHBOARD' {
  if (role === 'user') return 'USER_DASHBOARD';
  if (role === 'worker') return 'WORKER_DASHBOARD';
  return 'ADMIN_DASHBOARD';
}

/**
 * Role to persist at login.
 * Dual-role accounts get null until they pick on ROLE_SELECTOR.
 * Everyone else keeps the role they logged in as.
 */
export function sessionRoleForLogin(input: {
  accountKind: 'user' | 'worker';
  email?: string | null;
  profileUserType?: string | null;
}): ExplicitSessionRole | null {
  if (isDualRoleAccount(input.email)) return null;
  if (input.accountKind === 'worker') return 'worker';
  if (
    input.profileUserType === 'admin' ||
    input.profileUserType === 'worker' ||
    input.profileUserType === 'user'
  ) {
    return input.profileUserType;
  }
  return 'user';
}

/**
 * Profile snapshots refresh the account document. They do not choose a role.
 * `profileUserType` is accepted so the call site has to pass the Firestore
 * field through this function instead of copying it onto the session.
 */
export function sessionRoleAfterProfileSnapshot<T extends string | null>(
  sessionRole: T,
  profileUserType: string | null | undefined,
  email: string | null | undefined,
): T {
  void profileUserType;
  void email;
  return sessionRole;
}

function explicitRole(sessionRole: string | null | undefined): ExplicitSessionRole | null {
  if (sessionRole === 'user' || sessionRole === 'worker' || sessionRole === 'admin') return sessionRole;
  return null;
}

/**
 * Where the session effect should send the app.
 * `null` means the current screen stays.
 *
 * `profileUserType` is ignored on purpose. For the dual-role account it is
 * always `'admin'`, including while the picker is open and while the person
 * is in Client or Worker mode.
 */
export function nextScreenForSession(input: {
  hasUser: boolean;
  email?: string | null;
  sessionRole?: string | null;
  screen: string;
  profileUserType?: string | null;
  verificationStatus?: string | null;
}): SessionEntryScreen | 'VERIFICATION_PENDING' | null {
  void input.profileUserType;

  const role = explicitRole(input.sessionRole);

  if (input.hasUser && role) {
    // Leave ROLE_SELECTOR only when the person clicks a role.
    // A snapshot must not dismiss the picker.
    if (input.screen === 'ROLE_SELECTOR') return null;
    if (
      role === 'worker'
      && !isDualRoleAccount(input.email)
      && (input.verificationStatus === 'pending' || input.verificationStatus === 'declined')
    ) {
      if (input.screen === 'WORKER_VERIFICATION' || input.screen === 'VERIFICATION_PENDING') return null;
      return 'VERIFICATION_PENDING';
    }
    const home = dashboardScreenForRole(role);
    // A client or worker session must not remain on the admin dashboard.
    if (input.screen === 'ADMIN_DASHBOARD' && role !== 'admin') return home;
    if (role === 'admin' && (input.screen === 'USER_DASHBOARD' || input.screen === 'WORKER_DASHBOARD')) return home;
    // Stay on the current inner screen. A profile snapshot must not send the
    // person back to the dashboard from chat, jobs, or booking.
    if (input.screen !== 'AUTH') return null;
    return home;
  }

  // A stored role this effect does not recognize (for example 'company')
  // used to fall through without a redirect. Keep that.
  if (input.hasUser && input.sessionRole && !role) return null;

  // Logged in, no explicit role yet: the dual-role account waits on the picker.
  // Do not treat a missing role as a signed-out session, and do not infer admin.
  if (input.hasUser && isDualRoleAccount(input.email)) {
    if (SIGNED_OUT_HOLD_SCREENS.has(input.screen)) return null;
    return input.screen === 'ROLE_SELECTOR' ? null : 'ROLE_SELECTOR';
  }

  if (input.screen === 'AUTH' || SIGNED_OUT_HOLD_SCREENS.has(input.screen)) return null;
  return 'AUTH';
}
