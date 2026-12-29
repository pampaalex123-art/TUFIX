import React from 'react';
import ReactDOM from 'react-dom/client';
import AdminDashboard from './components/admin/AdminDashboard';
import { ToastProvider } from './components/common/Toast';
import { DialogProvider } from './components/common/Dialog';
import { useTranslations } from './components/shared/LoginScreen';

const noop = () => {};

const AdminDashQa: React.FC = () => {
  const { t } = useTranslations();
  return (
    <div className="min-h-screen bg-slate-100 text-black p-4">
      <AdminDashboard
        users={[{ id: 'client-1', name: 'Cliente de prueba', email: 'cliente@example.test', location: 'La Paz' } as never]}
        workers={[{ id: 'worker-1', name: 'Trabajador de prueba', email: 'trabajador@example.test', verificationStatus: 'approved' } as never]}
        allJobs={[]}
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
        adminId="qa-admin"
      />
    </div>
  );
};

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Missing root');

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <ToastProvider>
      <DialogProvider>
        <AdminDashQa />
      </DialogProvider>
    </ToastProvider>
  </React.StrictMode>,
);
