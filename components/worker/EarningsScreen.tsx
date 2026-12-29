import React, { useState, useMemo } from 'react';
import { JobRequest, Worker, Invoice, DisputeSettlement } from '../../types';
// FIX: Changed import to a named import to resolve module loading error.
import { EarningsChart } from './EarningsChart';
// FIX: The file 'components/shared/LoginScreen.tsx' was missing. It has been created with the 'useTranslations' hook.
import { Language } from '../shared/LoginScreen';
import { formatCurrency } from '../../constants';
import {
  earnedAmountForJob,
  invoiceForJob,
  summarizeEarnings,
  workerShareForInvoice,
} from '../../utils/earningsMath';

interface EarningsScreenProps {
  worker: Worker;
  jobRequests: JobRequest[];
  invoices: Invoice[];
  settlements?: DisputeSettlement[];
  onBack: () => void;
  t: (key: string, replacements?: Record<string, string | number>) => string;
  language: Language;
}

type TimePeriod = 'Weekly' | 'Monthly' | 'Yearly';

// Date utility functions
const getStartOfWeek = (d: Date) => {
  const date = new Date(d);
  const day = date.getDay();
  const diff = date.getDate() - day + (day === 0 ? -6 : 1); // adjust when day is sunday
  return new Date(date.setDate(diff));
};

