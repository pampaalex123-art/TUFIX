// FIX: Replaced placeholder content with concrete utility functions.

import type { Availability, DayOfWeek } from '../types';

const MINUTE = 60;
const HOUR = MINUTE * 60;
const DAY = HOUR * 24;
const WEEK = DAY * 7;
const MONTH = DAY * 30;
const YEAR = DAY * 365;
const DAY_MINUTES = 24 * 60;
const DAYS_OF_WEEK: DayOfWeek[] = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export type TimeWindow = { start: string; end: string };

export function readAppLanguage(): 'en' | 'es' {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem('language');
    const parsed = raw ? JSON.parse(raw) : 'es';
    return parsed === 'en' ? 'en' : 'es';
  } catch {
    return 'es';
  }
}

export function appLocale(language?: string): string {
  const lang = language === 'en' || language === 'es' ? language : readAppLanguage();
  return lang === 'en' ? 'en-US' : 'es-BO';
}

const ENGLISH_MONTHS: Record<string, number> = {
  january: 0, february: 1, march: 2, april: 3, may: 4, june: 5,
  july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
};

/** Show stored review dates in the current language. Unparsed legacy values stay as stored. */
export function formatReviewDate(value: string | undefined, language?: string): string {
  if (!value) return '';
  const locale = appLocale(language);
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}/.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
    }
  }
  const english = /^([A-Za-z]+)\s+(\d{4})$/.exec(trimmed);
  if (english) {
    const month = ENGLISH_MONTHS[english[1].toLowerCase()];
    if (month !== undefined) {
      return new Date(Number(english[2]), month, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
    }
  }
  return value;
}

export function formatDistanceToNow(dateString: string, t: (key: string) => string): string {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return t('unknown date');
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  const isYesterday = new Date(now.getTime() - 86400000).toDateString() === date.toDateString();
  const locale = appLocale();

  const timeStr = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });

  if (isToday) {
    return timeStr;
  } else if (isYesterday) {
    return `${t('Yesterday')}, ${timeStr}`;
  } else {
    return `${date.toLocaleDateString(locale, { month: 'short', day: 'numeric' })}, ${timeStr}`;
  }
}

export const toLocalDateString = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/** Santa Cruz / Bolivia market clock. Booking calendars use this zone, not UTC. */
export const MARKET_TIMEZONE = 'America/La_Paz';

type MarketDateTimeParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

export function marketDateTimeParts(now: Date = new Date(), timeZone: string = MARKET_TIMEZONE): MarketDateTimeParts {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour'),
    minute: read('minute'),
  };
}

