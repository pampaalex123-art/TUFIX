/**
 * Booking availability, busy slots, Bolivia date handling, and location fallback.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleSendNotification } from '../api/notifications/send';
import {
  busyTimesFromJobs,
  publicBusySlotResponse,
} from '../lib/booking/busySlots';
import {
  isCoordinateAddress,
  isPlaceholderLocation,
  locationFallbackFromProfile,
  mapViewsMatch,
  nominatimSearchUrl,
  shouldApplyAutofillAddress,
  usableSavedAddress,
} from '../utils/bookingLocation';
import {
  BUSY_LOOKUP_TIMEOUT_MS,
  classifySlotsForDate,
  decideSlotAfterBusyLookup,
} from '../utils/bookingSlots';
import {
  calendarDateFromYmd,
  generateSlotsForDate,
  isSlotPastOnMarketDate,
  marketDateString,
  toLocalDateString,
} from '../utils/time';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

function walkApi(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkApi(full, files);
    else if (entry.name.endsWith('.ts')) files.push(full);
  }
  return files;
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {} as Record<string, string | number>,
    body: undefined as unknown,
    setHeader(name: string, value: string | number) {
      this.headers[name] = value;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
}

function mockReq(partial: { method?: string; headers?: Record<string, string>; body?: unknown }) {
  return {
    method: partial.method || 'POST',
    headers: partial.headers || {},
    body: partial.body,
    query: {},
  };
}

function sameSlots(actual: string[], expected: string[], label: string) {
  assert(actual.join(',') === expected.join(','), `${label}: expected [${expected.join(', ')}] got [${actual.join(', ')}]`);
}

function checkSlotGeneration() {
  const week = {
    Sunday: null,
    Monday: { start: '09:00', end: '12:00' },
    Tuesday: { start: '14:00', end: '16:00' },
    Wednesday: null,
    Thursday: null,
    Friday: null,
    Saturday: null,
  };
  const monday = calendarDateFromYmd('2026-12-21');
  const tuesday = calendarDateFromYmd('2026-12-22');
  assert(monday && tuesday, 'calendar dates parse from YYYY-MM-DD');
  sameSlots(generateSlotsForDate(week, undefined, monday!), ['09:00', '10:00', '11:00'], 'Monday uses Monday hours');
  sameSlots(generateSlotsForDate(week, undefined, tuesday!), ['14:00', '15:00'], 'Tuesday uses Tuesday hours');

  const override = { '2026-12-21': { start: '08:00', end: '10:00' } };
  sameSlots(generateSlotsForDate(week, override, monday!), ['08:00', '09:00'], 'date override replaces weekly hours');

  const dayOff = { '2026-12-21': null };
  sameSlots(generateSlotsForDate(week, dayOff, monday!), [], 'explicit day off has no slots');

  sameSlots(generateSlotsForDate(undefined, undefined, monday!), [], 'missing availability does not crash');
  sameSlots(generateSlotsForDate({} as never, undefined, monday!), [], 'empty availability does not crash');
}

function checkTimezoneAndWeekday() {
  const utcMidnight = new Date('2026-12-21');
  const localMonday = calendarDateFromYmd('2026-12-21');
  assert(localMonday, 'YYYY-MM-DD parses');
  assert(toLocalDateString(localMonday!) === '2026-12-21', 'calendar helper keeps the written day');
  if (utcMidnight.getTimezoneOffset() > 0) {
    assert(utcMidnight.getDay() !== localMonday!.getDay() || toLocalDateString(utcMidnight) !== '2026-12-21', 'UTC ISO parse can shift the local weekday');
  }
  assert(localMonday!.getDay() === 1, '2026-12-21 is Monday on the local calendar');

  const boliviaEvening = new Date('2026-12-29T02:30:00.000Z'); // 22:30 on Dec 28 in America/La_Paz
  assert(marketDateString(boliviaEvening) === '2026-12-28', 'market date uses America/La_Paz, not UTC');

  const todayInLaPaz = calendarDateFromYmd('2026-12-28')!;
  assert(isSlotPastOnMarketDate(todayInLaPaz, '21:00', boliviaEvening), 'past evening slots in La Paz cannot be booked');
  assert(!isSlotPastOnMarketDate(todayInLaPaz, '23:00', boliviaEvening), 'later slots the same Bolivia day stay open');
}

function checkBusySlots() {
  const jobs = [
    { date: '2026-12-21', time: '09:00', status: 'pending', user: { name: 'Secret Client' }, location: 'Hidden street' },
    { date: '2026-12-21', time: '10:00', status: 'accepted' },
    { date: '2026-12-21', time: '11:00', status: 'cancelled' },
    { date: '2026-12-22', time: '14:00', status: 'in_progress' },
    { date: '2026-12-21', time: '09:00', status: 'worker_completed' },
  ];
  sameSlots(busyTimesFromJobs(jobs, '2026-12-21'), ['09:00', '10:00'], 'busy times keep active bookings only');
  const payload = publicBusySlotResponse('2026-12-21', ['09:00', '10:00'], '09:00');
  assert(payload.slotFree === false, 'requested busy slot is not free');
  assert(!JSON.stringify(payload).includes('Secret'), 'busy payload does not include client identity');
  assert(!JSON.stringify(payload).includes('Hidden'), 'busy payload does not include addresses');
  assert(Object.keys(payload).sort().join(',') === 'busyTimes,date,slotFree', 'busy payload only exposes date, times, and slotFree');

  const monday = calendarDateFromYmd('2026-12-21')!;
  const week = {
    Sunday: null,
    Monday: { start: '09:00', end: '12:00' },
    Tuesday: null,
    Wednesday: null,
    Thursday: null,
    Friday: null,
    Saturday: null,
  };
  const classified = classifySlotsForDate({
    availability: week,
    overrides: undefined,
    date: monday,
    busyTimes: ['10:00'],
    now: new Date('2026-12-20T15:00:00.000Z'),
  });
  assert(classified.map((slot) => slot.time).join(',') === '09:00,10:00,11:00', 'classified slots match the worker schedule');
  assert(classified.find((slot) => slot.time === '10:00')?.status === 'busy', 'booked hour is busy');
  assert(classified.find((slot) => slot.time === '09:00')?.status === 'available', 'open hour stays available');
}

function checkLocationFallback() {
  assert(isPlaceholderLocation('New city'), 'New city is a placeholder');
  assert(isPlaceholderLocation('New City, NC'), 'legacy New City, NC is a placeholder');
  assert(isPlaceholderLocation(''), 'empty location is a placeholder');
  assert(!isPlaceholderLocation('Equipetrol, Santa Cruz'), 'a real address is kept');
  assert(usableSavedAddress('New city') === '', 'placeholder saved address is discarded');
  assert(usableSavedAddress('Av. San Martín, Santa Cruz') === 'Av. San Martín, Santa Cruz', 'real saved address is kept');

  const empty = locationFallbackFromProfile({ location: 'New city', coordinates: undefined });
  assert(empty.source === 'empty' && empty.address === '', 'placeholder profile falls back to an empty field');

  const saved = locationFallbackFromProfile({
    location: 'Av. San Martín, Santa Cruz',
    coordinates: { lat: -17.78, lng: -63.18 },
  });
  assert(saved.source === 'saved' && saved.address.includes('San Martín'), 'real saved address is the geolocation fallback');

  assert(!shouldApplyAutofillAddress('Calle typed by client', true), 'typed address is not overwritten');
  assert(shouldApplyAutofillAddress('', false), 'empty address can be autofilled');
  assert(shouldApplyAutofillAddress('New city', false), 'placeholder can be replaced by current location');

  const searchUrl = nominatimSearchUrl('Equipetrol', { lat: -17.78, lng: -63.18 });
  assert(searchUrl.includes('countrycodes=bo'), 'address search is limited to Bolivia');
  assert(searchUrl.includes('viewbox='), 'address search prefers the current map area');
  assert(searchUrl.includes('bounded=0'), 'nearby bias does not hard-exclude other Bolivia results');
  assert(mapViewsMatch({ lat: -17.78, lng: -63.18 }, { lat: -17.78, lng: -63.18 }, 15, 15), 'identical map views are treated as no move');
  assert(isCoordinateAddress('-17.77272, -63.16349'), 'temporary pin coordinates are recognized as a pending address');
  assert(!isCoordinateAddress('Equipetrol'), 'a typed address is not treated as coordinates');
}

async function checkBusySlotEndpoint() {
  const deps = {
    verifyIdToken: async (token: string) => {
      if (token === 'bad') throw new Error('bad');
      return { uid: 'client-1', admin: false };
    },
    loadJob: async () => null,
    loadInvoice: async () => null,
    recipientIsAdmin: async () => false,
    loadCall: async () => null,
    saveNotification: async () => undefined,
    sendPush: async () => undefined,
    now: () => 1,
    loadWorkerJobs: async () => ([
      {
        date: '2026-12-21',
        time: '10:00',
        status: 'accepted',
        user: { id: 'other-client', name: 'Other Client' },
        location: 'Secret address',
        description: 'Private job',
      },
    ]),
  };

  const unauth = mockRes();
  await handleSendNotification(mockReq({
    method: 'POST',
    body: { action: 'workerBusySlots', workerId: 'worker-1', date: '2026-12-21' },
  }) as never, unauth as never, deps);
  assert(unauth.statusCode === 401, 'busy slots require authentication');

  const ok = mockRes();
  await handleSendNotification(mockReq({
    method: 'POST',
    headers: { authorization: 'Bearer client' },
    body: { action: 'workerBusySlots', workerId: 'worker-1', date: '2026-12-21', time: '10:00' },
  }) as never, ok as never, deps);
  assert(ok.statusCode === 200, 'authenticated clients can read busy times');
  const body = ok.body as { busyTimes: string[]; slotFree?: boolean; date: string };
  sameSlots(body.busyTimes, ['10:00'], 'endpoint returns busy hours');
  assert(body.slotFree === false, 'endpoint re-check reports a taken slot');
  const serialized = JSON.stringify(body);
  assert(!serialized.includes('Other Client'), 'endpoint does not leak another client name');
  assert(!serialized.includes('Secret address'), 'endpoint does not leak another client address');
  assert(!serialized.includes('Private job'), 'endpoint does not leak job details');
}

function checkBusyLookupFallback() {
  assert(BUSY_LOOKUP_TIMEOUT_MS > 0 && BUSY_LOOKUP_TIMEOUT_MS <= 8000, 'busy lookup uses a short timeout');
  assert(
    decideSlotAfterBusyLookup({
      selectedTime: '10:00',
      lookupFailed: false,
      lookupBusyTimes: ['10:00'],
      lookupSlotFree: false,
      knownBusyTimes: [],
    }) === 'refuse',
    'a successful lookup that reports a taken slot still refuses the booking',
  );
  assert(
    decideSlotAfterBusyLookup({
      selectedTime: '13:00',
      lookupFailed: true,
      knownBusyTimes: ['10:00'],
    }) === 'allow',
    'a failed lookup does not block a slot the client does not already know is busy',
  );
  assert(
    decideSlotAfterBusyLookup({
      selectedTime: '10:00',
      lookupFailed: true,
      knownBusyTimes: ['10:00'],
    }) === 'refuse',
    'a failed lookup still refuses a slot already known to be busy',
  );

  const booking = source('components/user/BookingScreen.tsx');
  assert(booking.includes('decideSlotAfterBusyLookup'), 'booking submit uses the busy lookup decision helper');
  assert(booking.includes('setRemoteBusyTimes([])'), 'booking clears stale busy times when the date changes');
  assert(!booking.includes("showAlert(t('busy times unavailable'))"), 'a failed busy lookup no longer hard-blocks submit');
  assert(source('utils/bookingSlots.ts').includes('AbortController'), 'busy lookup aborts after the timeout');
  assert(source('utils/bookingSlots.ts').includes('BUSY_LOOKUP_TIMEOUT_MS'), 'busy lookup timeout is defined');
}

function checkProfileAvailability() {
  const profile = source('components/user/WorkerProfile.tsx');
  const panel = source('components/user/ClientAvailabilityPanel.tsx');
  const calendar = source('components/common/AvailabilityCalendar.tsx');
  assert(profile.includes("t('availability')"), 'public worker profile still has the Disponibilidad heading');
  assert(profile.includes('ClientAvailabilityPanel'), 'public profile availability uses the client slot panel');
  assert(!profile.includes('AvailabilityCalendar'), 'public profile no longer uses the old available-block calendar');
  assert(panel.includes('classifySlotsForDate'), 'profile slots use the same classification as booking');
  assert(panel.includes('fetchWorkerBusyTimes'), 'profile slots use the same busy-times source');
  assert(panel.includes('marketDateString'), 'profile calendar uses the Bolivia market date');
  assert(panel.includes('onSelectAvailableSlot'), 'choosing an available profile hour starts booking');
  assert(panel.includes("t('choose hour')"), 'profile hour heading is plain and not numbered as step 2');
  assert(!panel.includes("t('select time')"), 'profile panel does not reuse the booking step-2 heading');
  assert(profile.includes('selectedDate ? { date: toLocalDateString(selectedDate) }'), 'Book Now keeps the selected profile date');
  assert(source('App.tsx').includes('initialDate={view.date}'), 'booking screen receives the profile date');
  assert(source('App.tsx').includes('initialTime={view.time}'), 'booking screen receives the chosen profile hour');
  assert(calendar.includes('DailyScheduleView'), 'the original AvailabilityCalendar schedule view is unchanged');
  assert(source('components/user/BookingScreen.tsx').includes('BookingSlotGrid'), 'booking screen still shows busy and available slots');
}

function checkProjectConstraints() {
  const apiFiles = walkApi(path.join(root, 'api'));
  assert(apiFiles.length === 12, `expected 12 serverless functions, found ${apiFiles.length}`);
  const rules = source('firestore.rules');
  assert(rules.includes("allow read: if isAuthenticated() && (isJobParty(resource.data) || isAdmin());"), 'clients still cannot read other clients jobs');
  assert(!source('components/user/BookingScreen.tsx').includes('New city'), 'booking screen does not hardcode New city');
  assert(!source('components/shared/LocationPicker.tsx').includes('New city'), 'location picker does not hardcode New city');
  const picker = source('components/shared/LocationPicker.tsx');
  assert(picker.includes('moveend'), 'minimap updates when the map stops moving');
  assert(picker.includes('scrollWheelZoom: false'), 'scroll-wheel zoom stays off so page scroll does not zoom the map');
  assert(picker.includes('touchZoom: true'), 'pinch zoom stays available');
  assert(!picker.includes('SEARCH_GEOCODE_MS'), 'address search is not debounced while typing');
  assert(picker.includes('search_location'), 'address search has an explicit button');
  assert(picker.includes("e.key !== 'Enter'"), 'Enter searches the typed address without submitting the booking form');
  assert(picker.includes('nominatimSearchUrl'), 'explicit search uses the Bolivia-limited Nominatim URL');
  assert(picker.includes('dragstart'), 'a real drag clears any programmatic-move flag');
  assert(picker.includes('mapViewsMatch'), 'setView that does not move the map does not arm a skip flag');
  assert(picker.includes('reverseSeqRef'), 'out-of-order reverse geocoding responses are ignored');
  assert(picker.includes("map.on('move'"), 'pin coordinates are synced while the map moves');
  assert(!picker.includes('skipReverseRef'), 'the old skipReverse flag is gone');
  assert(source('vercel.json').includes('geolocation=(self)'), 'geolocation stays allowed for this origin');
  assert(!source('vercel.json').includes('Content-Security-Policy'), 'map tiles are not blocked by a CSP');
}

async function main() {
  checkSlotGeneration();
  checkTimezoneAndWeekday();
  checkBusySlots();
  checkLocationFallback();
  await checkBusySlotEndpoint();
  checkBusyLookupFallback();
  checkProfileAvailability();
  checkProjectConstraints();
  console.log('check-booking-availability: ok');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
