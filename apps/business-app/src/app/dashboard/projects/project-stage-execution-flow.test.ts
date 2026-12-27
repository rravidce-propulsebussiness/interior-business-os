import { describe, expect, it } from 'vitest';
import type { StageFlowStep } from '@business-os/core/quotation-stage-requirements';
import {
  legacyStagePaymentMilestones,
  projectStageExecutionFlow,
} from './project-stage-execution-flow';

describe('Saved quotation execution order', () => {
  const input = {
    workIndices: [0, 1, 50],
    checkCount: 2,
    materialCount: 1,
    paymentCount: 1,
    includeDefaultQc: true,
  };

  it('keeps an intermediate QC checkpoint before the next work and the original indices', () => {
    const flow: StageFlowStep[] = [
      { kind: 'work', index: 1 },
      { kind: 'test', index: 1 },
      { kind: 'qc', index: 1 },
      { kind: 'material', index: 0 },
      { kind: 'work', index: 0 },
      { kind: 'payment', index: 0 },
    ];
    const before = structuredClone(flow);
    const rows = projectStageExecutionFlow({ ...input, flow });
    expect(rows.slice(0, flow.length)).toEqual(
      flow.map((step) => ({ ...step, earlyQc: step.kind === 'qc' })),
    );
    expect(rows.slice(flow.length)).toEqual([
      { kind: 'work', index: 50, earlyQc: false },
      { kind: 'check', index: 0, earlyQc: false },
      { kind: 'qc', index: 0, earlyQc: false },
    ]);
    expect(flow).toEqual(before);
  });

  it('does not duplicate a shared check/test record or create out-of-range controls', () => {
    const rows = projectStageExecutionFlow({
      ...input,
      flow: [
        { kind: 'test', index: 1 },
        { kind: 'check', index: 1 },
        { kind: 'qc', index: 1 },
        { kind: 'qc', index: 1 },
        { kind: 'work', index: -1 },
        { kind: 'work', index: 99 },
        { kind: 'payment', index: 2 },
        { kind: 'check', index: 0.5 },
        { kind: 'material', index: 20 },
      ],
    });
    expect(
      rows.filter((row) => row.kind === 'test' || row.kind === 'check'),
    ).toEqual([
      { kind: 'test', index: 1, earlyQc: false },
      { kind: 'check', index: 0, earlyQc: false },
    ]);
    expect(rows.filter((row) => row.earlyQc)).toEqual([
      { kind: 'qc', index: 1, earlyQc: true },
    ]);
    expect(rows.some((row) => row.kind === 'payment')).toBe(false);
    expect(
      rows.every((row) => Number.isInteger(row.index) && row.index >= 0),
    ).toBe(true);
  });

  it('retains the legacy layout when no order exists and never invents early QC', () => {
    expect(projectStageExecutionFlow({ ...input, flow: [] })).toEqual([]);
    const rows = projectStageExecutionFlow({
      ...input,
      includeDefaultQc: false,
      flow: [{ kind: 'work', index: 0 }],
    });
    expect(rows.some((row) => row.kind === 'qc')).toBe(false);
  });
});

describe('Historical signed quotation payment links', () => {
  const data = () => ({
    permissions: {
      manage: true,
      finance: true,
      contractManage: true,
      payments: true,
      purchases: false,
      purchaseManage: false,
      team: true,
      quotation: true,
      linkQuotation: false,
    },
    agreement: {
      contractId: 'contract',
      contractNumber: 'C-1',
      authorized: true,
      status: 'active',
      advanceRequired: false,
      advanceReceived: false,
      advanceWaived: false,
      canAuthorizeException: false,
      revisionId: 'revision',
      clearanceType: 'signed_copy_recorded',
      version: 1,
    },
    milestones: ['unlinked', 'automatic', 'linked', 'other-contract'].map(
      (id) => ({
        id,
        label: id,
        amount: '100',
        currency: 'INR',
        contract_number: 'C-1',
        contract_id: id === 'other-contract' ? 'other' : 'contract',
      }),
    ),
    links: [{ kind: 'payment', record_id: 'linked', stage_id: 'prior-stage' }],
    quotePaymentTriggers: [
      {
        name: 'automatic',
        percent: 25,
        stageCodes: ['FOUNDATION'],
        autoRequest: true,
        immutableBinding: true,
      },
    ],
  });

  it('offers only unlinked milestones of the exact signed contract without automatic bindings', () => {
    expect(legacyStagePaymentMilestones(data()).map((row) => row.id)).toEqual([
      'unlinked',
    ]);
  });

  it('requires both manager and Finance access and a signed authorized agreement', () => {
    const base = data();
    expect(legacyStagePaymentMilestones({ ...base, agreement: null })).toEqual(
      [],
    );
    expect(
      legacyStagePaymentMilestones({
        ...base,
        agreement: { ...base.agreement, authorized: false },
      }),
    ).toEqual([]);
    for (const permission of ['manage', 'finance'] as const)
      expect(
        legacyStagePaymentMilestones({
          ...base,
          permissions: { ...base.permissions, [permission]: false },
        }),
      ).toEqual([]);
  });

  it('does not mistake a name-inferred group for immutable quotation links', () => {
    const base = data();
    base.quotePaymentTriggers[0]!.immutableBinding = false;
    expect(legacyStagePaymentMilestones(base).map((row) => row.id)).toEqual([
      'unlinked',
      'automatic',
    ]);
  });
});
