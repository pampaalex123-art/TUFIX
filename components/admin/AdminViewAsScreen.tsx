import React from 'react';
import type { Invoice, JobRequest, User, Worker } from '../../types';
import UserDashboard from '../user/UserDashboard';
import WorkerDashboard from '../worker/WorkerDashboard';
import MyJobsScreen from '../user/MyJobsScreen';

interface AdminViewAsScreenProps {
  target: User | Worker;
  targetRole: 'user' | 'worker';
  workers: Worker[];
  jobs: JobRequest[];
  invoices: Invoice[];
  onBack: () => void;
  t: (key: string, replacements?: Record<string, string | number>) => string;
}

const AdminViewAsScreen: React.FC<AdminViewAsScreenProps> = ({
  target,
  targetRole,
  workers,
  jobs,
  invoices,
  onBack,
  t,
}) => {
  const readOnlyNotice = () => undefined;

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="sticky top-0 z-40 bg-amber-100 border-b border-amber-300 px-3 py-3">
        <p className="text-sm font-bold text-amber-950">{t('view as read only banner', { name: target.name || target.id })}</p>
        <p className="text-xs text-amber-900 mt-1">{t('view as read only detail')}</p>
        <button type="button" onClick={onBack} className="mt-2 text-sm font-semibold text-purple-700">
          {t('back_to_admin_dashboard')}
        </button>
      </div>
      <div className="pointer-events-none opacity-95 px-2 pb-8">
        {targetRole === 'user' ? (
          <>
            <UserDashboard
              workers={workers.filter((worker) => worker.verificationStatus === 'approved')}
              jobRequests={jobs.filter((job) => job.user?.id === target.id)}
              currentUserCountry={target.country}
              selectedCategory={null}
              onSelectCategory={readOnlyNotice}
              onSelectWorker={readOnlyNotice}
              t={t}
            />
            <MyJobsScreen
              jobRequests={jobs.filter((job) => job.user?.id === target.id)}
              invoices={invoices.filter((invoice) => invoice.userId === target.id)}
              workers={workers}
              userCountry={target.country === 'argentina' ? 'argentina' : 'bolivia'}
              onLeaveReview={readOnlyNotice}
              onCancelJob={readOnlyNotice}
              onBack={onBack}
              onPayInvoice={readOnlyNotice}
              onConfirmAndReleasePayment={readOnlyNotice}
              onRaiseDispute={readOnlyNotice}
              onViewDispute={readOnlyNotice}
              t={t}
            />
          </>
        ) : (
          <WorkerDashboard
            worker={target as Worker}
            jobRequests={jobs.filter((job) => job.workerId === target.id)}
            invoices={invoices.filter((invoice) => invoice.workerId === target.id)}
            onContactClient={readOnlyNotice}
            onEditProfile={readOnlyNotice}
            onSelectJob={readOnlyNotice}
            onRaiseDispute={readOnlyNotice}
            onViewDispute={readOnlyNotice}
            t={t}
          />
        )}
      </div>
    </div>
  );
};

export default AdminViewAsScreen;
