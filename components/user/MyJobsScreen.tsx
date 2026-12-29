import React, { useState } from 'react';
import { JobRequest, Invoice, Coordinates, Worker } from '../../types';
import PaymentModal from '../shared/PaymentModal';
import BoliviaPaymentModal from '../shared/BoliviaPaymentModal';
import ConfirmAndPayModal from '../new/ConfirmAndPayModal';
import JobProgressSidebar from '../new/JobProgressSidebar';
import LocationDisplay from '../shared/LocationDisplay';
import { Star } from 'lucide-react';
import { appLocale } from '../../utils/time';
import { useDialog } from '../common/Dialog';
import { canOpenDispute } from '../../lib/payments/disputeWindow';


interface MyJobsScreenProps {
  jobRequests: JobRequest[];
  invoices: Invoice[];
  workers?: Worker[];
  userCountry?: 'bolivia' | 'argentina';
  onLeaveReview: (job: JobRequest) => void;
  onCancelJob: (jobId: string, reason: string) => void;
  onBack: () => void;
  onPayInvoice: (invoiceId: string) => void;
  onConfirmAndReleasePayment: (jobId: string) => void;
  onRaiseDispute: (job: JobRequest) => void;
  onViewDispute: (disputeId: string) => void;
  onUpdateJobLocation?: (jobId: string, location: string, coordinates: Coordinates) => Promise<void>;
  t: (key: string, replacements?: Record<string, string | number>) => string;
}

