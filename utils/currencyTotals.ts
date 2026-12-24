import { formatCurrency } from '../constants';

const CURRENCY_ORDER = ['BOB', 'ARS', 'USD'];

/** Missing or blank currency codes default to the Bolivia launch currency. */
export function normalizeCurrencyCode(currency?: string | null): string {
  const value = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  return value || 'BOB';
}

export function sumAmountsByCurrency<T>(
  items: T[],
  getAmount: (item: T) => number,
  getCurrency: (item: T) => string | undefined | null,
): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const item of items) {
    const currency = normalizeCurrencyCode(getCurrency(item));
    const amount = Number(getAmount(item));
    totals[currency] = (totals[currency] || 0) + (Number.isFinite(amount) ? amount : 0);
  }
  return totals;
}

export function formatCurrencyTotals(totals: Record<string, number>): string {
  const entries = Object.entries(totals).filter(([, amount]) => Number.isFinite(amount));
  if (entries.length === 0) return formatCurrency(0, 'BOB');
  entries.sort((left, right) => {
    const leftIndex = CURRENCY_ORDER.indexOf(left[0]);
    const rightIndex = CURRENCY_ORDER.indexOf(right[0]);
    if (leftIndex === -1 && rightIndex === -1) return left[0].localeCompare(right[0]);
    if (leftIndex === -1) return 1;
    if (rightIndex === -1) return -1;
    return leftIndex - rightIndex;
  });
  return entries.map(([currency, amount]) => formatCurrency(amount, currency)).join(' · ');
}
