import { apiUrl, authorizedJsonHeaders } from './api';
import {
  generateSlotsForDate,
  isSlotPastOnMarketDate,
} from './time';
import type { Availability } from '../types';

export type SlotChoice = {
  time: string;
  status: 'available' | 'busy' | 'past';
};

export function classifySlotsForDate(input: {
  availability: Availability | undefined;
  overrides: { [date: string]: { start: string; end: string } | null } | undefined;
  date: Date;
  busyTimes: Iterable<string>;
  now?: Date;
}): SlotChoice[] {
  const busy = new Set(Array.from(input.busyTimes || []).filter(Boolean));
  const slots = generateSlotsForDate(input.availability, input.overrides, input.date);
  return slots.map((time) => {
    if (busy.has(time)) return { time, status: 'busy' as const };
    if (isSlotPastOnMarketDate(input.date, time, input.now)) return { time, status: 'past' as const };
    return { time, status: 'available' as const };
  });
}

export async function fetchWorkerBusyTimes(
  workerId: string,
  date: string,
  time?: string,
): Promise<{ busyTimes: string[]; slotFree?: boolean }> {
  const response = await fetch(apiUrl('/api/notifications/send'), {
    method: 'POST',
    headers: await authorizedJsonHeaders(),
    body: JSON.stringify({
      action: 'workerBusySlots',
      workerId,
      date,
      ...(time ? { time } : {}),
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : 'busy slots unavailable');
  }
  const busyTimes = Array.isArray(data.busyTimes)
    ? data.busyTimes.filter((value: unknown) => typeof value === 'string')
    : [];
  return {
    busyTimes,
    slotFree: typeof data.slotFree === 'boolean' ? data.slotFree : undefined,
  };
}
