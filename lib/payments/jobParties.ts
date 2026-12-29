/**
 * Party matching for jobs, invoices, and disputes.
 * Older jobs store the client only under user.id.
 */

export function jobClientId(job: Record<string, unknown> | null | undefined): string {
  if (!job) return '';
  if (typeof job.userId === 'string' && job.userId) return job.userId;
  if (typeof job.clientId === 'string' && job.clientId) return job.clientId;
  const user = job.user;
  if (user && typeof user === 'object' && typeof (user as { id?: unknown }).id === 'string') {
    return String((user as { id: string }).id);
  }
  return '';
}

export function jobWorkerId(job: Record<string, unknown> | null | undefined): string {
  if (!job) return '';
  return typeof job.workerId === 'string' ? job.workerId : '';
}

export function recordClientId(data: Record<string, unknown> | null | undefined): string {
  if (!data) return '';
  if (typeof data.userId === 'string' && data.userId) return data.userId;
  if (typeof data.clientId === 'string' && data.clientId) return data.clientId;
  return '';
}

export function recordWorkerId(data: Record<string, unknown> | null | undefined): string {
  if (!data) return '';
  return typeof data.workerId === 'string' ? data.workerId : '';
}

export function invoiceMatchesJob(input: {
  jobId: string;
  job: Record<string, unknown> | null | undefined;
  invoiceId: string;
  invoice: Record<string, unknown> | null | undefined;
}): boolean {
  if (!input.job || !input.invoice) return false;
  const invoiceJobId = typeof input.invoice.jobId === 'string' ? input.invoice.jobId : '';
  if (!invoiceJobId || invoiceJobId !== input.jobId) return false;
  const jobInvoiceId = typeof input.job.invoiceId === 'string' ? input.job.invoiceId : '';
  if (jobInvoiceId && jobInvoiceId !== input.invoiceId) return false;
  const expectedWorker = jobWorkerId(input.job);
  const invoiceWorker = recordWorkerId(input.invoice);
  if (!expectedWorker || !invoiceWorker || expectedWorker !== invoiceWorker) return false;
  const expectedClient = jobClientId(input.job);
  const invoiceClient = recordClientId(input.invoice);
  if (invoiceClient && expectedClient && invoiceClient !== expectedClient) return false;
  if (invoiceClient && !expectedClient) return false;
  return true;
}

export function disputeMatchesJob(input: {
  jobId: string;
  job: Record<string, unknown> | null | undefined;
  dispute: Record<string, unknown> | null | undefined;
}): boolean {
  if (!input.job || !input.dispute) return false;
  const disputeJobId = typeof input.dispute.jobId === 'string' ? input.dispute.jobId : '';
  if (!disputeJobId || disputeJobId !== input.jobId) return false;
  const expectedWorker = jobWorkerId(input.job);
  const disputeWorker = recordWorkerId(input.dispute);
  if (disputeWorker && expectedWorker && disputeWorker !== expectedWorker) return false;
  if (!expectedWorker) return false;
  const expectedClient = jobClientId(input.job);
  const disputeClient = recordClientId(input.dispute);
  if (disputeClient && expectedClient && disputeClient !== expectedClient) return false;
  if (disputeClient && !expectedClient) return false;
  const invoiceId = typeof input.dispute.invoiceId === 'string' ? input.dispute.invoiceId : '';
  const jobInvoiceId = typeof input.job.invoiceId === 'string' ? input.job.invoiceId : '';
  if (invoiceId && jobInvoiceId && invoiceId !== jobInvoiceId) return false;
  return true;
}

export function matchingDisputesForJob(
  jobId: string,
  job: Record<string, unknown> | null | undefined,
  disputes: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  return disputes.filter((dispute) => disputeMatchesJob({ jobId, job, dispute }));
}
