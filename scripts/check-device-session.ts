/**
 * Two-device session handoff.
 *
 * The newest successful sign-in stays signed in. The previous device sees the
 * new activeSessionId and signs out. A stale first snapshot, a refresh, and a
 * dual-role switch must not kick the device that just claimed the session.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createDeviceSessionId,
  evaluateDeviceSession,
  sessionCollectionsForLogin,
} from '../utils/deviceSession';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

type ProfileCollection = 'users' | 'workers';

class MemoryAccountStore {
  docs = new Map<string, { activeSessionId?: string }>();

  key(collection: ProfileCollection, uid: string) {
    return `${collection}/${uid}`;
  }

  read(collection: ProfileCollection, uid: string): string | null {
    return this.docs.get(this.key(collection, uid))?.activeSessionId ?? null;
  }

  write(collection: ProfileCollection, uid: string, sessionId: string) {
    this.docs.set(this.key(collection, uid), { activeSessionId: sessionId });
  }

  ensure(collection: ProfileCollection, uid: string, sessionId?: string) {
    if (!this.docs.has(this.key(collection, uid))) {
      this.docs.set(this.key(collection, uid), sessionId ? { activeSessionId: sessionId } : {});
    }
  }
}

class MemoryDevice {
  localSessionId: string | null = null;
  claimPending = false;
  replacedSessionId: string | null = null;
  hasConfirmedLocalSession = false;
  signedIn = false;
  signedOutByRemote = false;
  collection: ProfileCollection = 'users';

  constructor(
    readonly name: string,
    readonly store: MemoryAccountStore,
    readonly uid: string,
  ) {}

  snapshot(remoteSessionId: string | null = this.store.read(this.collection, this.uid)) {
    if (!this.signedIn || !this.localSessionId) return;
    const decision = evaluateDeviceSession({
      localSessionId: this.localSessionId,
      remoteSessionId,
      claimPending: this.claimPending,
      replacedSessionId: this.replacedSessionId,
      hasConfirmedLocalSession: this.hasConfirmedLocalSession,
    });
    if (decision === 'sign_out') {
      this.signedIn = false;
      this.signedOutByRemote = true;
      this.localSessionId = null;
      this.claimPending = false;
      this.replacedSessionId = null;
      this.hasConfirmedLocalSession = false;
      return;
    }
    if (remoteSessionId && remoteSessionId === this.localSessionId) {
      this.hasConfirmedLocalSession = true;
      this.replacedSessionId = null;
    }
  }

  claim(accountKind: 'user' | 'worker', dualRole: boolean, nextSessionId: string) {
    const collections = sessionCollectionsForLogin({ accountKind, dualRole });
    this.collection = collections[0];
    const previous = this.store.read(this.collection, this.uid);
    this.localSessionId = nextSessionId;
    this.replacedSessionId = previous;
    this.hasConfirmedLocalSession = false;
    this.claimPending = true;
    this.signedIn = true;
    this.signedOutByRemote = false;
    // Listener can fire with the previous id before the write lands.
    this.snapshot(previous);
    for (const collection of collections) {
      if (collection !== collections[0] && !this.store.docs.has(this.store.key(collection, this.uid))) {
        continue;
      }
      this.store.ensure(collection, this.uid);
      this.store.write(collection, this.uid, nextSessionId);
    }
    this.claimPending = false;
    this.snapshot();
  }

  restore(localSessionId: string, collection: ProfileCollection) {
    this.localSessionId = localSessionId;
    this.collection = collection;
    this.claimPending = false;
    this.replacedSessionId = null;
    this.hasConfirmedLocalSession = false;
    this.signedIn = true;
    this.signedOutByRemote = false;
    this.snapshot();
  }

  switchRole(collection: ProfileCollection) {
    this.collection = collection;
    this.snapshot();
  }
}

function notifyAll(devices: MemoryDevice[]) {
  for (const device of devices) device.snapshot();
}

function checkPureDecisions() {
  assert(
    evaluateDeviceSession({
      localSessionId: 'sess_new',
      remoteSessionId: 'sess_old',
      claimPending: true,
    }) === 'wait',
    'a pending claim ignores the previous remote session id',
  );
  assert(
    evaluateDeviceSession({
      localSessionId: 'sess_new',
      remoteSessionId: 'sess_old',
      replacedSessionId: 'sess_old',
      hasConfirmedLocalSession: false,
    }) === 'wait',
    'the first snapshot after login may still show the session this device replaced',
  );
  assert(
    evaluateDeviceSession({
      localSessionId: 'sess_new',
      remoteSessionId: 'sess_new',
    }) === 'keep',
    'matching ids keep the session',
  );
  assert(
    evaluateDeviceSession({
      localSessionId: 'sess_old',
      remoteSessionId: 'sess_new',
      hasConfirmedLocalSession: true,
    }) === 'sign_out',
    'an older device signs out when a newer id is stored',
  );
  assert(
    evaluateDeviceSession({
      localSessionId: 'sess_old',
      remoteSessionId: 'sess_new',
    }) === 'sign_out',
    'a restored session signs out when the stored id belongs to another device',
  );
  assert(
    evaluateDeviceSession({
      localSessionId: 'sess_new',
      remoteSessionId: null,
    }) === 'keep',
    'a profile with no activeSessionId does not sign the device out',
  );
  assert(
    evaluateDeviceSession({
      localSessionId: 'sess_b',
      remoteSessionId: 'sess_c',
      replacedSessionId: 'sess_a',
      hasConfirmedLocalSession: true,
    }) === 'sign_out',
    'after this device has confirmed its own id, a later remote id signs it out',
  );
}

function checkTwoDeviceHandoff() {
  const store = new MemoryAccountStore();
  store.ensure('users', 'uid-1', 'sess_a');
  const deviceA = new MemoryDevice('A', store, 'uid-1');
  const deviceB = new MemoryDevice('B', store, 'uid-1');

  deviceA.restore('sess_a', 'users');
  assert(deviceA.signedIn && !deviceA.signedOutByRemote, 'device A restores its own session');

  deviceB.claim('user', false, 'sess_b');
  notifyAll([deviceA, deviceB]);

  assert(deviceB.signedIn && !deviceB.signedOutByRemote, 'the newest sign-in stays signed in');
  assert(deviceB.localSessionId === 'sess_b', 'device B keeps the session id it just wrote');
  assert(!deviceA.signedIn && deviceA.signedOutByRemote, 'the previous device signs out after the handoff');
  assert(store.read('users', 'uid-1') === 'sess_b', 'the account stores the newest session id');

  notifyAll([deviceA, deviceB]);
  assert(deviceB.signedIn && !deviceA.signedIn, 'the handoff does not flap when both listeners fire again');
}

function checkStaleSnapshotDoesNotKickNewLogin() {
  const store = new MemoryAccountStore();
  store.ensure('users', 'uid-2', 'sess_old');
  const deviceB = new MemoryDevice('B', store, 'uid-2');
  deviceB.claim('user', false, 'sess_new');
  assert(deviceB.signedIn, 'device B survives the stale snapshot taken before its write');

  // Cache can still deliver the replaced id after the claim flag drops.
  deviceB.hasConfirmedLocalSession = false;
  deviceB.replacedSessionId = 'sess_old';
  deviceB.snapshot('sess_old');
  assert(deviceB.signedIn && !deviceB.signedOutByRemote, 'a late stale snapshot of the replaced id does not kick the new login');

  deviceB.snapshot('sess_new');
  assert(deviceB.hasConfirmedLocalSession, 'seeing its own id confirms the claim');
}

function checkRefreshAndRelogin() {
  const store = new MemoryAccountStore();
  store.ensure('users', 'uid-3', 'sess_live');
  const device = new MemoryDevice('phone', store, 'uid-3');
  device.restore('sess_live', 'users');
  device.snapshot();
  assert(device.signedIn, 'refreshing the same browser keeps the matching session');

  device.claim('user', false, 'sess_relogin');
  device.snapshot();
  assert(device.signedIn && device.localSessionId === 'sess_relogin', 'signing in again on the same browser keeps the new session');
}

function checkDualRoleSwitch() {
  const store = new MemoryAccountStore();
  store.ensure('users', 'admin-1', 'sess_user_old');
  store.ensure('workers', 'admin-1', 'sess_worker_old');
  const laptop = new MemoryDevice('laptop', store, 'admin-1');
  laptop.restore('sess_user_old', 'users');

  const phone = new MemoryDevice('phone', store, 'admin-1');
  phone.claim('worker', true, 'sess_phone');
  laptop.snapshot();
  phone.snapshot();

  assert(phone.signedIn && !phone.signedOutByRemote, 'dual-role worker login stays signed in');
  assert(!laptop.signedIn && laptop.signedOutByRemote, 'the other device signs out even if it was listening on the users document');
  assert(store.read('users', 'admin-1') === 'sess_phone', 'dual-role login mirrors the session id onto users');
  assert(store.read('workers', 'admin-1') === 'sess_phone', 'dual-role login writes the session id onto workers');

  phone.switchRole('users');
  assert(phone.signedIn && !phone.signedOutByRemote, 'switching from worker to client does not look like another device');
  phone.switchRole('workers');
  assert(phone.signedIn && !phone.signedOutByRemote, 'switching back to worker keeps the same session');
}

function checkCollections() {
  assert(
    sessionCollectionsForLogin({ accountKind: 'user', dualRole: false }).join(',') === 'users',
    'a client login writes the users document',
  );
  assert(
    sessionCollectionsForLogin({ accountKind: 'worker', dualRole: false }).join(',') === 'workers',
    'a worker login writes the workers document',
  );
  assert(
    sessionCollectionsForLogin({ accountKind: 'worker', dualRole: true }).join(',') === 'workers,users',
    'a dual-role worker login writes workers first and mirrors users',
  );
}

function checkAppWiring() {
  const app = source('App.tsx');
  const index = source('index.tsx');
  assert(app.includes("from './utils/deviceSession'"), 'App.tsx imports the device session helper');
  assert(app.includes('evaluateDeviceSession'), 'the profile listener uses evaluateDeviceSession');
  assert(app.includes('sessionClaimPendingRef'), 'login marks the claim pending before the write lands');
  assert(app.includes('createDeviceSessionId'), 'login and signup create session ids through the helper');
  assert(app.includes('sessionCollectionsForLogin'), 'login writes the session id to the collections for that account');
  assert(app.includes('setCurrentSessionId(null)'), 'logout clears the stored session id');
  assert(
    app.includes("showAlert('Se ha iniciado sesión en otro dispositivo. Se cerrará la sesión actual.', 'Sesión Cerrada')"),
    'the other-device message still appears on the device that was replaced',
  );
  assert(index.includes("'activeSessionId_v5'"), 'the error boundary still clears the stored session id');
  assert(!app.includes('data.activeSessionId !== currentSessionId'), 'the listener no longer compares against a possibly stale React state value');
}

function main() {
  checkPureDecisions();
  checkTwoDeviceHandoff();
  checkStaleSnapshotDoesNotKickNewLogin();
  checkRefreshAndRelogin();
  checkDualRoleSwitch();
  checkCollections();
  checkAppWiring();
  const sample = createDeviceSessionId(1, 0.5);
  assert(sample.startsWith('sess_1_'), 'session ids stay in the existing sess_ prefix format');
  console.log('device session handoff check passed');
}

main();
