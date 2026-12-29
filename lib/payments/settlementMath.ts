/**
 * Dispute settlement amounts.
 *
 * Normal payouts keep the current split: if the stored invoice fee is 0 the
 * worker receives the full total; otherwise TUFIX keeps 10% of the total and
 * the worker receives 90%.
 *
 * Partial refunds use a conservative proportional approach on the amount still
 * held after the client refund:
 *   remainder = received - refund
 *   then the same split is applied to that remainder.
 * Refund + worker payout + TUFIX fee never exceeds what was received.
 * This does not change the general 10% fee policy.
 */
import { splitPayoutFromInvoice } from '../../utils/platformFee.js';

export type SettlementAction = 'release_full' | 'refund_full' | 'refund_partial';

export interface SettlementAmounts {
  receivedAmount: number;
  refundAmount: number;
  remainderHeld: number;
  workerPayoutAmount: number;
  tufixFee: number;
}

function money(value: number): number {
  return Math.round(value * 100) / 100;
}

export function amountsWithinReceived(amounts: SettlementAmounts): boolean {
  const sum = money(amounts.refundAmount + amounts.workerPayoutAmount + amounts.tufixFee);
  return sum <= money(amounts.receivedAmount) + 0.001;
}

export function computeSettlementAmounts(input: {
  total: number;
  platformFee: number;
  action: SettlementAction;
  partialRefundAmount?: number;
}): SettlementAmounts {
  const receivedAmount = money(input.total);
  if (!(receivedAmount > 0)) {
    throw new Error('Settlement requires a positive received amount');
  }

  if (input.action === 'refund_full') {
    const amounts = {
      receivedAmount,
      refundAmount: receivedAmount,
      remainderHeld: 0,
      workerPayoutAmount: 0,
      tufixFee: 0,
    };
    if (!amountsWithinReceived(amounts)) throw new Error('Full refund exceeds the received amount');
    return amounts;
  }

  if (input.action === 'release_full') {
    const split = splitPayoutFromInvoice(receivedAmount, input.platformFee);
    const amounts = {
      receivedAmount,
      refundAmount: 0,
      remainderHeld: receivedAmount,
      workerPayoutAmount: money(split.workerAmount),
      tufixFee: money(split.tufixFee),
    };
    if (!amountsWithinReceived(amounts)) throw new Error('Full release exceeds the received amount');
    return amounts;
  }

  const refundAmount = money(Number(input.partialRefundAmount));
  if (!(refundAmount > 0) || refundAmount >= receivedAmount) {
    throw new Error('Partial refund must be greater than 0 and less than the received total');
  }
  const remainderHeld = money(receivedAmount - refundAmount);
  const split = splitPayoutFromInvoice(remainderHeld, input.platformFee);
  const amounts = {
    receivedAmount,
    refundAmount,
    remainderHeld,
    workerPayoutAmount: money(split.workerAmount),
    tufixFee: money(split.tufixFee),
  };
  if (!amountsWithinReceived(amounts)) throw new Error('Partial refund amounts exceed the received total');
  if (money(amounts.refundAmount + amounts.workerPayoutAmount + amounts.tufixFee) !== receivedAmount
    && input.platformFee > 0) {
    // 10% of remainder can leave a 1-cent rounding gap; keep the worker share conservative.
    const allocated = money(amounts.refundAmount + amounts.tufixFee);
    amounts.workerPayoutAmount = money(receivedAmount - allocated);
  }
  if (!amountsWithinReceived(amounts)) throw new Error('Partial refund amounts exceed the received total');
  return amounts;
}
