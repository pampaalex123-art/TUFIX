/**
 * Launch market is Bolivia. Missing currency on a new payment flow defaults to BOB.
 * An invoice or preference that already stores ARS, USD, or another code keeps that code.
 */
export const DEFAULT_PAYMENT_CURRENCY = 'BOB';

export function resolvePaymentCurrency(stored?: string | null): string {
  const value = typeof stored === 'string' ? stored.trim().toUpperCase() : '';
  return value || DEFAULT_PAYMENT_CURRENCY;
}

export function currenciesMatch(left?: string | null, right?: string | null): boolean {
  return resolvePaymentCurrency(left) === resolvePaymentCurrency(right);
}