const EarningsScreen: React.FC<EarningsScreenProps> = ({ worker, jobRequests, invoices, settlements = [], onBack, t, language }) => {
  const settlementForInvoice = (inv: Invoice) => settlements.find(item => item.invoiceId === inv.id || item.jobId === inv.jobId);
  const workerShare = (inv: Invoice) => workerShareForInvoice(inv, settlementForInvoice(inv));
  const [timePeriod, setTimePeriod] = useState<TimePeriod>('Monthly');
  const [showPerformance, setShowPerformance] = useState(true);

  const formatDate = (dateString: string) => {
    const options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' };
    return new Date(`${dateString}T12:00:00Z`).toLocaleDateString(language, options);
  };

  const workerInvoices = useMemo(() => (invoices || []).filter(inv => inv.workerId === worker.id), [invoices, worker.id]);

  const completedJobs = useMemo(() => {
    return (jobRequests || [])
      .filter(job => job.status === 'completed' && job.finalPrice)
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [jobRequests]);

  const chartData = useMemo(() => {
    const data: { [key: string]: number } = {};
    const now = new Date();

    completedJobs.forEach(job => {
      const jobDate = new Date(job.date);
      let key = '';

      if (timePeriod === 'Weekly') {
        if (now.getTime() - jobDate.getTime() > 90 * 24 * 60 * 60 * 1000) return; // Only show last ~3 months for weekly
        const startOfWeek = getStartOfWeek(jobDate);
        key = `${startOfWeek.getFullYear()}-${String(startOfWeek.getMonth() + 1).padStart(2, '0')}-${String(startOfWeek.getDate()).padStart(2, '0')}`;
      } else if (timePeriod === 'Monthly') {
         if (now.getFullYear() !== jobDate.getFullYear()) return; // Only current year for monthly
        key = jobDate.toLocaleString(language, { month: 'short' });
      } else { // Yearly
        key = jobDate.getFullYear().toString();
      }

      if (!data[key]) {
        data[key] = 0;
      }
      data[key] += earnedAmountForJob(job, workerInvoices, settlements);
    });
    
    let processedData = Object.entries(data).map(([label, value]) => ({
      label: timePeriod === 'Weekly'
        ? t('earnings_week_of', { date: new Date(`${label}T12:00:00`).toLocaleDateString(language, { month: 'short', day: 'numeric' }) })
        : label,
      value,
      sortKey: label,
    }));

    // Sort data chronologically
    if (timePeriod === 'Monthly') {
        const monthOrder = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const esMonthOrder = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
        const currentOrder = language === 'es' ? esMonthOrder : monthOrder;
        processedData.sort((a,b) => currentOrder.indexOf(a.label.replace('.','')) - currentOrder.indexOf(b.label.replace('.','')));
    } else if (timePeriod === 'Weekly') {
        processedData.sort((a,b) => a.sortKey.localeCompare(b.sortKey));
    } else {
        processedData.sort((a, b) => parseInt(a.label) - parseInt(b.label));
    }

    return processedData.map(({ label, value }) => ({ label, value }));

  }, [completedJobs, timePeriod, language, t, workerInvoices, settlements]);

  // Performance calculations
  const workerJobs = useMemo(() => jobRequests.filter(j => j.workerId === worker.id), [jobRequests, worker.id]);

  const currency = workerInvoices[0]?.currency || worker.avgJobCost.currency || 'BOB';

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();

  const performanceStats = useMemo(() => {
    let monthSum = 0;
    let totalSum = 0;
    let held = 0;
    let released = 0;
    let feesPaid = 0;
    let pendingInvoicesSum = 0;
    let highestPayout = 0;

    const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevYear = prevMonthDate.getFullYear();
    const prevMonth = prevMonthDate.getMonth();
    let prevMonthSum = 0;

    const summary = summarizeEarnings({
      workerId: worker.id,
      jobs: workerJobs,
      invoices: workerInvoices,
      settlements,
      now,
    });
    monthSum = summary.monthEarnings;
    totalSum = summary.totalEarnings;
    held = summary.heldEscrow;
    released = summary.releasedFunds;

    workerInvoices.forEach(inv => {
      const share = workerShare(inv);
      if (inv.status === 'released') {
        feesPaid += settlementForInvoice(inv)?.tufixFee ?? inv.platformFee;
        if (share > highestPayout) highestPayout = share;
      } else if (inv.status === 'pending') {
        pendingInvoicesSum += inv.subtotal;
      }
    });

    workerJobs.filter(j => j.status === 'completed').forEach(job => {
      const amount = earnedAmountForJob(job, workerInvoices, settlements);
      const jobDate = new Date(`${job.date}T12:00:00`);
      if (jobDate.getFullYear() === prevYear && jobDate.getMonth() === prevMonth) {
        prevMonthSum += amount;
      }
    });

    const completed = workerJobs.filter(j => j.status === 'completed');
    const completedCount = completed.length;
    const cancelledCount = workerJobs.filter(j => j.status === 'cancelled').length;
    const totalFinished = completedCount + cancelledCount;
    const completionRate = totalFinished > 0 ? Math.round((completedCount / totalFinished) * 100) : 100;
    const cancellationRate = totalFinished > 0 ? Math.round((cancelledCount / totalFinished) * 100) : 0;

    const avgJobValue = summary.avgJobValue;

    // Growth percentage calculation
    let growthPercent = 0;
    if (prevMonthSum > 0) {
      growthPercent = Math.round(((monthSum - prevMonthSum) / prevMonthSum) * 100);
    } else if (monthSum > 0) {
      growthPercent = 100;
    }

    // Payment Type breakdown
    let oneTimeCount = 0;
    let monthlyCount = 0;
    workerInvoices.forEach(inv => {
      if (inv.status === 'held' || inv.status === 'released') {
        const isMonthly = (inv as any).billingDay !== undefined || (inv as any).paymentType === 'monthly';
        if (isMonthly) monthlyCount++;
        else oneTimeCount++;
      }
    });

    // Most lucrative job
    const sortedCompleted = [...completed].sort((a, b) => (b.finalPrice || 0) - (a.finalPrice || 0));
    const mostLucrative = sortedCompleted.length > 0 ? sortedCompleted[0] : null;

    return {
      monthEarnings: monthSum,
      totalEarnings: totalSum,
      heldEscrow: held,
      releasedFunds: released,
      feesPaid,
      pendingInvoicesSum,
      highestPayout,
      prevMonthEarnings: prevMonthSum,
      growthPercent,
      completionRate,
      cancellationRate,
      completedCount,
      cancelledCount,
      avgJobValue,
      oneTimeCount,
      monthlyCount,
      mostLucrativeJob: mostLucrative,
    };
  }, [workerInvoices, workerJobs, currentYear, currentMonth, settlements, worker.id, now]);

  // Top Neighborhoods
  const topNeighborhoods = useMemo(() => {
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

  // Trend Chart Data (6 months)
  const chartData6Months = useMemo(() => {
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

    workerJobs.filter(job => job.status === 'completed').forEach(job => {
      const jobDate = new Date(`${job.date}T12:00:00`);
      const match = last6.find(item => item.year === jobDate.getFullYear() && item.month === jobDate.getMonth());
      if (match) {
        match.amount += earnedAmountForJob(job, workerInvoices, settlements);
      }
    });

    const maxAmount = Math.max(...last6.map(m => m.amount), 100);
    const chartHeight = 150;
    const chartWidth = 500;
    const topPadding = 35;
    const bottomPadding = 25;
    const leftPadding = 50;
    const graphWidth = chartWidth - leftPadding - 15; // 435
    const graphHeight = chartHeight - topPadding - bottomPadding; // 90

    const points = last6.map((m, idx) => {
      const x = leftPadding + (idx / 5) * graphWidth;
      const y = chartHeight - bottomPadding - (m.amount / maxAmount) * graphHeight;
      return { x, y, amount: m.amount, name: m.name };
    });

    const pointsStr = points.map(p => `${p.x},${p.y}`).join(' ');
    const areaPointsStr = `${leftPadding},${chartHeight - bottomPadding} ` + pointsStr + ` ${leftPadding + graphWidth},${chartHeight - bottomPadding}`;

    return { points, pointsStr, areaPointsStr, last6, maxAmount, leftPadding, graphWidth, topPadding, bottomPadding, graphHeight };
  }, [workerInvoices, workerJobs, currentYear, currentMonth, settlements]);

  const avgMonthlyEarnings = useMemo(() => {
    const activeMonths = chartData6Months.last6.filter(m => m.amount > 0).length;
    return performanceStats.totalEarnings / Math.max(1, activeMonths);
  }, [performanceStats.totalEarnings, chartData6Months.last6]);

  return (
    <div className="container mx-auto">
      <button onClick={onBack} className="flex items-center text-black hover:text-purple-600 font-semibold mb-6">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5 mr-2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
        </svg>
        {t('back to dashboard')}
      </button>

      <div className="flex flex-col md:flex-row justify-between md:items-center mb-6">
        <h1 className="text-3xl font-bold text-black">{t('my earnings')}</h1>
        <div className="bg-slate-100 p-1 rounded-lg mt-4 md:mt-0 flex items-center space-x-1">
          {(['Weekly', 'Monthly', 'Yearly'] as TimePeriod[]).map(period => (
            <button
              key={period}
              onClick={() => setTimePeriod(period)}
              className={`px-4 py-1.5 text-sm font-semibold rounded-md transition ${timePeriod === period ? 'bg-white text-purple-600 shadow' : 'text-black hover:bg-white/70'}`}
            >
              {t(period.toLowerCase())}
            </button>
          ))}
        </div>
      </div>

      {/* Detailed Performance Panel / Dashboard Stats */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden transition-all duration-300 mb-8">
        <button
          type="button"
          onClick={() => setShowPerformance(p => !p)}
          className="w-full flex items-center justify-between p-6 border-b border-slate-100 hover:bg-slate-50/50 transition-colors focus:outline-none"
        >
          <div className="flex items-center gap-2.5">
            <span className="text-2xl">📈</span>
            <div className="text-left">
              <h2 className="text-xl font-bold text-black">{t('earnings_performance_title')}</h2>
              <p className="text-xs text-slate-400">{t('earnings_performance_subtitle')}</p>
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
            
            {/* ROW 1: Performance Cards */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
              {/* Card 1: Monthly/Total Earnings */}
              <div className="bg-gradient-to-br from-purple-50/40 to-indigo-50/40 border border-purple-100 rounded-xl p-5 relative overflow-hidden group">
                <div className="absolute -right-3 -top-3 text-purple-200/50 text-6xl select-none group-hover:scale-110 transition-transform">💰</div>
                <p className="text-xs font-bold text-purple-600 uppercase tracking-wider">{t('earnings_month')}</p>
                <p className="text-2xl font-black text-slate-900 mt-2">{formatCurrency(performanceStats.monthEarnings, currency)}</p>
                <div className="flex items-center justify-between mt-3 pt-3 border-t border-purple-100/50 text-[11px] text-slate-500">
                  <span>{t('earnings_total_accumulated')}</span>
                  <span className="font-semibold text-slate-700">{formatCurrency(performanceStats.totalEarnings, currency)}</span>
                </div>
                <p className="text-[11px] text-blue-700 mt-2">{t('earnings held separate')}: {formatCurrency(performanceStats.heldEscrow, currency)}</p>
              </div>

              {/* Card 2: Completion Rate */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between group">
                <div className="flex-grow min-w-0">
                  <p className="text-xs font-bold text-green-600 uppercase tracking-wider">{t('earnings_completion_rate')}</p>
                  <p className="text-2xl font-black text-slate-900 mt-2">{performanceStats.completionRate}%</p>
                  <p className="text-[11px] text-slate-500 mt-2">
                    {performanceStats.completedCount} {performanceStats.completedCount === 1 ? t('earnings_job_done_one') : t('earnings_jobs_done_many')}
                  </p>
                </div>
                <div className="flex-shrink-0 ml-3">
                  <svg className="w-14 h-14 transform -rotate-90" viewBox="0 0 36 36">
                    <path className="text-slate-100" strokeWidth="3.5" stroke="currentColor" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
                    <path className="text-green-500 transition-all duration-500" strokeWidth="3.5" strokeDasharray={`${performanceStats.completionRate}, 100`} strokeLinecap="round" stroke="currentColor" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
                  </svg>
                </div>
              </div>

              {/* Card 3: Cancellation Rate */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between group">
                <div className="flex-grow min-w-0">
                  <p className="text-xs font-bold text-red-600 uppercase tracking-wider">{t('earnings_cancellation_rate')}</p>
                  <p className="text-2xl font-black text-slate-900 mt-2">{performanceStats.cancellationRate}%</p>
                  <p className="text-[11px] text-slate-500 mt-2">
                    {performanceStats.cancelledCount} {performanceStats.cancelledCount === 1 ? t('earnings_service_cancelled_one') : t('earnings_services_cancelled_many')}
                  </p>
                </div>
                <div className="flex-shrink-0 ml-3">
                  <svg className="w-14 h-14 transform -rotate-90" viewBox="0 0 36 36">
                    <path className="text-slate-100" strokeWidth="3.5" stroke="currentColor" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
                    <path className="text-red-500 transition-all duration-500" strokeWidth="3.5" strokeDasharray={`${performanceStats.cancellationRate}, 100`} strokeLinecap="round" stroke="currentColor" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
                  </svg>
                </div>
              </div>

              {/* Card 4: Zonas Populares */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 group">
                <p className="text-xs font-bold text-blue-600 uppercase tracking-wider mb-2">{t('earnings_popular_areas')}</p>
                {topNeighborhoods.length > 0 ? (
                  <div className="space-y-1.5 mt-2">
                    {topNeighborhoods.map(([neighborhood, count], idx) => (
                      <div key={neighborhood} className="flex justify-between items-center text-xs text-slate-700">
                        <span className="truncate font-semibold max-w-[120px]">{idx + 1}. {neighborhood}</span>
                        <span className="bg-blue-100 text-blue-800 text-[10px] font-bold px-1.5 py-0.5 rounded-full font-sans">
                          {count} {count === 1 ? t('earnings_service_one') : t('earnings_services_many')}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400 mt-4 italic">{t('earnings_no_area_data')}</p>
                )}
              </div>
            </div>

            {/* SVG Income Trend Chart block (6 months) */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pt-4 border-t border-slate-100">
              <div className="lg:col-span-1 space-y-3">
                <h3 className="text-lg font-bold text-black">{t('earnings_income_trend')}</h3>
                <p className="text-sm text-slate-500 leading-relaxed">
                  {t('earnings_income_trend_body')}
                </p>
                <div className="bg-slate-50 border border-slate-200/60 rounded-lg p-3 text-xs text-slate-600 flex items-center gap-2">
                  <span className="text-purple-600 text-base">📊</span>
                  <span>{t('earnings_avg_billing')} <strong className="text-black">{formatCurrency(performanceStats.avgJobValue, currency)}</strong></span>
                </div>
              </div>

              <div className="lg:col-span-2 flex flex-col justify-center items-center bg-slate-50/50 border border-slate-200/50 rounded-xl p-5">
                <div className="w-full relative">
                  <svg className="w-full h-auto overflow-visible" viewBox="0 0 500 150">
                    <defs>
                      <linearGradient id="chartGradEarnings" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.2" />
                        <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.0" />
                      </linearGradient>
                    </defs>
                    
                    {/* Grid lines */}
                    <line x1={chartData6Months.leftPadding} y1={35} x2={chartData6Months.leftPadding + chartData6Months.graphWidth} y2={35} stroke="#f1f5f9" strokeWidth="1" strokeDasharray="4 4" />
                    <line x1={chartData6Months.leftPadding} y1={80} x2={chartData6Months.leftPadding + chartData6Months.graphWidth} y2={80} stroke="#f1f5f9" strokeWidth="1" strokeDasharray="4 4" />
                    <line x1={chartData6Months.leftPadding} y1={125} x2={chartData6Months.leftPadding + chartData6Months.graphWidth} y2={125} stroke="#f1f5f9" strokeWidth="1" strokeDasharray="4 4" />

                    {/* Shaded Area */}
                    {chartData6Months.points.length > 1 && (
                      <polygon points={chartData6Months.areaPointsStr} fill="url(#chartGradEarnings)" />
                    )}

                    {/* Trend Line */}
                    {chartData6Months.points.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#8b5cf6"
                        strokeWidth="3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={chartData6Months.pointsStr}
                      />
                    )}

                    {/* X Axis labels inside SVG to guarantee perfect spacing */}
                    {chartData6Months.points.map((p, idx) => (
                      <text
                        key={idx}
                        x={p.x}
                        y={142}
                        textAnchor="middle"
                        className="text-[10px] fill-current text-slate-400 font-bold"
                      >
                        {p.name}
                      </text>
                    ))}

                    {/* Y-axis labels */}
                    <text x={chartData6Months.leftPadding - 8} y={39} textAnchor="end" className="text-[10px] fill-current text-slate-400 font-bold">
                      {formatCurrency(chartData6Months.maxAmount, currency)}
                    </text>
                    <text x={chartData6Months.leftPadding - 8} y={84} textAnchor="end" className="text-[10px] fill-current text-slate-400 font-bold">
                      {formatCurrency(chartData6Months.maxAmount / 2, currency)}
                    </text>
                    <text x={chartData6Months.leftPadding - 8} y={129} textAnchor="end" className="text-[10px] fill-current text-slate-400 font-bold">
                      {formatCurrency(0, currency)}
                    </text>

                    {/* Nodes and Tooltips */}
                    {chartData6Months.points.map((p, idx) => (
                      <g key={idx} className="group/node">
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r="4.5"
                          fill="#ffffff"
                          stroke="#8b5cf6"
                          strokeWidth="2.5"
                          className="hover:r-6 cursor-pointer transition-all duration-150"
                        />
                        {/* Premium Capsule Tooltip */}
                        <g className="opacity-0 group-hover/node:opacity-100 transition-opacity duration-150 pointer-events-none">
                          <rect
                            x={p.x - 35}
                            y={p.y - 28}
                            width="70"
                            height="18"
                            rx="9"
                            fill="#1e293b"
                          />
                          <text
                            x={p.x}
                            y={p.y - 16}
                            fill="#ffffff"
                            fontSize="9"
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
              </div>
            </div>

          </div>
        )}
      </div>

      <div className="bg-white p-6 rounded-xl shadow-lg mb-8">
        <h2 className="text-xl font-bold text-black mb-4">{t('period earnings', { period: t(timePeriod.toLowerCase()) })}</h2>
        <div style={{ height: '350px' }}>
          <EarningsChart data={chartData} currency={currency} t={t} />
        </div>
      </div>
      
      <div className="bg-white rounded-xl shadow-lg">
        <h2 className="text-xl font-bold text-black p-4 sm:p-6 border-b border-slate-200">{t('job history')}</h2>
        <div className="sm:hidden divide-y">
          {completedJobs.length > 0 ? completedJobs.map(job => {
            const invoice = invoiceForJob(job, workerInvoices);
            const amount = earnedAmountForJob(job, workerInvoices, settlements);
            const stillHeld = invoice && (invoice.status === 'held' || invoice.status === 'partially_refunded');
            return (
              <div key={job.id} className="p-4 space-y-1">
                <p className="font-medium text-black">{job.user.name}</p>
                <p className="text-sm text-black">{t(job.service)}</p>
                <p className="text-xs text-slate-500">{formatDate(job.date)}</p>
                <p className="text-sm font-semibold text-green-600">{formatCurrency(amount, invoice?.currency || currency)}</p>
                {stillHeld && <p className="text-xs text-blue-700">{t('earnings held not paid')}</p>}
              </div>
            );
          }) : (
            <p className="text-center py-8 text-black">{t('no completed jobs')}</p>
          )}
        </div>
        <div className="hidden sm:block overflow-x-auto">
          <table className="w-full text-sm text-left text-black">
            <thead className="text-xs text-black uppercase bg-slate-50">
              <tr>
                <th scope="col" className="px-4 py-3">{t('client')}</th>
                <th scope="col" className="px-4 py-3">{t('service')}</th>
                <th scope="col" className="px-4 py-3">{t('date completed')}</th>
                <th scope="col" className="px-4 py-3 text-right">{t('amount earned')}</th>
              </tr>
            </thead>
            <tbody>
              {completedJobs.length > 0 ? completedJobs.map(job => {
                const invoice = invoiceForJob(job, workerInvoices);
                const amount = earnedAmountForJob(job, workerInvoices, settlements);
                const stillHeld = invoice && (invoice.status === 'held' || invoice.status === 'partially_refunded');
                return (
                <tr key={job.id} className="bg-white border-b hover:bg-slate-50">
                  <td className="px-4 py-4 font-medium text-black">{job.user.name}</td>
                  <td className="px-4 py-4">{t(job.service)}</td>
                  <td className="px-4 py-4">{formatDate(job.date)}</td>
                  <td className="px-4 py-4 text-right font-semibold text-green-600">
                    {formatCurrency(amount, invoice?.currency || currency)}
                    {stillHeld && <span className="block text-xs font-normal text-blue-700">{t('earnings held not paid')}</span>}
                  </td>
                </tr>
                );
              }) : (
                <tr>
                    <td colSpan={4} className="text-center py-8 text-black">{t('no completed jobs')}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default EarningsScreen;
