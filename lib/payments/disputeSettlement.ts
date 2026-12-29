/**
 * Server-written dispute settlement records.
 *
 * Payout exceptions and partial-refund amounts may rely only on a record the
 * Admin SDK wrote after verifying the admin claim. Browser writes, including
 * admin browsers and dispute.fundResolution, are ignored.
 */

export const SETTLEMENT_COLLECTION = 'disputeSettlements';
export const SETTLEMENT_WRITTEN_BY = 'server';
export const SETTLEMENT_SCHEMA_VERSION = 1;

export type SettlementAction = 'release_full' | 'refund_full' | 'refund_partial';
export type RefundTransferStatus = 'not_required' | 'pending' | 'recorded';

export interface DisputeSettlement {
  id: string;
  jobId: string;
  disputeId: string;
  invoiceId: string;
  clientId: string;
  workerId: string;
  action: SettlementAction;
  resolution: string;
  receivedAmount: number;
  refundAmount: number;
  remainderHeld: number;
  workerPayoutAmount: number;
  tufixFee: number;
  decidedBy: string;
  decidedAt: string;
  writtenBy: typeof SETTLEMENT_WRITTEN_BY;
  schemaVersion: typeof SETTLEMENT_SCHEMA_VERSION;
  payoutAuthorized: boolean;
  refundTransferStatus: RefundTransferStatus;
  refundRecordedBy?: string;
  refundRecordedAt?: string;
  refundBankReference?: string;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

export function isServerSettlement(value: unknown): value is DisputeSettlement {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  if (record.writtenBy !== SETTLEMENT_WRITTEN_BY) return false;
  if (record.schemaVersion !== SETTLEMENT_SCHEMA_VERSION) return false;
  if (typeof record.jobId !== 'string' || !record.jobId) return false;
  if (typeof record.disputeId !== 'string' || !record.disputeId) return false;
  if (typeof record.invoiceId !== 'string' || !record.invoiceId) return false;
  if (record.action !== 'release_full' && record.action !== 'refund_full' && record.action !== 'refund_partial') {
    return false;
  }
  if (typeof record.decidedBy !== 'string' || !record.decidedBy) return false;
  if (typeof record.decidedAt !== 'string' || !record.decidedAt) return false;
  if (asNumber(record.receivedAmount) == null) return false;
  if (asNumber(record.refundAmount) == null) return false;
  if (asNumber(record.workerPayoutAmount) == null) return false;
  if (asNumber(record.tufixFee) == null) return false;
  return true;
}

export function settlementAuthorizesWorkerPayout(
  settlement: unknown,
  jobId?: string,
): settlement is DisputeSettlement {
  if (!isServerSettlement(settlement)) return false;
  if (jobId && settlement.jobId !== jobId) return false;
  if (settlement.payoutAuthorized !== true) return false;
  if (settlement.action !== 'release_full' && settlement.action !== 'refund_partial') return false;
  return settlement.workerPayoutAmount > 0;
}

export function settlementFromDoc(
  id: string,
  data: Record<string, unknown> | null | undefined,
): DisputeSettlement | null {
  if (!data) return null;
  const candidate = { id, ...data };
  return isServerSettlement(candidate) ? candidate : null;
}
