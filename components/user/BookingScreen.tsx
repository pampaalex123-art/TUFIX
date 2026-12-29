import React, { useState, useMemo, useEffect } from 'react';
import { Worker, User, JobRequest, Coordinates } from '../../types';
import {
  appLocale,
  formatTime12hr,
  marketCalendarDate,
  marketDateString,
  shiftCalendarMonth,
  toLocalDateString,
  workerHasSlotsOnDate,
} from '../../utils/time';
import { classifySlotsForDate, fetchWorkerBusyTimes } from '../../utils/bookingSlots';
import { usableSavedAddress, usableSavedCoordinates } from '../../utils/bookingLocation';
import { formatCurrency } from '../../constants';
import LocationPicker from '../shared/LocationPicker';
import { useDialog } from '../common/Dialog';

interface BookingScreenProps {
  worker: Worker;
  user: User;
  allJobRequests: JobRequest[];
  onBack: () => void;
  onSubmit: (details: { worker: Worker; date: string; time: string; description: string; location: string; coordinates: Coordinates; }) => void;
  t: (key: string, replacements?: Record<string, string | number>) => string;
  previewBusyTimes?: Record<string, string[]>;
}


const isSameDay = (d1: Date, d2: Date | null) => {
    if (!d2) return false;
    return d1.getFullYear() === d2.getFullYear() && d1.getMonth() === d2.getMonth() && d1.getDate() === d2.getDate();
};

const formatDateForInput = (date: Date): string => toLocalDateString(date);

const ACTIVE_BOOKING_STATUSES = new Set(['pending', 'accepted', 'in_progress', 'worker_completed']);

const calendarGridHasAvailability = (
  calendarDate: Date,
  availability: Worker['availability'],
  overrides: Worker['availabilityOverrides'],
) => {
  const year = calendarDate.getFullYear();
  const month = calendarDate.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const today = marketDateString();
  for (let day = 1; day <= daysInMonth; day++) {
    const date = new Date(year, month, day);
    if (toLocalDateString(date) < today) continue;
    if (workerHasSlotsOnDate(availability, overrides, date)) return true;
  }
  return false;
};


