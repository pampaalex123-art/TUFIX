/**
 * Single active session per account.
 *
 * Login writes a new `activeSessionId` on the profile document. Every signed-in
 * device listens to that document and signs out when the stored id is no longer
 * its own. The device that just signed in must ignore the id it replaced, and
 * any snapshot that arrives before its write lands. Otherwise that first
 * snapshot looks like "another device" and the new login kicks itself out.
 */

export type DeviceSessionDecision = 'keep' | 'sign_out' | 'wait';

export type SessionProfileCollection = 'users' | 'workers';

export function createDeviceSessionId(
  now: number = Date.now(),
  entropy: number = Math.random(),
): string {
  return `sess_${now}_${entropy.toString(36).substring(2)}`;
}

export function readRemoteSessionId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function readLocalSessionId(value: unknown): string | null {
  return readRemoteSessionId(value);
}

/**
 * Decide what a profile snapshot means for this device.
 *
 * `wait` means do not sign out: the claim is still in flight, or the snapshot
 * still shows the session this device just replaced.
 * `sign_out` means a newer login on another device owns the account.
 */
export function evaluateDeviceSession(input: {
  localSessionId: string | null | undefined;
  remoteSessionId: unknown;
  claimPending?: boolean;
  replacedSessionId?: string | null;
  hasConfirmedLocalSession?: boolean;
}): DeviceSessionDecision {
  const local = readLocalSessionId(input.localSessionId);
  const remote = readRemoteSessionId(input.remoteSessionId);
  if (!local) return 'keep';
  if (input.claimPending) return 'wait';
  if (!remote) return 'keep';
  if (remote === local) return 'keep';
  if (
    !input.hasConfirmedLocalSession
    && input.replacedSessionId
    && remote === input.replacedSessionId
  ) {
    return 'wait';
  }
  return 'sign_out';
}

/**
 * Dual-role accounts can sign in from either the client or worker form, and the
 * role picker later switches which profile document the app listens to. Write
 * the same session id to both documents when the second one exists, so a role
 * switch is not mistaken for a login on another device.
 */
export function sessionCollectionsForLogin(input: {
  accountKind: 'user' | 'worker';
  dualRole: boolean;
}): SessionProfileCollection[] {
  const primary: SessionProfileCollection = input.accountKind === 'worker' ? 'workers' : 'users';
  if (!input.dualRole) return [primary];
  const secondary: SessionProfileCollection = primary === 'users' ? 'workers' : 'users';
  return [primary, secondary];
}
