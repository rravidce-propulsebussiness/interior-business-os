import type { StageFlowStep } from '@business-os/core/quotation-stage-requirements';
import type { PaymentMilestone, WorkspaceData } from './project-v2-data';

export type RenderedStageStep = StageFlowStep & { earlyQc: boolean };

/** Preserve the saved quotation order and the original record indices. A test
 * and site check share one record; QC is a separate inspection of that record.
 * Unreferenced legacy/optional items remain visible after the saved sequence.
 * This projection never grants permission or infers that any work is complete.
 */
export function projectStageExecutionFlow(input: {
  flow: readonly StageFlowStep[];
  workIndices: readonly number[];
  checkCount: number;
  materialCount: number;
  paymentCount: number;
  includeDefaultQc: boolean;
}): RenderedStageStep[] {
  if (!input.flow.length) return [];
  const work = new Set(input.workIndices);
  const seen = new Set<string>();
  const result: RenderedStageStep[] = [];
  const append = (step: StageFlowStep, quoted: boolean) => {
    if (!Number.isSafeInteger(step.index) || step.index < 0) return;
    const allowed =
      step.kind === 'work'
        ? work.has(step.index)
        : step.kind === 'material'
          ? step.index < input.materialCount
          : step.kind === 'payment'
            ? step.index < input.paymentCount
            : step.index < input.checkCount;
    const key = (step.kind === 'test' ? 'check' : step.kind) + ':' + step.index;
    if (!allowed || seen.has(key)) return;
    seen.add(key);
    result.push({ ...step, earlyQc: quoted && step.kind === 'qc' });
  };
  for (const step of input.flow) append(step, true);
  for (const index of input.workIndices) append({ kind: 'work', index }, false);
  for (let index = 0; index < input.materialCount; index++)
    append({ kind: 'material', index }, false);
  for (let index = 0; index < input.checkCount; index++)
    append({ kind: 'check', index }, false);
  if (input.includeDefaultQc)
    for (let index = 0; index < input.checkCount; index++)
      append({ kind: 'qc', index }, false);
  return result;
}

/** Historical signed agreements can attach an existing payment milestone to a
 * final certified stage. Immutable quotation bindings and existing links must
 * not be overwritten or duplicated by this recovery control.
 */
export function legacyStagePaymentMilestones(
  data: Pick<
    WorkspaceData,
    | 'permissions'
    | 'agreement'
    | 'milestones'
    | 'links'
    | 'quotePaymentTriggers'
  >,
): PaymentMilestone[] {
  if (
    !data.permissions.manage ||
    !data.permissions.finance ||
    !data.agreement?.authorized
  )
    return [];
  const linked = new Set(
    data.links
      .filter((link) => link.kind === 'payment')
      .map((link) => link.record_id),
  );
  const automatic = new Set(
    data.quotePaymentTriggers
      .filter(
        (trigger) => trigger.immutableBinding && trigger.stageCodes.length,
      )
      .map((trigger) => trigger.name.trim()),
  );
  return data.milestones.filter(
    (milestone) =>
      milestone.contract_id === data.agreement!.contractId &&
      !linked.has(milestone.id) &&
      !automatic.has(milestone.label.trim()),
  );
}
