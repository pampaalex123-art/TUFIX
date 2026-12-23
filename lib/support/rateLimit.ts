/**
 * Support rate limits. Counters live in Firestore and are updated in a
 * transaction before any webhook or admin notification is sent.
 *
 * Env overrides are clamped to a safe ceiling. A missing or invalid value
 * uses the default. A value above the ceiling is reduced to the ceiling.
 */

export const SUPPORT_RATE_DEFAULTS = {
  cooldownSeconds: 20,
  hourlyLimit: 5,
  dailyLimit: 15,
  globalDailyLimit: 200,
  duplicateSeconds: 120,
  replyPerMinute: 120,
} as const;

export const SUPPORT_RATE_CEILINGS = {
  cooldownSeconds: 120,
  hourlyLimit: 30,
  dailyLimit: 60,
  globalDailyLimit: 2000,
  duplicateSeconds: 600,
  replyPerMinute: 600,
} as const;

export interface SupportRateLimits {
  cooldownMs: number;
  hourlyLimit: number;
  dailyLimit: number;
  globalDailyLimit: number;
  duplicateMs: number;
  replyPerMinute: number;
}

export interface UserRateState {
  lastMessageAt: number;
  lastNormalizedText: string;
  hourWindowStart: number;
  hourCount: number;
  dayWindowStart: number;
  dayCount: number;
}

export interface GlobalRateState {
  dayWindowStart: number;
  dayCount: number;
}

export interface ReplyRateState {
  windowStart: number;
  count: number;
}

export type RateLimitDecision =
  | { ok: true; user: UserRateState; global: GlobalRateState }
  | { ok: false; retryAfter: number; reason: 'cooldown' | 'duplicate' | 'hourly' | 'daily' | 'global' };

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

function boundedInt(raw: string | undefined, fallback: number, max: number): number {
  if (raw == null || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) return fallback;
  return Math.min(value, max);
}

export function supportRateLimits(env: NodeJS.ProcessEnv = process.env): SupportRateLimits {
  return {
    cooldownMs: boundedInt(env.SUPPORT_COOLDOWN_SECONDS, SUPPORT_RATE_DEFAULTS.cooldownSeconds, SUPPORT_RATE_CEILINGS.cooldownSeconds) * 1000,
    hourlyLimit: boundedInt(env.SUPPORT_HOURLY_LIMIT, SUPPORT_RATE_DEFAULTS.hourlyLimit, SUPPORT_RATE_CEILINGS.hourlyLimit),
    dailyLimit: boundedInt(env.SUPPORT_DAILY_LIMIT, SUPPORT_RATE_DEFAULTS.dailyLimit, SUPPORT_RATE_CEILINGS.dailyLimit),
    globalDailyLimit: boundedInt(env.SUPPORT_GLOBAL_DAILY_LIMIT, SUPPORT_RATE_DEFAULTS.globalDailyLimit, SUPPORT_RATE_CEILINGS.globalDailyLimit),
    duplicateMs: boundedInt(env.SUPPORT_DUPLICATE_SECONDS, SUPPORT_RATE_DEFAULTS.duplicateSeconds, SUPPORT_RATE_CEILINGS.duplicateSeconds) * 1000,
    replyPerMinute: boundedInt(env.SUPPORT_REPLY_PER_MINUTE, SUPPORT_RATE_DEFAULTS.replyPerMinute, SUPPORT_RATE_CEILINGS.replyPerMinute),
  };
}

export function normalizeSupportText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function utcDayStart(now: number): number {
  return now - (now % DAY_MS);
}

function retrySeconds(until: number, now: number): number {
  return Math.max(1, Math.ceil((until - now) / 1000));
}

function emptyUser(): UserRateState {
  return {
    lastMessageAt: 0,
    lastNormalizedText: '',
    hourWindowStart: 0,
    hourCount: 0,
    dayWindowStart: 0,
    dayCount: 0,
  };
}