export function marketDateString(now: Date = new Date(), timeZone: string = MARKET_TIMEZONE): string {
  const { year, month, day } = marketDateTimeParts(now, timeZone);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Local calendar Date for the market's current day, so getDay() matches Bolivia. */
export function marketCalendarDate(now: Date = new Date(), timeZone: string = MARKET_TIMEZONE): Date {
  const { year, month, day } = marketDateTimeParts(now, timeZone);
  return new Date(year, month - 1, day);
}

/**
 * Parse YYYY-MM-DD as a local calendar date.
 * `new Date('YYYY-MM-DD')` is UTC midnight and can shift the weekday west of UTC.
 */
export function calendarDateFromYmd(ymd: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

export const addLocalDays = (date: Date, days: number): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/** Move a calendar cursor by whole months without the 31st `setMonth` rollover. */
export const shiftCalendarMonth = (date: Date, delta: number): Date =>
  new Date(date.getFullYear(), date.getMonth() + delta, 1);

/**
 * True when `slot` (`HH:MM`) is already in the past on the user's local clock
 * for `date`. Future dates, including overnight spillover onto tomorrow, stay open.
 */
export const isSlotPastOnDate = (date: Date, slot: string, now: Date = new Date()): boolean => {
  if (toLocalDateString(date) !== toLocalDateString(now)) return false;
  const slotMinutes = parseClockMinutes(slot);
  if (slotMinutes === null) return false;
  return slotMinutes <= now.getHours() * 60 + now.getMinutes();
};

/** Past-slot check on the Bolivia market clock, including days already over in La Paz. */
export const isSlotPastOnMarketDate = (date: Date, slot: string, now: Date = new Date()): boolean => {
  const dateString = toLocalDateString(date);
  const today = marketDateString(now);
  if (dateString < today) return true;
  if (dateString !== today) return false;
  const slotMinutes = parseClockMinutes(slot);
  if (slotMinutes === null) return false;
  const parts = marketDateTimeParts(now);
  return slotMinutes <= parts.hour * 60 + parts.minute;
};

export const formatTime12hr = (time24: string, language?: string): string => {
  if (!time24) return '';
  const [hours, minutes] = time24.split(':');
  const h = parseInt(hours, 10);
  const formattedHour = h % 12 || 12;
  const locale = appLocale(language);
  const suffix = locale.startsWith('es') ? (h >= 12 ? 'p. m.' : 'a. m.') : (h >= 12 ? 'PM' : 'AM');
  return `${formattedHour}:${minutes} ${suffix}`;
};

export const parseClockMinutes = (value: string): number | null => {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  if (hours === 24 && minutes === 0) return DAY_MINUTES;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
};

export const isOvernightWindow = (start: string, end: string): boolean => {
  const startMinutes = parseClockMinutes(start);
  const endMinutes = parseClockMinutes(end);
  if (startMinutes === null || endMinutes === null) return false;
  return endMinutes <= startMinutes;
};

const formatSlot = (totalMinutes: number): string => {
  const wrapped = ((totalMinutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const hour = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
};

export const generateTimeSlots = (start: string, end: string, duration: number = 60): string[] => {
  const slots: string[] = [];
  if (!start || !end || !Number.isFinite(duration) || duration <= 0) return slots;

  const startMinutes = parseClockMinutes(start);
  const endMinutes = parseClockMinutes(end);
  if (startMinutes === null || endMinutes === null) return slots;

  // Overnight windows (end <= start) wrap past midnight. Equal start/end is treated as 24h.
  const endExclusive = endMinutes <= startMinutes ? endMinutes + DAY_MINUTES : endMinutes;
  const maxSlots = Math.ceil(DAY_MINUTES / duration) + 1;
  let currentTotalMinutes = startMinutes;
  let guard = 0;

  while (currentTotalMinutes < endExclusive && guard < maxSlots) {
    slots.push(formatSlot(currentTotalMinutes));
    currentTotalMinutes += duration;
    guard += 1;
  }
  return slots;
};

export const resolveDayAvailability = (
  availability: Availability | undefined,
  overrides: { [date: string]: TimeWindow | null } | undefined,
  date: Date,
): TimeWindow | null => {
  const dateString = toLocalDateString(date);
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, dateString)) {
    return overrides[dateString];
  }
  if (!availability) return null;
  return availability[DAYS_OF_WEEK[date.getDay()]] ?? null;
};

const slotsOnStartDate = (window: TimeWindow, duration: number): string[] => {
  const slots = generateTimeSlots(window.start, window.end, duration);
  if (!isOvernightWindow(window.start, window.end)) return slots;
  const startMinutes = parseClockMinutes(window.start);
  if (startMinutes === null) return [];
  // Keep the evening portion on the start date. After-midnight slots belong to the next local date.
  // A 24h window that starts at 00:00 still keeps every slot on that date.
  if (startMinutes === 0 && parseClockMinutes(window.end) === 0) return slots;
  return slots.filter((slot) => {
    const minutes = parseClockMinutes(slot);
    return minutes !== null && minutes >= startMinutes;
  });
};

const spilloverSlotsFromPreviousDay = (window: TimeWindow, duration: number): string[] => {
  if (!isOvernightWindow(window.start, window.end)) return [];
  const startMinutes = parseClockMinutes(window.start);
  const endMinutes = parseClockMinutes(window.end);
  if (startMinutes === null || endMinutes === null) return [];
  if (startMinutes === 0 && endMinutes === 0) return [];
  return generateTimeSlots(window.start, window.end, duration).filter((slot) => {
    const minutes = parseClockMinutes(slot);
    return minutes !== null && minutes < endMinutes;
  });
};

export const generateSlotsForDate = (
  availability: Availability | undefined,
  overrides: { [date: string]: TimeWindow | null } | undefined,
  date: Date,
  duration: number = 60,
): string[] => {
  const today = resolveDayAvailability(availability, overrides, date);
  const slots = new Set<string>();

  const dateString = toLocalDateString(date);
  const todayIsExplicitDayOff = Boolean(
    overrides && Object.prototype.hasOwnProperty.call(overrides, dateString) && overrides[dateString] === null,
  );
  if (todayIsExplicitDayOff) return [];

  if (today) {
    slotsOnStartDate(today, duration).forEach((slot) => slots.add(slot));
  }

  const previousDate = addLocalDays(date, -1);
  const previousOverrideKey = toLocalDateString(previousDate);
  const previousIsExplicitDayOff = Boolean(
    overrides && Object.prototype.hasOwnProperty.call(overrides, previousOverrideKey) && overrides[previousOverrideKey] === null,
  );
  if (!previousIsExplicitDayOff) {
    const previous = resolveDayAvailability(availability, overrides, previousDate);
    if (previous) {
      spilloverSlotsFromPreviousDay(previous, duration).forEach((slot) => slots.add(slot));
    }
  }

  return Array.from(slots).sort();
};

export const workerHasSlotsOnDate = (
  availability: Availability | undefined,
  overrides: { [date: string]: TimeWindow | null } | undefined,
  date: Date,
): boolean => generateSlotsForDate(availability, overrides, date).length > 0;

export const calendarHoursForWindows = (windows: Array<TimeWindow | null | undefined>): number[] => {
  const daytime = Array.from({ length: 17 }, (_, i) => i + 6);
  const needsFullDay = windows.some((window) => {
    if (!window) return false;
    const startMinutes = parseClockMinutes(window.start);
    const endMinutes = parseClockMinutes(window.end);
    if (startMinutes === null || endMinutes === null) return false;
    if (endMinutes <= startMinutes) return true;
    return startMinutes < 6 * 60 || endMinutes > 22 * 60;
  });
  return needsFullDay ? Array.from({ length: 24 }, (_, i) => i) : daytime;
};

export const windowSegmentsForDay = (
  window: TimeWindow | null,
  previousWindow: TimeWindow | null,
): TimeWindow[] => {
  const segments: TimeWindow[] = [];
  if (previousWindow && isOvernightWindow(previousWindow.start, previousWindow.end)) {
    const endMinutes = parseClockMinutes(previousWindow.end);
    if (endMinutes !== null && endMinutes > 0) {
      segments.push({ start: '00:00', end: previousWindow.end });
    }
  }
  if (window) {
    if (isOvernightWindow(window.start, window.end)) {
      const startMinutes = parseClockMinutes(window.start);
      const endMinutes = parseClockMinutes(window.end);
      if (startMinutes === 0 && endMinutes === 0) {
        segments.push({ start: '00:00', end: '23:59' });
      } else {
        if (startMinutes !== null && startMinutes < DAY_MINUTES) {
          segments.push({ start: window.start, end: '23:59' });
        }
      }
    } else {
      segments.push(window);
    }
  }
  return segments;
};
