/**
 * Confirms LoginScreen EN/ES dictionaries have no duplicate keys and that every
 * static translation lookup used in the app exists in both languages.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const loginPath = path.join(root, 'components/shared/LoginScreen.tsx');
const login = readFileSync(loginPath, 'utf8');

function extractBlock(src: string, lang: 'en' | 'es'): string {
  const start = src.indexOf(`    ${lang}: {`);
  assert(start >= 0, `${lang} translations block is present`);
  const next = lang === 'en' ? src.indexOf('    es: {') : src.indexOf('export const useTranslations');
  assert(next > start, `${lang} translations block has an end`);
  return src.slice(start, next);
}

function extractKeys(block: string): string[] {
  const keys: string[] = [];
  const re = /^\s+"((?:\\.|[^"\\])*)":/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(block))) {
    keys.push(match[1].replace(/\\"/g, '"'));
  }
  return keys;
}

function duplicates(keys: string[]): string[] {
  const seen = new Map<string, number>();
  for (const key of keys) seen.set(key, (seen.get(key) || 0) + 1);
  return [...seen.entries()].filter(([, count]) => count > 1).map(([key]) => key);
}

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '.git') continue;
    const full = path.join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, acc);
    else if (/\.(ts|tsx)$/.test(name)) acc.push(full);
  }
  return acc;
}

const enKeys = extractKeys(extractBlock(login, 'en'));
const esKeys = extractKeys(extractBlock(login, 'es'));
const enDupes = duplicates(enKeys);
const esDupes = duplicates(esKeys);
assert(enDupes.length === 0, `EN has duplicate keys: ${enDupes.join(', ')}`);
assert(esDupes.length === 0, `ES has duplicate keys: ${esDupes.join(', ')}`);

const enSet = new Set(enKeys);
const esSet = new Set(esKeys);

const staticKeys = new Map<string, string[]>();
const dynamicTemplates: Array<{ file: string; expr: string }> = [];

for (const file of walk(root)) {
  if (file.endsWith(`${path.sep}LoginScreen.tsx`)) continue;
  const src = readFileSync(file, 'utf8');
  const relative = path.relative(root, file);
  const staticRe = /\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1/g;
  let match: RegExpExecArray | null;
  while ((match = staticRe.exec(src))) {
    const key = match[2];
    if (!staticKeys.has(key)) staticKeys.set(key, []);
    staticKeys.get(key)!.push(relative);
  }
  const dynamicRe = /\bt\((?:[^`'")]|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")*`([^`]*)`/g;
  while ((match = dynamicRe.exec(src))) {
    dynamicTemplates.push({ file: relative, expr: match[1] });
  }
}

const missingEn = [...staticKeys.keys()].filter((key) => !enSet.has(key)).sort();
const missingEs = [...staticKeys.keys()].filter((key) => !esSet.has(key)).sort();
assert(
  missingEn.length === 0,
  `Missing EN keys: ${missingEn.map((key) => `${JSON.stringify(key)} (${[...new Set(staticKeys.get(key))].join(', ')})`).join('; ')}`,
);
assert(
  missingEs.length === 0,
  `Missing ES keys: ${missingEs.map((key) => `${JSON.stringify(key)} (${[...new Set(staticKeys.get(key))].join(', ')})`).join('; ')}`,
);

const resolvedDynamic = new Set<string>();
for (const { expr } of dynamicTemplates) {
  if (expr === '${userType}_${mode}') {
    for (const key of ['user_login', 'user_signup', 'worker_login', 'worker_signup', 'admin_login', 'admin_signup']) {
      resolvedDynamic.add(key);
    }
  } else if (expr === '${dispute.raisedByType}_role_label') {
    resolvedDynamic.add('user_role_label');
    resolvedDynamic.add('worker_role_label');
  } else if (expr === '${d.raisedByType} role label') {
    resolvedDynamic.add('user role label');
    resolvedDynamic.add('worker role label');
  } else if (expr.startsWith('support status ')) {
    for (const key of [
      'support status open',
      'support status in_progress',
      'support status waiting_approval',
      'support status needs_human',
      'support status resolved',
    ]) {
      resolvedDynamic.add(key);
    }
  } else if (expr.startsWith('dispute status ')) {
    for (const key of ['dispute status open', 'dispute status under_review', 'dispute status resolved']) {
      resolvedDynamic.add(key);
    }
  }
}

const missingDynamicEn = [...resolvedDynamic].filter((key) => !enSet.has(key)).sort();
const missingDynamicEs = [...resolvedDynamic].filter((key) => !esSet.has(key)).sort();
assert(missingDynamicEn.length === 0, `Missing EN dynamic keys: ${missingDynamicEn.join(', ')}`);
assert(missingDynamicEs.length === 0, `Missing ES dynamic keys: ${missingDynamicEs.join(', ')}`);

const required = [
  'user_role_label',
  'worker_role_label',
  'leave_comment_alert',
  'select_rating_alert',
  'review_for_worker_subtitle',
  'review_for_user_subtitle',
  'review_placeholder_worker',
  'review_placeholder_user',
];
for (const key of required) {
  assert(enSet.has(key), `EN is missing required key ${key}`);
  assert(esSet.has(key), `ES is missing required key ${key}`);
}

assert(login.includes('{name}') && login.includes('{service}'), 'review subtitle placeholders are present');
assert(login.includes('"error confirming job": "Error confirming job: {error}"'), 'EN error confirming job keeps {error}');
assert(login.includes('"error confirming job": "Error al confirmar el trabajo: {error}"'), 'ES error confirming job keeps {error}');

console.log(
  `check-i18n-keys: ok (${enKeys.length} EN keys, ${esKeys.length} ES keys, ${staticKeys.size} static lookups)`,
);
