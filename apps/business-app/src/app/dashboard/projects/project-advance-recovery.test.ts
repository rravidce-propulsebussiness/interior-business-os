import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceData } from './project-v2-data';
import { ProjectAdvanceRecovery } from './project-advance-recovery';
import {
  canPrepareProjectAdvance,
  isProjectAdvancePercent,
  quotedAdvanceRecoveryPercent,
} from './project-advance-recovery-policy';
import { prepareProjectAdvanceInvoice } from './project-next-actions';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('../phone-site', () => ({ phoneSite: vi.fn() }));
vi.mock('./project-next-actions', () => ({
  prepareProjectAdvanceInvoice: vi.fn(),
  saveProjectSiteSurvey: vi.fn(),
}));

const workspace = () =>
  ({
    project: { id: 'project' },
    agreement: {
      contractId: 'contract',
      revisionId: 'signed-revision',
      clearanceType: 'signed_copy_recorded',
      currentScope: true,
      status: 'active',
      canAuthorizeException: true,
      advanceRequired: true,
      advanceReceived: false,
      advanceWaived: false,
    },
    permissions: { finance: true, prepareAdvance: true },
    site: { canManage: true },
    advance: { contractId: 'contract', invoiceId: null, percent: null },
    quotations: [{ revisionId: 'signed-revision' }],
    quotePaymentTriggers: [
      { name: 'Booking advance', percent: 12.5, stageCodes: [] },
    ],
  }) as unknown as WorkspaceData;
const render = (data: WorkspaceData) =>
  renderToStaticMarkup(createElement(ProjectAdvanceRecovery, { data }));

describe('Interrupted signed-agreement advance preparation', () => {
  it('offers the existing action with the original quoted percentage fixed and performs no automatic write', () => {
    const html = render(workspace());
    expect(html).toContain('Prepare missing advance request');
    expect(html).toContain('Issue advance proforma');
    const percentInput = html.match(/<input(?=[^>]*name="percent")[^>]*>/)?.[0];
    expect(percentInput).toMatch(/readonly=""/i);
    expect(percentInput).toContain('value="12.5"');
    expect(html).toContain('This does not record a receipt.');
    expect(prepareProjectAdvanceInvoice).not.toHaveBeenCalled();
  });

  it('requires the current signed contract and exact frozen quotation revision', () => {
    const unsigned = workspace();
    unsigned.agreement!.clearanceType = 'owner_exception';
    expect(render(unsigned)).toBe('');
    const changedScope = workspace();
    changedScope.agreement!.currentScope = false;
    expect(render(changedScope)).toBe('');
    const wrongContract = workspace();
    wrongContract.advance!.contractId = 'different-contract';
    expect(render(wrongContract)).toBe('');
    const wrongRevision = workspace();
    wrongRevision.quotations[0]!.revisionId = 'later-alternative';
    expect(render(wrongRevision)).toBe('');
    const unknown = workspace();
    unknown.advance = null;
    expect(render(unknown)).toBe('');
  });

  it('requires the verified owner, project management and every invoice grant', () => {
    const grants = ['invoice.create', 'invoice.manage', 'invoice.issue'];
    expect(
      canPrepareProjectAdvance((permission) => grants.includes(permission)),
    ).toBe(true);
    for (const missing of grants) {
      const data = workspace();
      data.permissions.prepareAdvance = canPrepareProjectAdvance(
        (permission) => grants.includes(permission) && permission !== missing,
      );
      expect(render(data)).toBe('');
    }
    const nonOwner = workspace();
    nonOwner.agreement!.canAuthorizeException = false;
    expect(render(nonOwner)).toBe('');
    const nonManager = workspace();
    nonManager.site!.canManage = false;
    expect(render(nonManager)).toBe('');
    const noFinance = workspace();
    noFinance.permissions.finance = false;
    expect(render(noFinance)).toBe('');
  });

  it('never prepares another request after an invoice exists or the advance is settled or waived', () => {
    for (const status of ['draft', 'issued', 'voided']) {
      const data = workspace();
      data.advance!.invoiceId = 'existing-invoice';
      data.advance!.invoiceStatus = status;
      expect(render(data)).toBe('');
    }
    for (const key of ['advanceReceived', 'advanceWaived'] as const) {
      const data = workspace();
      data.agreement![key] = true;
      expect(render(data)).toBe('');
    }
    const noAdvance = workspace();
    noAdvance.agreement!.advanceRequired = false;
    expect(render(noAdvance)).toBe('');
  });

  it('does not invent a default percentage when the agreed advance is missing or invalid', () => {
    const data = workspace();
    data.quotePaymentTriggers = [];
    expect(quotedAdvanceRecoveryPercent(data)).toBeNull();
    for (const percent of [
      0,
      -1,
      100.01,
      0.291,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      data.quotePaymentTriggers = [
        { name: 'Advance', percent, stageCodes: [] },
      ];
      expect(quotedAdvanceRecoveryPercent(data)).toBeNull();
    }
    data.quotePaymentTriggers = [
      { name: 'Foundation completion', percent: 20, stageCodes: [] },
    ];
    expect(quotedAdvanceRecoveryPercent(data)).toBeNull();
  });

  it('accepts valid two-decimal percentages without binary rounding false negatives', () => {
    for (const percent of [0.01, 0.29, 1.01, 12.5, 33.33, 100])
      expect(isProjectAdvancePercent(percent)).toBe(true);
    const data = workspace();
    data.quotePaymentTriggers[0]!.percent = 0.29;
    expect(render(data)).toContain('value="0.29"');
  });
});
