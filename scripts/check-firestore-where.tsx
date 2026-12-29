/**
 * Proves a partial currentUser (missing id, or optional fields undefined) never
 * reaches Firestore where() — the call that crashes the root ErrorBoundary with
 * "Unsupported field value: undefined" while the dashboards are opening.
 */
import React from 'react';
import { renderToString } from 'react-dom/server';
import { initializeApp } from 'firebase/app';
import { collection, doc, getFirestore, query, where } from 'firebase/firestore';
import UserDashboard from '../components/user/UserDashboard';
import WorkerDashboard from '../components/worker/WorkerDashboard';
import AdminDashboard from '../components/admin/AdminDashboard';
import {
  documentIdOrNull,
  buildFilteredQuery,
  filtersForSession,
  isUsableWhereValue,
  planEqualityQuery,
  runSessionDataEffects,
  safeWhere,
  withDocumentId,
} from '../utils/firestoreSafe';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const t = (key: string) => key;

const partialSessions: { label: string; userType: string | null; user: Record<string, unknown> | null }[] = [
  { label: 'signed-out', userType: null, user: null },
  { label: 'restored without id', userType: 'user', user: { email: 'ana@example.com', name: 'Ana', country: undefined } },
  { label: 'id explicitly undefined', userType: 'worker', user: { id: undefined, email: 'pro@example.com', name: 'Pro' } },
  { label: 'blank id', userType: 'user', user: { id: '   ', email: 'ana@example.com' } },
  { label: 'admin without id', userType: 'admin', user: { email: 'admin@example.com', id: undefined } },
];

const firebaseApp = initializeApp({
  apiKey: 'test',
  projectId: 'tufix-where-guard-check',
  appId: '1:1:web:where-guard',
});
const firestore = getFirestore(firebaseApp);

