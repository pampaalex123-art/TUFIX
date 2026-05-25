import React from 'react';
import { Worker, JobRequest, User, DayOfWeek, Invoice } from '../../types';
import { formatCurrency } from '../../constants';

interface WorkerDashboardProps {
  worker: Worker;
  jobRequests: JobRequest[];
  invoices: Invoice[];
  onContactClient: (user: User) => void;
  onEditProfile: () => void;
  onSelectJob: (job: JobRequest) => void;
  onRaiseDispute: (job: JobRequest) => void;
  onViewDispute: (disputeId: string) => void;
  t: (key: string, replacements?: Record<string, string | number>) => string;
}

const getDayOfWeekForDate = (date: Date): DayOfWeek => {
  const days: DayOfWeek[] = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return days[date.getDay()];
};

const formatDate = (dateString: string): string => {
  const options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'long', day: 'numeric' };
  // Adding a time component to avoid timezone issues where the date might shift.
  return new Date(`${dateString}T12:00:00Z`).toLocaleDateString(undefined, options);
}

const WorkerDashboard: React.FC<WorkerDashboardProps> = ({ worker, jobRequests, invoices, onContactClient, onEditProfile, onSelectJob, onRaiseDispute, onViewDispute, t }) => {
  const invoiceMap = new Map<string, Invoice>((invoices ?? []).map(inv => [inv.jobId, inv]));

  const [showPastJobs, setShowPastJobs] = React.useState(false);
  const [pastJobsCount, setPastJobsCount] = React.useState(5);
  const [showFilter, setShowFilter] = React.useState(false);
  const [filterName, setFilterName] = React.useState('');
  const [filterDate, setFilterDate] = React.useState('');
  const [filterLocation, setFilterLocation] = React.useState('');

  // Newest first
  const allSorted = [...jobRequests].sort(
    (a, b) => new Date(b.createdAt || b.date).getTime() - new Date(a.createdAt || a.date).getTime()
  );

  const finalStatuses = ['completed', 'cancelled', 'canceled', 'declined'];
  const activeJobs = allSorted.filter(j => !finalStatuses.includes(j.status));
  const pastJobs   = allSorted.filter(j =>  finalStatuses.includes(j.status));

  const hasFilters = filterName.trim() || filterDate || filterLocation.trim();

  const applyFilters = (jobs: JobRequest[]) => jobs.filter(j => {
    if (filterName.trim() && !(j.user?.name || '').toLowerCase().includes(filterName.toLowerCase())) return false;
    if (filterDate && j.date !== filterDate) return false;
    if (filterLocation.trim() && !(j.location || j.user?.location || '').toLowerCase().includes(filterLocation.toLowerCase())) return false;
    return true;
  });

  const filteredActive = applyFilters(activeJobs);
  const filteredPast   = applyFilters(pastJobs);
  const jobsToShow = showPastJobs ? filteredPast.slice(0, pastJobsCount) : filteredActive;

  // Stats Calculations
  const [showPerformance, setShowPerformance] = React.useState(true);

  const workerJobs = React.useMemo(() => jobRequests.filter(j => j.workerId === worker.id), [jobRequests, worker.id]);
  const workerInvoices = React.useMemo(() => invoices.filter(inv => inv.workerId === worker.id), [invoices, worker.id]);

  const currency = worker.avgJobCost.currency;

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();

  // Earnings calculations
  const { monthEarnings, totalEarnings } = React.useMemo(() => {
    let monthSum = 0;
    let totalSum = 0;
    workerInvoices.forEach(inv => {
      if (inv.status === 'held' || inv.status === 'released') {
        totalSum += inv.subtotal;
        const invDate = new Date(inv.paidAt || inv.createdAt);
        if (invDate.getFullYear() === currentYear && invDate.getMonth() === currentMonth) {
          monthSum += inv.subtotal;
        }
      }
    });
    return { monthEarnings: monthSum, totalEarnings: totalSum };
  }, [workerInvoices, currentYear, currentMonth]);

  // Completion / Cancellation Rates
  const { completionRate, cancellationRate, completedCount, cancelledCount } = React.useMemo(() => {
    const completed = workerJobs.filter(j => j.status === 'completed').length;
    const cancelled = workerJobs.filter(j => j.status === 'cancelled').length;
    const totalFinished = completed + cancelled;
    const compRate = totalFinished > 0 ? Math.round((completed / totalFinished) * 100) : 100;
    const cancRate = totalFinished > 0 ? Math.round((cancelled / totalFinished) * 100) : 0;
    return { completionRate: compRate, cancellationRate: cancRate, completedCount: completed, cancelledCount: cancelled };
  }, [workerJobs]);

  // Top Neighborhoods
  const topNeighborhoods = React.useMemo(() => {
    const counts: Record<string, number> = {};
    workerJobs.forEach(j => {
      if (j.status === 'completed') {
        const rawLoc = j.location || j.user?.location || '';
        if (rawLoc) {
          const cleanLoc = rawLoc.split(',')[0].split('|')[0].trim();
          if (cleanLoc) {
            counts[cleanLoc] = (counts[cleanLoc] || 0) + 1;
          }
        }
      }
    });
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);
  }, [workerJobs]);

  // SVG Trend Chart Data
  const chartData = React.useMemo(() => {
    const monthsNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const last6 = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      last6.push({
        year: d.getFullYear(),
        month: d.getMonth(),
        name: monthsNames[d.getMonth()],
        amount: 0,
      });
    }

    workerInvoices.forEach(inv => {
      if (inv.status === 'held' || inv.status === 'released') {
        const invDate = new Date(inv.paidAt || inv.createdAt);
        const y = invDate.getFullYear();
        const m = invDate.getMonth();
        const match = last6.find(item => item.year === y && item.month === m);
        if (match) {
          match.amount += inv.subtotal;
        }
      }
    });

    const maxAmount = Math.max(...last6.map(m => m.amount), 100);
    const chartHeight = 80;
    const chartWidth = 400;

    const points = last6.map((m, idx) => {
      const x = (idx / 5) * chartWidth;
      const y = chartHeight - (m.amount / maxAmount) * (chartHeight - 20) - 10;
      return { x, y, amount: m.amount, name: m.name };
    });

    const pointsStr = points.map(p => `${p.x},${p.y}`).join(' ');
    const areaPointsStr = `0,${chartHeight} ` + pointsStr + ` 400,${chartHeight}`;

    return { points, pointsStr, areaPointsStr, last6, maxAmount };
  }, [workerInvoices, currentYear, currentMonth]);

  return (
    <div className="container mx-auto max-w-5xl space-y-8">
      <div className="bg-slate-50 border border-slate-200 p-6 rounded-xl shadow-sm flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold text-black">{t('welcome_back', { name: worker.name })}</h1>
          <p className="text-black mt-1">{t('worker_dashboard_subtitle')}</p>
        </div>
      </div>

      {/* Performance Panel / Dashboard Stats */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden transition-all duration-300">
        <button
          type="button"
          onClick={() => setShowPerformance(p => !p)}
          className="w-full flex items-center justify-between p-6 border-b border-slate-100 hover:bg-slate-50/50 transition-colors focus:outline-none"
        >
          <div className="flex items-center gap-2.5">
            <span className="text-2xl">📈</span>
            <div className="text-left">
              <h2 className="text-xl font-bold text-black">Panel de Rendimiento</h2>
              <p className="text-xs text-slate-400">Estadísticas clave, ganancias del período y zonas activas</p>
            </div>
          </div>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
            strokeWidth={2.5}
            stroke="currentColor"
            className={`w-5 h-5 text-slate-400 transition-transform duration-300 ${showPerformance ? 'rotate-180' : ''}`}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
          </svg>
        </button>

        {showPerformance && (
          <div className="p-6 space-y-6">
            {/* Top metrics grid */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
              
              {/* Metric 1: Monthly Earnings */}
              <div className="bg-gradient-to-br from-purple-50/50 to-indigo-50/50 border border-purple-100 rounded-xl p-5 relative overflow-hidden group">
                <div className="absolute -right-3 -top-3 text-purple-200/50 text-6xl select-none group-hover:scale-110 transition-transform">💰</div>
                <p className="text-xs font-bold text-purple-600 uppercase tracking-wider">Ganancias del Mes</p>
                <p className="text-2xl font-black text-slate-900 mt-2">{formatCurrency(monthEarnings, currency)}</p>
                <div className="flex items-center justify-between mt-3 pt-3 border-t border-purple-100/50 text-[11px] text-slate-500">
                  <span>Total Acumulado:</span>
                  <span className="font-semibold text-slate-700">{formatCurrency(totalEarnings, currency)}</span>
                </div>
              </div>

              {/* Metric 2: Completion Rate */}
              <div className="bg-gradient-to-br from-green-50/30 to-emerald-50/30 border border-green-100 rounded-xl p-5 flex items-center justify-between group">
                <div className="flex-grow min-w-0">
                  <p className="text-xs font-bold text-green-600 uppercase tracking-wider">Tasa de Completado</p>
                  <p className="text-2xl font-black text-slate-900 mt-2">{completionRate}%</p>
                  <p className="text-[11px] text-slate-500 mt-2">
                    {completedCount} {completedCount === 1 ? 'trabajo realizado' : 'trabajos realizados'}
                  </p>
                </div>
                <div className="flex-shrink-0 ml-3">
                  <svg className="w-16 h-16 transform -rotate-90" viewBox="0 0 36 36">
                    <path
                      className="text-slate-100"
                      strokeWidth="3.5"
                      stroke="currentColor"
                      fill="none"
                      d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                    />
                    <path
                      className="text-green-500 transition-all duration-500"
                      strokeWidth="3.5"
                      strokeDasharray={`${completionRate}, 100`}
                      strokeLinecap="round"
                      stroke="currentColor"
                      fill="none"
                      d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                    />
                  </svg>
                </div>
              </div>

              {/* Metric 3: Cancellation Rate */}
              <div className="bg-gradient-to-br from-red-50/30 to-orange-50/30 border border-red-100 rounded-xl p-5 flex items-center justify-between group">
                <div className="flex-grow min-w-0">
                  <p className="text-xs font-bold text-red-600 uppercase tracking-wider">Tasa de Cancelación</p>
                  <p className="text-2xl font-black text-slate-900 mt-2">{cancellationRate}%</p>
                  <p className="text-[11px] text-slate-500 mt-2">
                    {cancelledCount} {cancelledCount === 1 ? 'servicio cancelado' : 'servicios cancelados'}
                  </p>
                </div>
                <div className="flex-shrink-0 ml-3">
                  <svg className="w-16 h-16 transform -rotate-90" viewBox="0 0 36 36">
                    <path
                      className="text-slate-100"
                      strokeWidth="3.5"
                      stroke="currentColor"
                      fill="none"
                      d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                    />
                    <path
                      className="text-red-500 transition-all duration-500"
                      strokeWidth="3.5"
                      strokeDasharray={`${cancellationRate}, 100`}
                      strokeLinecap="round"
                      stroke="currentColor"
                      fill="none"
                      d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                    />
                  </svg>
                </div>
              </div>

              {/* Metric 4: Top Neighborhoods */}
              <div className="bg-gradient-to-br from-blue-50/30 to-indigo-50/30 border border-blue-100 rounded-xl p-5 group">
                <p className="text-xs font-bold text-blue-600 uppercase tracking-wider mb-2">Zonas Populares</p>
                {topNeighborhoods.length > 0 ? (
                  <div className="space-y-1.5 mt-2">
                    {topNeighborhoods.map(([neighborhood, count], idx) => (
                      <div key={neighborhood} className="flex justify-between items-center text-xs text-slate-700">
                        <span className="truncate font-semibold max-w-[120px]">{idx + 1}. {neighborhood}</span>
                        <span className="bg-blue-100 text-blue-800 text-[10px] font-bold px-1.5 py-0.5 rounded-full font-sans">
                          {count} {count === 1 ? 'servicio' : 'servicios'}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400 mt-4 italic">Sin información de zonas aún</p>
                )}
              </div>

            </div>

            {/* Bottom chart panel */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pt-4 border-t border-slate-100">
              
              {/* Mini Trend Chart Description */}
              <div className="lg:col-span-1 space-y-3">
                <h3 className="text-lg font-bold text-black">Tendencia de Ingresos</h3>
                <p className="text-sm text-slate-500 leading-relaxed">
                  Gráfico de facturación mensual correspondiente a los últimos 6 meses. Registra los importes netos de trabajos confirmados y cobrados a través de la plataforma.
                </p>
                <div className="bg-slate-50 border border-slate-200/60 rounded-lg p-3 text-xs text-slate-600 flex items-center gap-2">
                  <span className="text-purple-600 text-base">📊</span>
                  <span>Ingresos mensuales máximos en el periodo: <strong className="text-black">{formatCurrency(chartData.maxAmount === 100 ? 0 : chartData.maxAmount, currency)}</strong></span>
                </div>
              </div>

              {/* Responsive SVG Line Chart */}
              <div className="lg:col-span-2 flex flex-col justify-center items-center bg-slate-50/50 border border-slate-200/50 rounded-xl p-5">
                <div className="w-full relative h-[100px] flex items-end">
                  <svg className="w-full h-full overflow-visible" viewBox="0 0 400 80" preserveAspectRatio="none">
                    <defs>
                      <linearGradient id="chartGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.2" />
                        <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.0" />
                      </linearGradient>
                    </defs>
                    
                    {/* Grid lines */}
                    <line x1="0" y1="10" x2="400" y2="10" stroke="#f1f5f9" strokeWidth="1" strokeDasharray="4 4" />
                    <line x1="0" y1="40" x2="400" y2="40" stroke="#f1f5f9" strokeWidth="1" strokeDasharray="4 4" />
                    <line x1="0" y1="70" x2="400" y2="70" stroke="#f1f5f9" strokeWidth="1" strokeDasharray="4 4" />

                    {/* Shaded Area */}
                    {chartData.points.length > 1 && (
                      <polygon points={chartData.areaPointsStr} fill="url(#chartGrad)" />
                    )}

                    {/* Trend Line */}
                    {chartData.points.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#8b5cf6"
                        strokeWidth="3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={chartData.pointsStr}
                      />
                    )}

                    {/* Nodes and Labels */}
                    {chartData.points.map((p, idx) => (
                      <g key={idx} className="group/node">
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r="4"
                          fill="#ffffff"
                          stroke="#8b5cf6"
                          strokeWidth="2.5"
                          className="hover:r-6 cursor-pointer transition-all duration-150"
                        />
                        {/* Amount tooltip on top of node */}
                        <g className="opacity-0 group-hover/node:opacity-100 transition-opacity duration-150 pointer-events-none">
                          <rect
                            x={Math.max(p.x - 45, 2)}
                            y={Math.max(p.y - 25, 2)}
                            width="90"
                            height="18"
                            rx="4"
                            fill="#1e293b"
                          />
                          <text
                            x={p.x}
                            y={Math.max(p.y - 12, 14)}
                            fill="#ffffff"
                            fontSize="8"
                            fontWeight="bold"
                            textAnchor="middle"
                          >
                            {formatCurrency(p.amount, currency)}
                          </text>
                        </g>
                      </g>
                    ))}
                  </svg>
                </div>
                
                {/* X Axis labels */}
                <div className="w-full flex justify-between px-1 mt-3 text-[10px] font-bold text-slate-400">
                  {chartData.points.map((p, idx) => (
                    <span key={idx} className="text-center w-12">{p.name}</span>
                  ))}
                </div>
              </div>

            </div>

          </div>
        )}
      </div>

      <div>
        <h2 className="text-2xl font-bold text-black mb-4">{t('incoming_jobs')}</h2>

        {/* --- NEW: Tab buttons --- */}
        {/* Tabs + Filter */}
        <div className="flex items-center gap-2 mb-3">
          <button
            onClick={() => setShowPastJobs(false)}
            className={`flex-1 py-2 rounded-lg font-semibold text-sm transition ${!showPastJobs ? 'bg-purple-600 text-white shadow' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
          >
            Trabajos Activos ({filteredActive.length})
          </button>
          <button
            onClick={() => setShowPastJobs(true)}
            className={`flex-1 py-2 rounded-lg font-semibold text-sm transition ${showPastJobs ? 'bg-purple-600 text-white shadow' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
          >
            Historial ({filteredPast.length})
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
            {hasFilters ? 'Filtros activos' : 'Filtrar'}
          </button>
        </div>

        {/* Filter panel */}
        {showFilter && (
          <div className="mb-4 p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Nombre del cliente</label>
                <input
                  type="text" value={filterName}
                  onChange={e => setFilterName(e.target.value)}
                  placeholder="Buscar por nombre..."
                  className="w-full p-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-purple-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Fecha del trabajo</label>
                <input
                  type="date" value={filterDate}
                  onChange={e => setFilterDate(e.target.value)}
                  className="w-full p-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-purple-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Ubicación</label>
                <input
                  type="text" value={filterLocation}
                  onChange={e => setFilterLocation(e.target.value)}
                  placeholder="Buscar por ubicación..."
                  className="w-full p-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-purple-400 focus:outline-none"
                />
              </div>
            </div>
            {hasFilters && (
              <button
                onClick={() => { setFilterName(''); setFilterDate(''); setFilterLocation(''); }}
                className="text-xs font-semibold text-red-500 hover:text-red-700"
              >
                ✕ Limpiar filtros
              </button>
            )}
          </div>
        )}

        {jobsToShow.length === 0 ? (
           <div className="bg-slate-50 border border-slate-200 rounded-xl shadow-sm p-12 text-center">
            <p className="text-black">
              {showPastJobs ? 'No tienes trabajos pasados.' : t('no_job_requests')}
            </p>
           </div>
        ) : (
          <div className="space-y-6">
            {jobsToShow.map((request: JobRequest) => {
              const requestDate = new Date(`${request.date}T00:00:00`);
              const dayOfWeek = getDayOfWeekForDate(requestDate);
              const isAvailable = !!worker.availability[dayOfWeek];
              const invoice = invoiceMap.get(request.id);
              const isDisputeActive = !!request.disputeId;

              return (
                <div key={request.id} className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 hover:border-purple-200 transition-colors">
                  <div className="flex flex-col md:flex-row justify-between">
                    <div className="flex items-start space-x-4">
                      <img src={request.user.avatarUrl} alt={request.user.name} className="w-16 h-16 rounded-full object-cover"/>
                      <div>
                        <div className="flex items-center space-x-3 flex-wrap">
                          <p className="text-lg font-bold text-black">{request.user.name}</p>
                          {request.status === 'pending' && <span className="text-xs bg-yellow-100 text-yellow-800 font-medium px-2.5 py-0.5 rounded-full">{t('new_status')}</span>}
                          {request.status === 'accepted' && <span className="text-xs bg-green-100 text-green-800 font-medium px-2.5 py-0.5 rounded-full">{t('accepted_status')}</span>}
                          {request.status === 'completed' && <span className="text-xs bg-blue-100 text-blue-800 font-medium px-2.5 py-0.5 rounded-full">{t('completed_status')}</span>}
                           {isDisputeActive && <span className="text-xs bg-red-100 text-red-800 font-medium px-2.5 py-0.5 rounded-full">{t('disputed_status')}</span>}
                        </div>
                        <p className="text-sm text-black mt-1">{request.user.location} &bull; {t('requested_on', { date: formatDate(request.date) })}</p>
                        
                        <div className="mt-2">
                          {isAvailable ? (
                              <span className="flex items-center text-xs bg-green-100 text-green-800 font-medium px-2.5 py-0.5 rounded-full w-fit">
                                  <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 mr-1.5" viewBox="0 0 20 20" fill="currentColor">
                                      <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                                  </svg>
                                  {t('available_this_day')}
                              </span>
                          ) : (
                              <span className="flex items-center text-xs bg-yellow-100 text-yellow-800 font-medium px-2.5 py-0.5 rounded-full w-fit">
                                  <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 mr-1.5" viewBox="0 0 20 20" fill="currentColor">
                                      <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.21 3.03-1.742 3.03H4.42c-1.532 0-2.492-1.696-1.742-3.03l5.58-9.92zM10 13a1 1 0 110-2 1 1 0 010 2zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
                                  </svg>
                                  {t('potentially_unavailable')}
                              </span>
                          )}
                        </div>

                        <p className="mt-3 text-black line-clamp-2">{request.description}</p>
                      </div>
                    </div>
                    <div className="mt-4 md:mt-0 flex flex-col items-stretch md:items-end space-y-2 md:pl-4">
                        <button onClick={() => onSelectJob(request)} className="w-full text-center md:w-auto bg-purple-600 text-white font-bold py-2 px-4 rounded-lg hover:bg-purple-700">{t('view_details')}</button>
                         {request.status === 'completed' && invoice && invoice.status === 'held' && (
                            isDisputeActive ? 
                            <button onClick={() => onViewDispute(request.disputeId!)} className="text-sm font-semibold text-yellow-500 hover:underline text-right">{t('view_dispute')}</button>
                            : <button onClick={() => onRaiseDispute(request)} className="text-sm font-semibold text-red-500 hover:underline text-right">{t('raise_dispute')}</button>
                        )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* --- NEW: Load More button for past jobs --- */}
        {showPastJobs && filteredPast.length > pastJobsCount && (
          <div className="text-center pt-4">
            <button
              onClick={() => setPastJobsCount(c => c + 5)}
              className="text-sm font-semibold text-purple-600 hover:text-purple-800 hover:underline"
            >
              Cargar más trabajos ({filteredPast.length - pastJobsCount} restantes)
            </button>
          </div>
        )}
        {/* --- END NEW --- */}

      </div>
    </div>
  );
};

export default WorkerDashboard;