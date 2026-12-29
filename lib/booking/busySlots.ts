export const ACTIVE_BOOKING_STATUSES = new Set([
  'pending',
  'accepted',
  'in_progress',
  'worker_completed',
]);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const WORKER_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export type BusySlotJob = {
  date?: unknown;
  time?: unknown;
  status?: unknown;
};

export function isBusySlotDate(value: unknown): value is string {
  return typeof value === 'string' && DATE_RE.test(value);
}

export function isBusySlotWorkerId(value: unknown): value is string {
  return typeof value === 'string' && WORKER_ID_RE.test(value);
}

/** Public busy ranges only: date + start time. No client identity, address, or job details. */
export function busyTimesFromJobs(jobs: BusySlotJob[], date: string): string[] {
  const times = new Set<string>();
  for (const job of jobs || []) {
    if (job?.date !== date) continue;
    if (typeof job.status !== 'string' || !ACTIVE_BOOKING_STATUSES.has(job.status)) continue;
    if (typeof job.time !== 'string' || !TIME_RE.test(job.time)) continue;
    times.add(job.time);
  }
  return Array.from(times).sort();
}

export function publicBusySlotResponse(date: string, busyTimes: string[], requestedTime?: string) {
  const payload: { date: string; busyTimes: string[]; slotFree?: boolean } = {
    date,
    busyTimes,
  };
  if (requestedTime && TIME_RE.test(requestedTime)) {
    payload.slotFree = !busyTimes.includes(requestedTime);
  }
  return payload;
}
