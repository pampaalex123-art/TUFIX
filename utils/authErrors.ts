const AUTH_CODE_PATTERN = /auth\/[a-z0-9-]+/i;

const GENERIC_CREDENTIAL_CODES = new Set([
  'auth/invalid-credential',
  'auth/invalid-login-credentials',
  'auth/wrong-password',
  'auth/user-not-found',
  'auth/missing-password',
]);

export function firebaseAuthCode(error: unknown): string {
  if (typeof error === 'object' && error && 'code' in error) {
    const code = (error as { code: unknown }).code;
    if (typeof code === 'string' && code) return code;
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  const match = message.match(AUTH_CODE_PATTERN);
  return match ? match[0].toLowerCase() : '';
}

/** Translation key for a login failure. Credential failures stay generic so the UI never reveals whether an email exists. */
export function loginErrorKey(error: unknown): string {
  const code = firebaseAuthCode(error);
  if (GENERIC_CREDENTIAL_CODES.has(code)) return 'incorrect email or password';
  switch (code) {
    case 'auth/invalid-email':
      return 'invalid email address';
    case 'auth/too-many-requests':
      return 'too many login attempts';
    case 'auth/user-disabled':
      return 'account disabled';
    case 'auth/network-request-failed':
      return 'network login error';
    default:
      return 'login failed';
  }
}
