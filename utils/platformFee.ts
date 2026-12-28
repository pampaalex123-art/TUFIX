/**
 * TUFIX platform fee.
 *
 * The standard rate stays 10%. The launch promo waives it (0%) until the
 * flag below is turned off. One switch restores the fee everywhere:
 * client invoice math, Firestore writes, and the payment/payout API routes.
 *
 * Optional env override (wins over the default, no code change):
 *   VITE_LAUNCH_PROMO_WAIVE_PLATFORM_FEE=false
 *   LAUNCH_PROMO_WAIVE_PLATFORM_FEE=false   (server / API)
 *
 * Re-exported from constants.tsx so the app has a single import path.
 */

/** Standard TUFIX platform fee. Kept intact while the launch promo is on. */
export const STANDARD_PLATFORM_FEE_RATE = 0.10;

/**
 * Launch promo switch.
 * `true`  → jobs are charged a 0% TUFIX fee.
 * `false` → restore the standard 10% fee.
 */
export const LAUNCH_PROMO_WAIVE_PLATFORM_FEE_DEFAULT = true;

function parseFlag(value: string | undefined): boolean | null {
  if (value == null) return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === '') return null;
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  return null;
}

function readProcessEnv(name: string): string | undefined {
  if (typeof process === 'undefined' || !process.env) return undefined;
  const value = process.env[name];
  return typeof value === 'string' ? value : undefined;
}

function readViteFlag(): string | undefined {
  // Vite replaces this member access in the client bundle. Node API routes
  // have no import.meta.env, so the access can throw — fall through to the default.
  try {
    const value = import.meta.env.VITE_LAUNCH_PROMO_WAIVE_PLATFORM_FEE;
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

function readPromoOverride(): boolean | null {
  const fromNode = parseFlag(
    readProcessEnv('VITE_LAUNCH_PROMO_WAIVE_PLATFORM_FEE') ??
      readProcessEnv('LAUNCH_PROMO_WAIVE_PLATFORM_FEE')
  );
  if (fromNode !== null) return fromNode;
  return parseFlag(readViteFlag());
}

/** Resolved promo flag: env override, otherwise LAUNCH_PROMO_WAIVE_PLATFORM_FEE_DEFAULT. */
export const LAUNCH_PROMO_WAIVE_PLATFORM_FEE =
  readPromoOverride() ?? LAUNCH_PROMO_WAIVE_PLATFORM_FEE_DEFAULT;

/** 0 while the launch promo is on, otherwise the standard 10% rate. */
export function getEffectivePlatformFeeRate(
  waivePlatformFee: boolean = LAUNCH_PROMO_WAIVE_PLATFORM_FEE
): number {
  return waivePlatformFee ? 0 : STANDARD_PLATFORM_FEE_RATE;
}

/** The 10% fee the promo is waiving, from a line-item subtotal. */
export function standardPlatformFee(subtotal: number): number {
  return subtotal * STANDARD_PLATFORM_FEE_RATE;
}

export function calculateInvoiceTotals(
  subtotal: number,
  waivePlatformFee: boolean = LAUNCH_PROMO_WAIVE_PLATFORM_FEE
): { platformFee: number; total: number; standardPlatformFee: number } {
  const fullFee = standardPlatformFee(subtotal);
  if (waivePlatformFee) {
    return { platformFee: 0, total: subtotal, standardPlatformFee: fullFee };
  }
  const platformFee = subtotal * STANDARD_PLATFORM_FEE_RATE;
  return { platformFee, total: subtotal + platformFee, standardPlatformFee: fullFee };
}

/**
 * Payout split. The 10% / 90% formula is unchanged when the promo is off.
 * While the promo is on, TUFIX keeps nothing and the worker receives the full total.
 */
export function splitPayout(
  total: number,
  waivePlatformFee: boolean = LAUNCH_PROMO_WAIVE_PLATFORM_FEE
): { workerAmount: number; tufixFee: number } {
  const totalCents = Math.round(total * 100);
  if (waivePlatformFee) {
    return { workerAmount: totalCents / 100, tufixFee: 0 };
  }
  const feeCents = Math.round(totalCents * 0.1);
  return { workerAmount: (totalCents - feeCents) / 100, tufixFee: feeCents / 100 };
}

/** Use the fee stored on the invoice, not the current promo flag. */
export function splitPayoutFromInvoice(
  total: number,
  platformFee: number,
): { workerAmount: number; tufixFee: number } {
  return splitPayout(total, !(platformFee > 0));
}

/**
 * Marketplace cut on a payment total. Same 10% formula as before, or 0 during the promo.
 */
export function marketplaceFee(
  totalAmount: number,
  waivePlatformFee: boolean = LAUNCH_PROMO_WAIVE_PLATFORM_FEE
): number {
  if (waivePlatformFee) return 0;
  return Math.round(totalAmount * 0.1 * 100) / 100;
}

/**
 * Strikethrough promo UI only for a fee that was actually waived.
 * A stored non-zero platformFee (historical invoice or transaction) stays as-is.
 */
export function shouldShowLaunchPromo(chargedPlatformFee: number, subtotal: number): boolean {
  if (!LAUNCH_PROMO_WAIVE_PLATFORM_FEE) return false;
  if (chargedPlatformFee !== 0) return false;
  return standardPlatformFee(subtotal) > 0;
}