function assertSdkRejectsUndefined() {
  let message = '';
  try {
    query(collection(firestore, 'messages'), where('receiverId', '==', undefined as never));
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  assert(
    message.includes('Function where() called with invalid data') && message.includes('Unsupported field value: undefined'),
    `expected the Firestore SDK to reject where(undefined), got: ${message || 'no throw'}`,
  );

  let docMessage = '';
  try {
    doc(firestore, 'users', undefined as never);
  } catch (error) {
    docMessage = error instanceof Error ? error.message : String(error);
  }
  assert(docMessage.length > 0, 'expected doc(undefined) to throw');

  let inMessage = '';
  try {
    query(collection(firestore, 'users'), where('country', 'in', []));
  } catch (error) {
    inMessage = error instanceof Error ? error.message : String(error);
  }
  assert(inMessage.length > 0, 'expected an empty in-filter to throw');
}

function assertPartialSessionsSkipWhere() {
  for (const session of partialSessions) {
    const userId = session.user ? session.user.id : undefined;
    const outcome = runSessionDataEffects(
      session.userType,
      userId,
      (name) => collection(firestore, name),
    );

    if (session.userType === 'admin') {
      assert(outcome.messages === 'none', `${session.label}: admin queries stay unfiltered`);
      assert(outcome.incomingCall === 'skip', `${session.label}: incoming call needs an id`);
    } else {
      for (const name of ['notifications', 'messages', 'invoices', 'transactions', 'disputes', 'disputeSettlements', 'incomingCall']) {
        assert(outcome[name] === 'skip', `${session.label}: ${name} should skip, got ${outcome[name]}`);
      }
    }

  }

  // The shape that used to crash: a truthy array of undefined ids still reached where().
  const legacyValue = [undefined, undefined, undefined];
  const legacy = planEqualityQuery(['senderId', 'receiverId', 'callerId'], legacyValue, 'or');
  assert(legacy.action === 'skip', 'legacy [undefined, undefined, undefined] filter must skip');
  assert(
    buildFilteredQuery(collection(firestore, 'messages'), ['senderId', 'receiverId', 'callerId'], legacyValue, 'or') === null,
    'query builder must not call where() for an array of undefined ids',
  );
}

function assertReadyIdQueries() {
  const restored = withDocumentId(
    { name: 'Ana', email: 'ana@example.com', country: undefined, id: undefined },
    'uid-from-doc',
  );
  assert(restored?.id === 'uid-from-doc', 'missing id is filled from the Firestore document id');

  const outcome = runSessionDataEffects('user', restored?.id, (name) => collection(firestore, name));
  for (const name of ['notifications', 'messages', 'invoices', 'transactions', 'disputes', 'disputeSettlements', 'incomingCall']) {
    assert(outcome[name] === 'apply', `ready user: ${name} should query, got ${outcome[name]}`);
  }

  const worker = runSessionDataEffects('worker', 'worker-1', (name) => collection(firestore, name));
  const workerInvoices = filtersForSession('worker', 'worker-1').invoices;
  assert(workerInvoices.field === 'workerId', 'worker invoices filter on workerId');
  assert(worker.invoices === 'apply', 'worker invoices query when id is present');
}

function assertMultiValueOperators() {
  assert(safeWhere('country', 'in', []) === null, 'empty in-array must not call where()');
  assert(safeWhere('country', 'in', [undefined]) === null, 'in-array containing undefined must not call where()');
  assert(safeWhere('country', 'not-in', undefined) === null, 'not-in undefined must not call where()');
  assert(safeWhere('tags', 'array-contains', undefined) === null, 'array-contains undefined must not call where()');
  assert(safeWhere('tags', 'array-contains-any', []) === null, 'empty array-contains-any must not call where()');
  assert(isUsableWhereValue('==', undefined) === false, 'undefined is not a usable equality value');
  assert(safeWhere('userId', '==', 'uid-1') !== null, 'a real id is still queryable');
  assert(documentIdOrNull(undefined) === null, 'doc() must not be called with undefined');
  assert(documentIdOrNull('') === null, 'doc() must not be called with an empty id');
}

function renderDashboards(currentUser: { id?: string; name?: string; email?: string; country?: string }) {
  const noop = () => {};
  const partialWorker = {
    id: currentUser.id,
    name: currentUser.name || 'Worker',
    email: currentUser.email,
    avatarUrl: '',
    rating: 0,
    reviews: [],
    bio: '',
    service: 'Handyman',
    availability: {},
    location: '',
    regions: [],
    jobTypes: [],
    verificationStatus: 'approved',
    avgJobCost: { amount: 10, currency: 'USD' },
    country: currentUser.country,
  };
  const partialJob = {
    id: 'job-1',
    user: { id: currentUser.id, name: currentUser.name, avatarUrl: '' },
    workerId: currentUser.id,
    status: 'pending',
    date: '2026-01-15',
    location: '',
  };

  const userHtml = renderToString(
    <UserDashboard
      workers={[partialWorker as never]}
      jobRequests={[partialJob as never]}
      currentUserCountry={currentUser.country}
      selectedCategory={null}
      onSelectCategory={noop}
      onSelectWorker={noop}
      t={t}
    />,
  );
  const workerHtml = renderToString(
    <WorkerDashboard
      worker={partialWorker as never}
      jobRequests={[partialJob as never]}
      invoices={[]}
      onContactClient={noop}
      onEditProfile={noop}
      onSelectJob={noop}
      onRaiseDispute={noop}
      onViewDispute={noop}
      t={t}
    />,
  );
  const adminHtml = renderToString(
    <AdminDashboard
      users={[{ id: currentUser.id, name: currentUser.name, email: currentUser.email, location: '' } as never]}
      workers={[partialWorker as never]}
      allJobs={[partialJob as never]}
      transactions={[]}
      disputes={[]}
      notifications={[]}
      messages={[]}
      invoices={[]}
      pendingVerifications={[]}
      onSelectUser={noop}
      onDeleteUser={noop}
      onSelectWorker={noop}
      onDeleteWorker={noop}
      onSelectDispute={noop}
      onSelectSupportConversation={noop}
      onMarkMessagesRead={noop}
      onSelectVerification={noop}
      onEditTerms={noop}
      onClearAllData={noop}
      t={t}
      adminId={currentUser.id as string}
    />,
  );

  assert(userHtml.includes('Worker') || userHtml.length > 0, 'user dashboard rendered');
  assert(workerHtml.length > 0, 'worker dashboard rendered');
  assert(adminHtml.length > 0, 'admin dashboard rendered');
}

function main() {
  assertSdkRejectsUndefined();
  assertPartialSessionsSkipWhere();
  assertReadyIdQueries();
  assertMultiValueOperators();

  renderDashboards({ id: undefined, name: 'Ana', email: 'ana@example.com', country: undefined });
  renderDashboards({ name: 'Ana', email: 'ana@example.com' });
  renderDashboards({ id: 'uid-1', name: 'Ana', email: 'ana@example.com', country: 'bolivia' });

  // Rendering the dashboards does not subscribe; the effects that do are the ones above.
  // Re-run them after the renders to confirm nothing about rendering reintroduced where(undefined).
  const afterRender = runSessionDataEffects('user', undefined, (name) => collection(firestore, name));
  assert(afterRender.messages === 'skip', 'post-render user effect still skips a missing id');

  console.log('firestore where() guard check passed');
}

main();
