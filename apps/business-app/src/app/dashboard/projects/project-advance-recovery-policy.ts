import type { WorkspaceData } from './project-v2-data';

export const isProjectAdvancePercent = (value: number) =>
  Number.isFinite(value) &&
  value >= 0.01 &&
  value <= 100 &&
  Number(value.toFixed(2)) === value;

export const canPrepareProjectAdvance = (
  has: (permission: string) => boolean,
) => has('invoice.create') && has('invoice.manage') && has('invoice.issue');

/** Recover an interrupted proforma preparation only from the same signed
 * contract and frozen quotation. Unknown/read-failed state is not absence.
 */
export function quotedAdvanceRecoveryPercent(
  data: WorkspaceData,
): number | null {
  const agreement = data.agreement;
  const advance = data.advance;
  if (
    !agreement ||
    agreement.clearanceType !== 'signed_copy_recorded' ||
    agreement.currentScope !== true ||
    !['pending', 'active'].includes(agreement.status) ||
    !agreement.canAuthorizeException ||
    !data.site?.canManage ||
    !data.permissions.finance ||
    !data.permissions.prepareAdvance ||
    !agreement.advanceRequired ||
    agreement.advanceReceived ||
    agreement.advanceWaived ||
    !agreement.revisionId ||
    data.quotations[0]?.revisionId !== agreement.revisionId ||
    !advance ||
    advance.contractId !== agreement.contractId ||
    advance.invoiceId
  )
    return null;
  const percent = data.quotePaymentTriggers.find((row) =>
    /advance|booking/i.test(row.name),
  )?.percent;
  return typeof percent === 'number' && isProjectAdvancePercent(percent)
    ? percent
    : null;
}