const MyJobsScreen: React.FC<MyJobsScreenProps> = ({ jobRequests, invoices, workers = [], userCountry, onLeaveReview, onCancelJob, onBack, onPayInvoice, onConfirmAndReleasePayment, onRaiseDispute, onViewDispute, onUpdateJobLocation, t }) => {
  const { showPrompt } = useDialog();
  const [isPaymentModalOpen, setPaymentModalOpen] = useState(false);
  const [isConfirmModalOpen, setConfirmModalOpen] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [selectedJob, setSelectedJob] = useState<JobRequest | null>(null);

  const invoiceMap = new Map<string, Invoice>((invoices ?? []).map(inv => [inv.jobId, inv]));
  
  const handlePay = (invoice: Invoice) => {
    setSelectedInvoice(invoice);
    setPaymentModalOpen(true);
  };
  
  const handleConfirmCompletion = (job: JobRequest) => {
      setSelectedJob(job);
      setConfirmModalOpen(true);
  };

  const [showPastJobs, setShowPastJobs] = React.useState(false);
  const [pastJobsCount, setPastJobsCount] = React.useState(5);
  const [showFilter, setShowFilter] = React.useState(false);
  const [filterName, setFilterName] = React.useState('');
  const [filterDate, setFilterDate] = React.useState('');
  const [filterLocation, setFilterLocation] = React.useState('');

  // Newest first
  const allSorted = [...jobRequests].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const finalStatuses = ['completed', 'cancelled', 'canceled', 'declined'];
  const activeJobs = allSorted.filter(j => !finalStatuses.includes(j.status));
  const pastJobs   = allSorted.filter(j =>  finalStatuses.includes(j.status));

  const hasFilters = filterName.trim() || filterDate || filterLocation.trim();

  const applyFilters = (jobs: JobRequest[]) => jobs.filter(j => {
    const w = workers.find(w => w.id === j.workerId);
    if (filterName.trim() && !(w?.name || '').toLowerCase().includes(filterName.toLowerCase())) return false;
    if (filterDate && j.date !== filterDate) return false;
    if (filterLocation.trim() && !(j.location || j.user?.location || '').toLowerCase().includes(filterLocation.toLowerCase())) return false;
    return true;
  });

  const filteredActive = applyFilters(activeJobs);
  const filteredPast   = applyFilters(pastJobs);
  const sortedJobs = showPastJobs ? filteredPast.slice(0, pastJobsCount) : filteredActive;

  return (
    <>
      <div className="container mx-auto max-w-5xl">
        <h1 className="text-3xl font-bold text-black mb-6">{t('my jobs')}</h1>
        {/* Tabs + Filter */}
        <div className="flex items-center gap-2 mb-3">
          <button
            onClick={() => setShowPastJobs(false)}
            className={`flex-1 py-2 px-2 rounded-lg font-semibold text-xs sm:text-sm whitespace-nowrap transition ${!showPastJobs ? 'bg-purple-600 text-white shadow' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
          >
            <span className="sm:hidden">{t('active jobs short')} ({filteredActive.length})</span>
            <span className="hidden sm:inline">{t('active jobs')} ({filteredActive.length})</span>
          </button>
          <button
            onClick={() => setShowPastJobs(true)}
            className={`flex-1 py-2 px-2 rounded-lg font-semibold text-xs sm:text-sm whitespace-nowrap transition ${showPastJobs ? 'bg-purple-600 text-white shadow' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
          >
            <span className="sm:hidden">{t('history tab short')} ({filteredPast.length})</span>
            <span className="hidden sm:inline">{t('history tab')} ({filteredPast.length})</span>
          </button>
          <button
            onClick={() => setShowFilter(f => !f)}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold text-sm border transition flex-shrink-0 ${
              showFilter || hasFilters ? 'bg-purple-600 text-white border-purple-600' : 'bg-white text-slate-600 border-slate-200 hover:border-purple-300'
            }`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2a1 1 0 01-.293.707L13 13.414V19a1 1 0 01-.553.894l-4 2A1 1 0 017 21v-7.586L3.293 6.707A1 1 0 013 6V4z" />
            </svg>
            {hasFilters ? t('filters active') : t('filter jobs')}
          </button>
        </div>

        {/* Filter panel */}
        {showFilter && (
          <div className="mb-4 p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">{t('worker name filter')}</label>
                <input
                  type="text" value={filterName}
                  onChange={e => setFilterName(e.target.value)}
                  placeholder={t('search by name')}
                  className="w-full p-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-purple-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">{t('job date filter')}</label>
                <input
                  type="date" value={filterDate}
                  onChange={e => setFilterDate(e.target.value)}
                  className="w-full p-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-purple-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">{t('location filter')}</label>
                <input
                  type="text" value={filterLocation}
                  onChange={e => setFilterLocation(e.target.value)}
                  placeholder={t('search by location')}
                  className="w-full p-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-purple-400 focus:outline-none"
                />
              </div>
            </div>
            {hasFilters && (
              <button
                onClick={() => { setFilterName(''); setFilterDate(''); setFilterLocation(''); }}
                className="text-xs font-semibold text-red-500 hover:text-red-700"
              >
                ✕ {t('clear filters')}
              </button>
            )}
          </div>
        )}

        <div className="space-y-6">
          {sortedJobs.length > 0 ? sortedJobs.map(job => {
            const invoice = invoiceMap.get(job.id);
            return (
              <div key={job.id} className="bg-white border border-slate-200 p-4 rounded-xl shadow-sm grid grid-cols-1 md:grid-cols-3 gap-4 hover:border-purple-200 transition-colors">
                <div className="md:col-span-2 p-2">
                  <h2 className="text-xl font-bold text-black">{t(job.service)}</h2>
                  <p className="text-sm text-black">{t('requested on', { date: new Date(job.createdAt).toLocaleDateString(appLocale()) })}</p>
                  <p className="mt-2 text-black">{job.description}</p>
                  <div className="mt-4">
                    <p className="text-sm font-semibold text-slate-600 mb-2">{t('job_location')}</p>
                    <LocationDisplay 
                      address={job.location || ''} 
                      coordinates={job.coordinates} 
                      t={t} 
                    />
                  </div>
                  {showPastJobs && filteredPast.length > pastJobsCount && (
                    <div className="text-center pt-2">
                      <button
                        onClick={() => setPastJobsCount(c => c + 5)}
                        className="text-sm font-semibold text-purple-600 hover:underline"
                      >
                        {t('load more jobs', { count: filteredPast.length - pastJobsCount })}
                      </button>
                    </div>
                  )}
                  
                  {job.workerId && (
                    <div className="mt-6 border-t border-slate-100 pt-4">
                      <p className="text-sm font-semibold text-slate-600 mb-3">{t('assigned_worker') || 'Trabajador Asignado'}</p>
                      {(() => {
                        const worker = workers?.find(w => w.id === job.workerId);
                        if (!worker) return null;
                        return (
                          <div className="flex items-start gap-4 bg-slate-50 p-4 rounded-xl border border-slate-100">
                            <img 
                              src={worker.avatarUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(worker.name)}`} 
                              alt={worker.name} 
                              className="w-16 h-16 rounded-full object-cover border-2 border-white shadow-sm"
                            />
                            <div>
                              <h3 className="font-bold text-gray-900 text-lg">{worker.name}</h3>
                              <div className="flex items-center gap-1 text-yellow-500 mb-1">
                                <Star className="w-4 h-4 fill-current" />
                                <span className="font-medium">{worker.rating?.toFixed(1) || '5.0'}</span>
                                <span className="text-gray-500 text-sm ml-1">({worker.reviews?.length || 0} {t('reviews')})</span>
                              </div>
                              <p className="text-sm text-gray-600 line-clamp-2">{worker.bio || t('no_bio_available') || 'Sin biografía disponible'}</p>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  <div className="mt-6 flex flex-wrap gap-2 items-center">
                    {invoice && invoice.status === 'pending' && <button onClick={() => handlePay(invoice)} className="bg-purple-600 text-white font-bold py-2 px-4 rounded-lg hover:bg-purple-700">{t('pay invoice')}</button>}
                    {job.status === 'worker_completed' && invoice && invoice.status === 'held' && <button onClick={() => handleConfirmCompletion(job)} className="bg-green-600 text-white font-bold py-2 px-4 rounded-lg">{t('confirm completion')}</button>}
                    {job.status === 'completed' && !job.userReview && <button onClick={() => onLeaveReview(job)} className="bg-purple-600 text-white font-bold py-2 px-4 rounded-lg">{t('leave review')}</button>}
                    {job.status === 'pending' && <button onClick={async () => { const reason = await showPrompt(t('cancellation reason prompt'), { title: 'Cancelar solicitud', placeholder: 'Motivo de cancelación…', confirmLabel: 'Cancelar solicitud' }); if(reason) onCancelJob(job.id, reason)}} className="text-red-500 font-semibold text-sm">{t('cancel request')}</button>}
                    {job.disputeId ? <button onClick={() => onViewDispute(job.disputeId!)} className="text-yellow-600 font-semibold text-sm">{t('view dispute')}</button> : (canOpenDispute({ invoiceStatus: invoice?.status, jobStatus: job.status, adminPayoutStatus: job.adminPayoutStatus }).ok && <button onClick={() => onRaiseDispute(job)} className="text-red-500 font-semibold text-sm">{t('raise dispute')}</button>)}
                  </div>
                </div>
                <div className="md:col-span-1">
                  <JobProgressSidebar job={job} invoice={invoice} t={t} />
                </div>
              </div>
            );
          }) : <p className="text-center text-black py-12">{showPastJobs ? t('no past jobs') : t('no active jobs')}</p>}
        </div>
      </div>
      {isPaymentModalOpen && selectedInvoice && (() => {
        const job = jobRequests.find(j => j.id === selectedInvoice.jobId);
        const worker = workers.find(w => w.id === job?.workerId);
        if (userCountry === 'bolivia') {
          return (
            <BoliviaPaymentModal
              invoice={selectedInvoice}
              worker={worker}
              job={job}
              onClose={() => setPaymentModalOpen(false)}
              onConfirm={() => {
                onPayInvoice(selectedInvoice.id);
                setPaymentModalOpen(false);
              }}
              t={t}
            />
          );
        }
  return (
    <PaymentModal
      invoice={selectedInvoice}
      job={job}
      onClose={() => setPaymentModalOpen(false)}
      onConfirm={() => {
        onPayInvoice(selectedInvoice.id);
        setPaymentModalOpen(false);
      }}
      onUpdateLocation={async (location, coordinates) => {
        if (onUpdateJobLocation) {
          await onUpdateJobLocation(selectedInvoice.jobId, location, coordinates);
        }
      }}
      t={t}
    />
  );
})()}
      {isConfirmModalOpen && selectedJob && (
        <ConfirmAndPayModal
          invoice={invoiceMap.get(selectedJob.id)!}
          onClose={() => setConfirmModalOpen(false)}
          onConfirm={() => {
            onConfirmAndReleasePayment(selectedJob.id);
            setConfirmModalOpen(false);
          }}
          t={t}
        />
      )}
    </>
  );
};

export default MyJobsScreen;