/**
 * Older worker and client documents can omit arrays that profile screens map over.
 * These checks render those screens with sparse documents and fail if a missing
 * field still throws, including the worker QR section added with the Bolivia flow.
 */
import React from 'react';
import { renderToString } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WorkerProfileEdit from '../components/worker/WorkerProfileEdit';
import WorkerProfile from '../components/user/WorkerProfile';
import UserProfileEdit from '../components/user/UserProfileEdit';
import ClientProfileForWorkerView from '../components/new/ClientProfileForWorkerView';
import WorkerProfileAdminView from '../components/admin/WorkerProfileAdminView';
import ClientProfileAdminView from '../components/admin/ClientProfileAdminView';
import WorkerDashboard from '../components/worker/WorkerDashboard';
import UserDashboard from '../components/user/UserDashboard';
import PaymentQrUpload from '../components/shared/PaymentQrUpload';
import { ToastProvider } from '../components/common/Toast';
import { asArray, normalizeUser, normalizeWorker } from '../utils/profileSafe';
import type { Invoice, User, Worker } from '../types';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative: string) => readFileSync(path.join(root, relative), 'utf8');
const t = (key: string) => key;

const sparseWorker = {
  id: 'worker-old',
  name: 'Old Worker',
  email: 'worker@example.com',
} as Worker;

const workerMissingService = {
  id: 'worker-old',
  name: 'Old Worker',
  email: 'worker@example.com',
  jobTypes: ['General Repairs'],
  regions: ['Downtown'],
  reviews: [],
  availability: { Monday: { start: '09:00', end: '17:00' } },
} as unknown as Worker;

const workerMissingArrays = {
  id: 'worker-old',
  name: 'Old Worker',
  email: 'worker@example.com',
  service: 'Handyman',
  paymentMethods: { qr: true },
} as unknown as Worker;

const sparseUser = {
  id: 'user-old',
  name: 'Old Client',
  email: 'client@example.com',
} as User;

const invoiceMissingItems = {
  id: 'inv1',
  workerId: 'worker-old',
  userId: 'user-old',
  jobId: 'job1',
  total: 10,
  currency: 'BOB',
  status: 'held',
  createdAt: '2026-01-01',
  subtotal: 10,
  platformFee: 0,
} as unknown as Invoice;