export function readUserRateState(data: Record<string, unknown> | undefined): UserRateState {
  if (!data) return emptyUser();
  return {
    lastMessageAt: typeof data.lastMessageAt === 'number' ? data.lastMessageAt : 0,
    lastNormalizedText: typeof data.lastNormalizedText === 'string' ? data.lastNormalizedText : '',
    hourWindowStart: typeof data.hourWindowStart === 'number' ? data.hourWindowStart : 0,
    hourCount: typeof data.hourCount === 'number' ? data.hourCount : 0,
    dayWindowStart: typeof data.dayWindowStart === 'number' ? data.dayWindowStart : 0,
    dayCount: typeof data.dayCount === 'number' ? data.dayCount : 0,
  };
}

export function readGlobalRateState(data: Record<string, unknown> | undefined): GlobalRateState {
  if (!data) return { dayWindowStart: 0, dayCount: 0 };
  return {
    dayWindowStart: typeof data.dayWindowStart === 'number' ? data.dayWindowStart : 0,
    dayCount: typeof data.dayCount === 'number' ? data.dayCount : 0,
  };
}

export function readReplyRateState(data: Record<string, unknown> | undefined): ReplyRateState {
  if (!data) return { windowStart: 0, count: 0 };
  return {
    windowStart: typeof data.windowStart === 'number' ? data.windowStart : 0,
    count: typeof data.count === 'number' ? data.count : 0,
  };
}

export function evaluateSupportRateLimit(input: {
  now: number;
  text: string;
  user: UserRateState;
  global: GlobalRateState;
  limits: SupportRateLimits;
}): RateLimitDecision {
  const normalized = normalizeSupportText(input.text);
  const user = { ...input.user };
  const dayStart = utcDayStart(input.now);

  if (user.lastMessageAt > 0 && input.now - user.lastMessageAt < input.limits.cooldownMs) {
    return { ok: false, reason: 'cooldown', retryAfter: retrySeconds(user.lastMessageAt + input.limits.cooldownMs, input.now) };
  }
  if (
    normalized
    && normalized === user.lastNormalizedText
    && user.lastMessageAt > 0
    && input.now - user.lastMessageAt < input.limits.duplicateMs
  ) {
    return { ok: false, reason: 'duplicate', retryAfter: retrySeconds(user.lastMessageAt + input.limits.duplicateMs, input.now) };
  }

  if (user.hourWindowStart <= 0 || input.now - user.hourWindowStart >= HOUR_MS) {
    user.hourWindowStart = input.now;
    user.hourCount = 0;
  }
  if (user.hourCount >= input.limits.hourlyLimit) {
    return { ok: false, reason: 'hourly', retryAfter: retrySeconds(user.hourWindowStart + HOUR_MS, input.now) };
  }

  if (user.dayWindowStart !== dayStart) {
    user.dayWindowStart = dayStart;
    user.dayCount = 0;
  }
  if (user.dayCount >= input.limits.dailyLimit) {
    return { ok: false, reason: 'daily', retryAfter: retrySeconds(dayStart + DAY_MS, input.now) };
  }

  const global = { ...input.global };
  if (global.dayWindowStart !== dayStart) {
    global.dayWindowStart = dayStart;
    global.dayCount = 0;
  }
  if (global.dayCount >= input.limits.globalDailyLimit) {
    return { ok: false, reason: 'global', retryAfter: retrySeconds(dayStart + DAY_MS, input.now) };
  }

  user.lastMessageAt = input.now;
  user.lastNormalizedText = normalized;
  user.hourCount += 1;
  user.dayCount += 1;
  global.dayCount += 1;
  return { ok: true, user, global };
}

export function evaluateReplyRateLimit(input: {
  now: number;
  state: ReplyRateState;
  limit: number;
}): { ok: true; state: ReplyRateState } | { ok: false; retryAfter: number } {
  const state = { ...input.state };
  if (state.windowStart <= 0 || input.now - state.windowStart >= MINUTE_MS) {
    state.windowStart = input.now;
    state.count = 0;
  }
  if (state.count >= input.limit) {
    return { ok: false, retryAfter: retrySeconds(state.windowStart + MINUTE_MS, input.now) };
  }
  state.count += 1;
  return { ok: true, state };
}
