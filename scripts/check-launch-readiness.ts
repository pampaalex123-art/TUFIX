/**
 * Launch checks for Dec 13 categories, overnight slot generation, local dates,
 * and notification service-name sanitizing.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JOB_TYPE_OPTIONS, SERVICE_CATEGORIES, SUPER_CATEGORIES } from '../constants';
import { decideNotification, safeService } from '../lib/security/notifications';
import { ServiceCategory } from '../types';
import {
  generateSlotsForDate,
  generateTimeSlots,
  toLocalDateString,
  workerHasSlotsOnDate,
} from '../utils/time';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

const NEW_CATEGORIES: Array<{
  value: ServiceCategory;
  en: string;
  es: string;
  superCategory: string;
}> = [
  { value: ServiceCategory.GAS_FITTER, en: 'Gas Fitter', es: 'Gasista', superCategory: 'construccion mantenimiento' },
  { value: ServiceCategory.VETERINARIAN, en: 'Veterinarian', es: 'Veterinario', superCategory: 'salud' },
  { value: ServiceCategory.DESIGNATED_DRIVER, en: 'Designated Driver', es: 'Chofer designado', superCategory: 'servicios oficios' },
  {
    value: ServiceCategory.AC_REFRIGERATION_TECHNICIAN,
    en: 'Air Conditioning / Refrigeration Technician',
    es: 'Técnico de aire acondicionado / refrigeración',
    superCategory: 'construccion mantenimiento',
  },
];

const BEAUTY_CATEGORIES = [
  ServiceCategory.HAIRDRESSER,
  ServiceCategory.COLORIST_STYLIST,
  ServiceCategory.BARBER,
  ServiceCategory.MAKEUP_ARTIST,
  ServiceCategory.NAIL_TECHNICIAN,
  ServiceCategory.BROW_LASH_SPECIALIST,
  ServiceCategory.WAXING_SPECIALIST,
  ServiceCategory.ESTHETICIAN,
];

function checkCategories() {
  const login = source('components/shared/LoginScreen.tsx');
  const enumValues = Object.values(ServiceCategory);
  const listed = SERVICE_CATEGORIES.map((category) => category.name);

  for (const category of NEW_CATEGORIES) {
    assert(enumValues.includes(category.value), `${category.en} is in ServiceCategory`);
    assert(listed.filter((name) => name === category.value).length === 1, `${category.en} appears once in SERVICE_CATEGORIES`);
    const parent = SUPER_CATEGORIES.find((group) => group.name === category.superCategory);
    assert(parent, `${category.superCategory} super-category exists`);
    assert(parent!.subCategories.includes(category.value), `${category.en} is grouped under ${category.superCategory}`);
    assert((JOB_TYPE_OPTIONS[category.value] || []).length > 0, `${category.en} has job types`);
    assert(login.includes(`"${category.value}": "${category.en}"`), `EN lookup key exists for ${category.en}`);
    assert(login.includes(`"${category.value}": "${category.es}"`), `ES lookup key exists for ${category.es}`);
  }

  const beauty = SUPER_CATEGORIES.find((group) => group.name === 'belleza estetica');
  assert(beauty, 'Belleza y Estética super-category is intact');
  for (const value of BEAUTY_CATEGORIES) {
    assert(beauty!.subCategories.includes(value), `${value} remains under Belleza y Estética`);
  }

  const duplicates = listed.filter((name, index) => listed.indexOf(name) !== index);
  assert(duplicates.length === 0, `SERVICE_CATEGORIES has no duplicates: ${duplicates.join(', ')}`);
}

function sameSlots(actual: string[], expected: string[], label: string) {
  assert(actual.join(',') === expected.join(','), `${label}: expected [${expected.join(', ')}] got [${actual.join(', ')}]`);
}

function checkSlots() {
  sameSlots(
    generateTimeSlots('09:00', '17:00'),
    ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00'],
    'daytime 09:00-17:00',
  );
  sameSlots(
    generateTimeSlots('22:00', '06:00'),
    ['22:00', '23:00', '00:00', '01:00', '02:00', '03:00', '04:00', '05:00'],
    'overnight 22:00-06:00',
  );
  sameSlots(
    generateTimeSlots('20:00', '02:00'),
    ['20:00', '21:00', '22:00', '23:00', '00:00', '01:00'],
    'overnight 20:00-02:00',
  );
  sameSlots(
    generateTimeSlots('00:00', '06:00'),
    ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00'],
    'early morning 00:00-06:00',
  );
  sameSlots(
    generateTimeSlots('00:00', '00:00'),
    Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`),
    'full 24h 00:00-00:00',
  );
  assert(generateTimeSlots('22:00', '06:00').length === 8, 'overnight generation does not loop forever');

  const monday = new Date(2026, 11, 21); // local Monday
  const tuesday = new Date(2026, 11, 22);
  assert(toLocalDateString(monday) === '2026-12-21', 'local date stays on the calendar day');
  const utcShifted = new Date(Date.UTC(2026, 11, 22, 2, 0, 0));
  if (utcShifted.getTimezoneOffset() > 0) {
    assert(toLocalDateString(utcShifted) !== utcShifted.toISOString().split('T')[0], 'local helper avoids UTC ISO date shift');
  }

  const overnightWeek = {
    Sunday: null,
    Monday: { start: '22:00', end: '06:00' },
    Tuesday: { start: '09:00', end: '12:00' },
    Wednesday: null,
    Thursday: null,
    Friday: null,
    Saturday: null,
  };
  sameSlots(generateSlotsForDate(overnightWeek, undefined, monday), ['22:00', '23:00'], 'Monday overnight evening slots');
  sameSlots(
    generateSlotsForDate(overnightWeek, undefined, tuesday),
    ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '09:00', '10:00', '11:00'],
    'Tuesday morning spillover plus daytime slots',
  );
  assert(workerHasSlotsOnDate(overnightWeek, undefined, tuesday), 'Tuesday is bookable from Monday overnight spillover');

  const overrideDayOff = { '2026-12-22': null };
  sameSlots(generateSlotsForDate(overnightWeek, overrideDayOff, tuesday), [], 'explicit Tuesday day-off hides spillover');
}

function notificationBody(service: string): string {
  const decision = decideNotification({
    callerUid: 'client-1',
    callerIsAdmin: false,
    template: 'new_job',
    recipientId: 'worker-1',
    jobId: 'job-1',
    job: { workerId: 'worker-1', clientIds: ['client-1'], service },
  });
  assert(decision.ok, `notification accepted for ${service}`);
  return decision.notification.body;
}

function checkSafeService() {
  assert(safeService('Plumber') === 'Plumber', 'plain English service names still pass');
  assert(safeService('Colorist / Stylist') === 'Colorist / Stylist', 'slash service names pass');
  assert(safeService('Belleza y Estética') === 'Belleza y Estética', 'accented Spanish names pass');
  assert(
    safeService('Técnico de aire acondicionado / refrigeración') === 'Técnico de aire acondicionado / refrigeración',
    'accented slash service names pass',
  );
  assert(safeService('Air Conditioning / Refrigeration Technician') === 'Air Conditioning / Refrigeration Technician', 'new AC category passes');
  assert(safeService('Niñera (noche)') === 'Niñera (noche)', 'ñ and parentheses pass');
  assert(safeService('Gas & Water') === 'Gas & Water', 'ampersand names pass');
  assert(safeService('3D Modeling') === '3D Modeling', 'digit-leading service names pass');

  assert(safeService('/Plumber') === null, 'leading punctuation is rejected');
  assert(safeService('<script>alert(1)</script>') === null, 'HTML/script angle brackets are rejected');
  assert(safeService('Plumber\nDROP') === null, 'newlines are rejected');
  assert(safeService('Plumber\u0000') === null, 'control characters are rejected');
  assert(safeService('A'.repeat(81)) === null, 'excessive length is rejected');

  assert(notificationBody('Técnico de aire acondicionado / refrigeración').includes('Técnico de aire acondicionado / refrigeración'), 'notification keeps Spanish AC label');
  assert(notificationBody('Belleza y Estética').includes('Belleza y Estética'), 'notification keeps Belleza y Estética');
  assert(notificationBody('3D Modeling').includes('3D Modeling'), 'notification keeps digit-leading service names');
  assert(!notificationBody('<img src=x onerror=alert(1)>').includes('<img'), 'XSS payload is omitted from notification copy');
}

function main() {
  checkCategories();
  checkSlots();
  checkSafeService();
  console.log('check-launch-readiness: ok');
}

main();