function render(label: string, node: React.ReactElement): string {
  try {
    return renderToString(node);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${label} crashed: ${message}`);
  }
}

function checkNormalizeHelpers() {
  const worker = normalizeWorker(sparseWorker);
  assert(Array.isArray(worker.jobTypes) && worker.jobTypes.length === 0, 'missing worker jobTypes become []');
  assert(Array.isArray(worker.regions) && worker.regions.length === 0, 'missing worker regions become []');
  assert(Array.isArray(worker.reviews) && worker.reviews.length === 0, 'missing worker reviews become []');
  assert(Array.isArray(worker.certificates) && worker.certificates.length === 0, 'missing worker certificates become []');
  assert(Array.isArray(worker.credentialsHistory) && worker.credentialsHistory.length === 0, 'missing worker credentialsHistory become []');
  assert(worker.availability && typeof worker.availability === 'object', 'missing worker availability becomes {}');
  assert(worker.rating === 0, 'missing worker rating becomes 0');

  const user = normalizeUser(sparseUser);
  assert(Array.isArray(user.reviews) && user.reviews.length === 0, 'missing client reviews become []');
  assert(Array.isArray(user.credentialsHistory) && user.credentialsHistory.length === 0, 'missing client credentialsHistory become []');
  assert(user.rating === 0, 'missing client rating becomes 0');
  assert(asArray(undefined).length === 0, 'asArray(undefined) is []');
}

function checkSourceGuards() {
  const edit = source('components/worker/WorkerProfileEdit.tsx');
  assert(edit.includes('JOB_TYPE_OPTIONS[formData.service] || []'), 'worker profile defaults missing specialty lists before map');
  assert(edit.includes('normalizeWorker(worker)'), 'worker profile normalizes the loaded document');
  assert(edit.includes('PaymentQrUpload'), 'worker profile still includes the QR upload section');
  assert(edit.includes('asArray<string>(formData.regions)'), 'worker profile maps regions only after defaulting');
  assert(source('components/shared/PaymentQrUpload.tsx').includes('(status.errors || []).map'), 'QR upload defaults missing validation errors');
  assert(source('App.tsx').includes('normalizeWorker(currentUser as Worker)'), 'worker profile route passes a normalized worker');
  assert(source('App.tsx').includes("knownWorker || participant.userType === 'worker'"), 'profile routing still recognizes workers whose documents omit service');
}

function checkWorkerOwnProfile() {
  const missingServiceHtml = render(
    'WorkerProfileEdit missing service',
    <ToastProvider>
      <WorkerProfileEdit worker={workerMissingService} onSave={() => {}} onBack={() => {}} t={t} language="es" />
    </ToastProvider>,
  );
  assert(missingServiceHtml.includes('Old Worker'), 'worker profile with no service still renders the name');

  const sparseHtml = render(
    'WorkerProfileEdit sparse worker',
    <ToastProvider>
      <WorkerProfileEdit worker={sparseWorker} onSave={() => {}} onBack={() => {}} t={t} language="es" />
    </ToastProvider>,
  );
  assert(sparseHtml.includes('Old Worker'), 'sparse worker profile still renders');

  const qrHtml = render(
    'WorkerProfileEdit missing arrays with QR enabled',
    <ToastProvider>
      <WorkerProfileEdit worker={workerMissingArrays} onSave={() => {}} onBack={() => {}} t={t} language="es" />
    </ToastProvider>,
  );
  assert(qrHtml.includes('qr upload title') || qrHtml.includes('qr choose image') || qrHtml.includes('qr method checkbox'), 'worker QR section renders when older documents omit arrays');
}

function checkPublicAndAdminProfiles() {
  const publicHtml = render(
    'WorkerProfile missing arrays',
    <WorkerProfile worker={sparseWorker} onBack={() => {}} onContact={() => {}} onBookNow={() => {}} t={t} />,
  );
  assert(publicHtml.includes('Old Worker'), 'public worker profile renders a sparse document');

  const adminWorkerHtml = render(
    'WorkerProfileAdminView missing arrays',
    <WorkerProfileAdminView
      worker={sparseWorker}
      jobs={[]}
      users={[]}
      messages={[]}
      invoices={[invoiceMissingItems]}
      onBack={() => {}}
      onViewConversation={() => {}}
      t={t}
    />,
  );
  assert(adminWorkerHtml.includes('Old Worker'), 'admin worker profile renders a sparse document');

  const clientOwnHtml = render(
    'UserProfileEdit sparse client',
    <ToastProvider>
      <UserProfileEdit user={sparseUser} onSave={() => {}} onBack={() => {}} t={t} />
    </ToastProvider>,
  );
  assert(clientOwnHtml.includes('Old Client'), 'client own profile renders a sparse document');

  const clientForWorkerHtml = render(
    'ClientProfileForWorkerView sparse client',
    <ClientProfileForWorkerView client={sparseUser} onBack={() => {}} t={t} />,
  );
  assert(clientForWorkerHtml.includes('Old Client'), 'client profile viewed by a worker renders a sparse document');

  const adminClientHtml = render(
    'ClientProfileAdminView missing arrays',
    <ClientProfileAdminView
      user={sparseUser}
      jobs={[]}
      workers={[]}
      messages={[]}
      invoices={[invoiceMissingItems]}
      onBack={() => {}}
      onViewConversation={() => {}}
      t={t}
    />,
  );
  assert(adminClientHtml.includes('Old Client'), 'admin client profile renders a sparse document');
}

function checkDashboards() {
  const workerDash = render(
    'WorkerDashboard sparse worker',
    <WorkerDashboard
      worker={sparseWorker}
      jobRequests={[]}
      invoices={[]}
      onContactClient={() => {}}
      onEditProfile={() => {}}
      onSelectJob={() => {}}
      onRaiseDispute={() => {}}
      onViewDispute={() => {}}
      t={t}
    />,
  );
  assert(workerDash.includes('welcome_back'), 'worker dashboard renders a sparse worker');

  const userDash = render(
    'UserDashboard worker missing arrays',
    <UserDashboard
      workers={[{ ...sparseWorker, verificationStatus: 'approved', avgJobCost: { amount: 100, currency: 'BOB' } }]}
      jobRequests={[]}
      selectedCategory={null}
      onSelectCategory={() => {}}
      onSelectWorker={() => {}}
      t={t}
    />,
  );
  assert(userDash.includes('Old Worker'), 'client dashboard lists a worker whose arrays are missing');

  const qr = render(
    'PaymentQrUpload empty existing record',
    <PaymentQrUpload t={t} existing={null} onValidated={() => {}} />,
  );
  assert(qr.includes('qr upload title'), 'QR upload renders without a saved QR');
}

function main() {
  checkNormalizeHelpers();
  checkSourceGuards();
  checkWorkerOwnProfile();
  checkPublicAndAdminProfiles();
  checkDashboards();
  console.log('check-profile-missing-fields: ok');
}

try {
  main();
  process.exit(0);
} catch (error) {
  console.error(error);
  process.exit(1);
}
