import React, { useEffect, useMemo, useState } from 'react';
import type { JobRequest, Worker } from '../../types';
import BookingSlotGrid from '../common/BookingSlotGrid';
import { classifySlotsForDate, fetchWorkerBusyTimes } from '../../utils/bookingSlots';
import {
  appLocale,
  marketCalendarDate,
  marketDateString,
  shiftCalendarMonth,
  toLocalDateString,
  workerHasSlotsOnDate,
} from '../../utils/time';

const ACTIVE_BOOKING_STATUSES = new Set(['pending', 'accepted', 'in_progress', 'worker_completed']);

interface ClientAvailabilityPanelProps {
  worker: Worker;
  allJobRequests?: JobRequest[];
  previewBusyTimes?: Record<string, string[]>;
  selectedDate: Date | null;
  onSelectedDateChange: (date: Date) => void;
  onSelectAvailableSlot: (date: Date, time: string) => void;
  t: (key: string, replacements?: Record<string, string | number>) => string;
}

const isSameDay = (d1: Date, d2: Date | null) => {
  if (!d2) return false;
  return d1.getFullYear() === d2.getFullYear() && d1.getMonth() === d2.getMonth() && d1.getDate() === d2.getDate();
};

const ClientAvailabilityPanel: React.FC<ClientAvailabilityPanelProps> = ({
  worker,
  allJobRequests = [],
  previewBusyTimes,
  selectedDate,
  onSelectedDateChange,
  onSelectAvailableSlot,
  t,
}) => {
  const [calendarDate, setCalendarDate] = useState(() => marketCalendarDate());
  const [remoteBusyTimes, setRemoteBusyTimes] = useState<string[]>([]);
  const [busyLoadError, setBusyLoadError] = useState(false);
  const workerAvailability = worker.availability || {};
  const workerOverrides = worker.availabilityOverrides || {};

  const ownBusyTimes = useMemo(() => {
    if (!selectedDate) return [];
    const dateString = toLocalDateString(selectedDate);
    return (allJobRequests || [])
      .filter((job) => job.workerId === worker.id && job.date === dateString && ACTIVE_BOOKING_STATUSES.has(job.status))
      .map((job) => job.time)
      .filter(Boolean);
  }, [selectedDate, worker.id, allJobRequests]);

  useEffect(() => {
    setRemoteBusyTimes([]);
    setBusyLoadError(false);
    if (!selectedDate) return;
    const dateString = toLocalDateString(selectedDate);
    if (previewBusyTimes) {
      setRemoteBusyTimes(previewBusyTimes[dateString] || []);
      return;
    }
    let cancelled = false;
    fetchWorkerBusyTimes(worker.id, dateString)
      .then((result) => {
        if (!cancelled) setRemoteBusyTimes(result.busyTimes);
      })
      .catch(() => {
        if (!cancelled) setBusyLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDate, worker.id, previewBusyTimes]);

  const slotChoices = useMemo(() => {
    if (!selectedDate) return [];
    return classifySlotsForDate({
      availability: workerAvailability,
      overrides: workerOverrides,
      date: selectedDate,
      busyTimes: [...ownBusyTimes, ...remoteBusyTimes],
    });
  }, [selectedDate, workerAvailability, workerOverrides, ownBusyTimes, remoteBusyTimes]);

  const calendarGrid = useMemo(() => {
    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();
    const firstDayOfMonth = new Date(year, month, 1);
    const lastDayOfMonth = new Date(year, month + 1, 0);
    const daysInMonth = lastDayOfMonth.getDate();
    const startDayOfWeek = firstDayOfMonth.getDay();
    const grid = [];
    for (let i = 0; i < startDayOfWeek; i++) grid.push({ date: new Date(year, month, i - startDayOfWeek + 1), isCurrentMonth: false });
    for (let i = 1; i <= daysInMonth; i++) grid.push({ date: new Date(year, month, i), isCurrentMonth: true });
    const remainingCells = 42 - grid.length;
    for (let i = 1; i <= remainingCells; i++) grid.push({ date: new Date(year, month + 1, i), isCurrentMonth: false });
    return grid;
  }, [calendarDate]);

  const isDateInPast = (date: Date) => toLocalDateString(date) < marketDateString();

  return (
    <div className="space-y-4">
      <div className="p-3 border rounded-lg border-slate-200">
        <div className="flex items-center justify-between mb-3">
          <button type="button" onClick={() => setCalendarDate((d) => shiftCalendarMonth(d, -1))} className="p-2 rounded-full hover:bg-slate-100" aria-label={t('previous month')}>&lt;</button>
          <h3 className="font-semibold text-sm text-black">{calendarDate.toLocaleString(appLocale(), { month: 'long', year: 'numeric' })}</h3>
          <button type="button" onClick={() => setCalendarDate((d) => shiftCalendarMonth(d, 1))} className="p-2 rounded-full hover:bg-slate-100">&gt;</button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-[10px] mb-2 font-bold text-black">
          {[t('sun'), t('mon'), t('tue'), t('wed'), t('thu'), t('fri'), t('sat')].map((day) => <div key={day}>{day}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {calendarGrid.map(({ date, isCurrentMonth }, index) => {
            const isPast = isDateInPast(date);
            const isUnavailable = !workerHasSlotsOnDate(workerAvailability, workerOverrides, date);
            const isSelected = isSameDay(date, selectedDate);
            const isDisabled = !isCurrentMonth || isPast || isUnavailable;
            let dayClasses = 'w-8 h-8 mx-auto flex items-center justify-center rounded-lg text-xs transition-colors ';
            if (isDisabled) dayClasses += 'text-slate-300 cursor-not-allowed line-through';
            else {
              dayClasses += 'cursor-pointer ';
              if (isSelected) dayClasses += 'bg-purple-600 text-white font-bold';
              else dayClasses += 'hover:bg-purple-100 bg-white';
            }
            return (
              <button
                type="button"
                key={index}
                disabled={isDisabled}
                onClick={() => onSelectedDateChange(date)}
                className={dayClasses}
              >
                {date.getDate()}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <p className="text-sm font-medium mb-2 text-black">{t('select time')}</p>
        <div className="p-3 border rounded-lg border-slate-200 min-h-[140px]">
          {!selectedDate ? (
            <p className="text-sm text-black text-center py-8">{t('please select date')}</p>
          ) : slotChoices.length === 0 ? (
            <p className="text-sm text-black text-center py-8">{t('no availability this day')}</p>
          ) : (
            <>
              {busyLoadError ? <p className="text-xs text-amber-700 mb-2">{t('busy times fallback')}</p> : null}
              <BookingSlotGrid
                slots={slotChoices}
                compact
                t={t}
                onSelectAvailable={(time) => onSelectAvailableSlot(selectedDate, time)}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default ClientAvailabilityPanel;