const BookingScreen: React.FC<BookingScreenProps> = ({ worker, user, allJobRequests, onBack, onSubmit, t, previewBusyTimes }) => {
  const { showAlert } = useDialog();
  const [calendarDate, setCalendarDate] = useState(() => marketCalendarDate());
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedTime, setSelectedTime] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState(usableSavedAddress(user.location));
  const [coordinates, setCoordinates] = useState<Coordinates | undefined>(usableSavedCoordinates(user.coordinates));
  const [remoteBusyTimes, setRemoteBusyTimes] = useState<string[]>([]);
  const [busyLoadError, setBusyLoadError] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const workerAvailability = worker.availability || {};
  const workerOverrides = worker.availabilityOverrides || {};

  const ownBusyTimes = useMemo(() => {
    if (!selectedDate) return [];
    const dateString = formatDateForInput(selectedDate);
    return (allJobRequests || [])
      .filter(job =>
          job.workerId === worker.id &&
          job.date === dateString &&
          ACTIVE_BOOKING_STATUSES.has(job.status)
      )
      .map(job => job.time)
      .filter(Boolean);
  }, [selectedDate, worker.id, allJobRequests]);

  useEffect(() => {
    if (!selectedDate) {
      setRemoteBusyTimes([]);
      setBusyLoadError(false);
      return;
    }
    const dateString = formatDateForInput(selectedDate);
    if (previewBusyTimes) {
      setRemoteBusyTimes(previewBusyTimes[dateString] || []);
      setBusyLoadError(false);
      return;
    }
    let cancelled = false;
    setBusyLoadError(false);
    fetchWorkerBusyTimes(worker.id, dateString)
      .then((result) => {
        if (!cancelled) setRemoteBusyTimes(result.busyTimes);
      })
      .catch(() => {
        if (!cancelled) {
          setRemoteBusyTimes([]);
          setBusyLoadError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDate, worker.id, previewBusyTimes]);

  const slotChoices = useMemo(() => {
    if (!selectedDate) return [];
    const busyTimes = [...ownBusyTimes, ...remoteBusyTimes];
    return classifySlotsForDate({
      availability: workerAvailability,
      overrides: workerOverrides,
      date: selectedDate,
      busyTimes,
    });
  }, [selectedDate, workerAvailability, workerOverrides, ownBusyTimes, remoteBusyTimes]);

  const selectableSlots = slotChoices.filter((slot) => slot.status === 'available');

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


  const handleDateSelect = (date: Date) => {
    setSelectedDate(date);
    setSelectedTime('');
  };
  
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDate || !selectedTime || !description.trim() || !coordinates || !location.trim()) {
      showAlert(t('please select a date time provide a description and choose a location'));
      return;
    }
    const chosen = slotChoices.find((slot) => slot.time === selectedTime);
    if (!chosen || chosen.status !== 'available') {
      showAlert(t('slot no longer available'));
      return;
    }
    const dateString = formatDateForInput(selectedDate);
    setSubmitting(true);
    try {
      if (!previewBusyTimes) {
        const latest = await fetchWorkerBusyTimes(worker.id, dateString, selectedTime);
        if (latest.busyTimes.includes(selectedTime) || latest.slotFree === false) {
          setRemoteBusyTimes(latest.busyTimes);
          setSelectedTime('');
          showAlert(t('slot no longer available'));
          return;
        }
      } else if ((previewBusyTimes[dateString] || []).includes(selectedTime)) {
        showAlert(t('slot no longer available'));
        return;
      }
      onSubmit({ 
        worker, 
        date: dateString, 
        time: selectedTime, 
        description,
        location,
        coordinates
      });
    } catch {
      showAlert(t('busy times unavailable'));
    } finally {
      setSubmitting(false);
    }
  };
  
  const isDateInPast = (date: Date) => toLocalDateString(date) < marketDateString();

  return (
    <div className="container mx-auto max-w-4xl">
      <button onClick={onBack} className="flex items-center text-black hover:text-purple-600 font-semibold mb-6">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5 mr-2"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" /></svg>
        {t('back to profile')}
      </button>

      <form onSubmit={handleSubmit} className="bg-white rounded-xl shadow-lg p-5 sm:p-8 space-y-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-black">{t('book service with', {name: worker.name})}</h1>
          <p className="mt-2 text-lg font-semibold text-black">
            {worker.avgJobCost ? formatCurrency(worker.avgJobCost.amount, worker.avgJobCost.currency) : t('price not available')}
            <span className="text-sm font-normal"> {t('job avg')}</span>
            {worker.avgJobCost?.currency ? <span className="text-sm font-normal"> · {worker.avgJobCost.currency}</span> : null}
          </p>
        </div>

        <div>
          <h2 className="text-xl font-bold text-black mb-4">{t('availability')}</h2>
          {!calendarGridHasAvailability(calendarDate, workerAvailability, workerOverrides) ? (
            <p className="text-sm text-amber-700 mb-3">{t('no availability this day')}</p>
          ) : null}
        <div className="border-t border-slate-200 pt-6 grid grid-cols-1 md:grid-cols-2 gap-6 sm:gap-8">
            {/* Calendar */}
            <div>
                 <label className="block text-base sm:text-lg font-medium mb-2 text-black">{t('select date')}</label>
                 <div className="p-3 sm:p-4 border rounded-lg border-slate-200">
                    <div className="flex items-center justify-between mb-4">
                        <button type="button" onClick={() => setCalendarDate(d => shiftCalendarMonth(d, -1))} className="p-2 rounded-full hover:bg-slate-100">&lt;</button>
                        <h3 className="font-semibold text-sm sm:text-base text-black">{calendarDate.toLocaleString(appLocale(), { month: 'long', year: 'numeric' })}</h3>
                        <button type="button" onClick={() => setCalendarDate(d => shiftCalendarMonth(d, 1))} className="p-2 rounded-full hover:bg-slate-100">&gt;</button>
                    </div>
                    <div className="grid grid-cols-7 gap-1 text-center text-[10px] sm:text-sm mb-2 font-bold text-black">{[t('sun'), t('mon'), t('tue'), t('wed'), t('thu'), t('fri'), t('sat')].map(day => <div key={day}>{day}</div>)}</div>
                    <div className="grid grid-cols-7 gap-1">
                        {calendarGrid.map(({ date, isCurrentMonth }, index) => {
                             const isPast = isDateInPast(date);
                             const isUnavailable = !workerHasSlotsOnDate(workerAvailability, workerOverrides, date);
                             const isSelected = isSameDay(date, selectedDate);
                             const isDisabled = !isCurrentMonth || isPast || isUnavailable;
                             let dayClasses = "w-8 h-8 sm:w-10 sm:h-10 mx-auto flex items-center justify-center rounded-lg text-xs sm:text-sm transition-colors ";
                             if (isDisabled) dayClasses += "text-slate-300 cursor-not-allowed line-through";
                             else {
                                 dayClasses += "cursor-pointer ";
                                 if (isSelected) dayClasses += "bg-purple-600 text-white font-bold";
                                 else dayClasses += "hover:bg-purple-100 bg-white";
                             }
                             return <button type="button" key={index} disabled={isDisabled} onClick={() => handleDateSelect(date)} className={dayClasses}>{date.getDate()}</button>;
                        })}
                    </div>
                </div>
            </div>

            {/* Time Slots */}
            <div>
                 <label className="block text-base sm:text-lg font-medium mb-2 text-black">{t('select time')}</label>
                 <div className="p-3 sm:p-4 border rounded-lg border-slate-200 min-h-[200px] sm:min-h-[280px]">
                    {!selectedDate ? (
                        <div className="flex items-center justify-center h-full text-black text-sm">{t('please select date')}</div>
                    ) : slotChoices.length === 0 ? (
                        <div className="flex items-center justify-center h-full text-black text-sm text-center px-3">{t('no availability this day')}</div>
                    ) : (
                       <>
                       {busyLoadError ? <p className="text-xs text-amber-700 mb-2">{t('busy times unavailable')}</p> : null}
                       {selectableSlots.length === 0 ? <p className="text-xs text-slate-600 mb-2">{t('no slots available')}</p> : null}
                       <div className="grid grid-cols-3 sm:grid-cols-3 gap-2">
                            {slotChoices.map(slot => {
                                const disabled = slot.status !== 'available';
                                const selected = selectedTime === slot.time;
                                let classes = 'p-2 rounded-md text-[10px] sm:text-sm font-semibold transition ';
                                if (slot.status === 'busy') classes += 'bg-amber-100 text-amber-900 cursor-not-allowed';
                                else if (slot.status === 'past') classes += 'bg-slate-100 text-slate-400 cursor-not-allowed line-through';
                                else if (selected) classes += 'bg-purple-600 text-white';
                                else classes += 'bg-slate-100 hover:bg-purple-100';
                                return (
                                <button
                                    type="button"
                                    key={slot.time}
                                    disabled={disabled}
                                    onClick={() => setSelectedTime(slot.time)}
                                    className={classes}
                                    title={slot.status === 'busy' ? t('slot busy') : slot.status === 'past' ? t('slot past') : t('slot available')}
                                >
                                    <span className="block">{formatTime12hr(slot.time)}</span>
                                    {slot.status === 'busy' ? <span className="block text-[9px] sm:text-[10px] font-medium">{t('slot busy')}</span> : null}
                                    {slot.status === 'past' ? <span className="block text-[9px] sm:text-[10px] font-medium">{t('slot past')}</span> : null}
                                </button>
                                );
                            })}
                       </div>
                       </>
                    )}
                 </div>
            </div>
        </div>
        </div>

        <div>
          <label htmlFor="description" className="block text-lg font-medium mb-2 text-black">{t('describe job')}</label>
          <textarea id="description" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('job description placeholder', { service: t(worker.service) })} required className="w-full p-3 border rounded-lg bg-white border-slate-300 text-black"></textarea>
        </div>

        <div>
          <label className="block text-lg font-medium mb-2 text-black">{t('job_location')}</label>
          <LocationPicker
            initialAddress={usableSavedAddress(user.location)}
            initialCoordinates={usableSavedCoordinates(user.coordinates)}
            onLocationSelect={(addr, coords) => {
              setLocation(addr);
              setCoordinates(coords);
            }}
            t={t}
          />
          {!coordinates && (
            <p className="mt-2 text-sm text-amber-700">{t('enter job address')}</p>
          )}
        </div>
        
        <div className="pt-5 flex justify-end space-x-3">
          <button type="button" onClick={onBack} className="bg-slate-200 font-bold py-2 px-4 rounded-lg text-black">{t('cancel')}</button>
          <button type="submit" className="bg-purple-600 text-white font-bold py-2 px-6 rounded-lg hover:bg-purple-700 disabled:bg-slate-400" disabled={submitting || !selectedDate || !selectedTime || !description.trim() || !coordinates}>{t('submit request')}</button>
        </div>
      </form>
    </div>
  );
};

export default BookingScreen;
