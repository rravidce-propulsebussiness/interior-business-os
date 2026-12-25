import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  requireAuthenticatedUser: vi.fn(),
  activeOrganization: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mocks.activeOrganization,
  serverServices: async () => ({
    client: { rpc: mocks.rpc },
    authorization: {
      requireAuthenticatedUser: mocks.requireAuthenticatedUser,
    },
  }),
}));

import {
  commitProjectCommercial,
  lookupProjectCommercialReceipt,
} from './project-commercial-receipt-actions';

const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const actor = '11111111-1111-4111-8111-111111111111';
const project = '22222222-2222-4222-8222-222222222222';
const contract = '33333333-3333-4333-8333-333333333333';
const invoice = '44444444-4444-4444-8444-444444444444';
const lead = '55555555-5555-4555-8555-555555555555';
const quotation = '66666666-6666-4666-8666-666666666666';
const submission = '77777777-7777-4777-8777-777777777777';

describe('project commercial idempotent receipts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedUser.mockResolvedValue({ id: actor });
    mocks.activeOrganization.mockResolvedValue({ organizationId: org });
  });

  it('commits advance_waive, advance_proforma and quote_link cleanly', async () => {
    const waiveReceipt = {
      action: 'advance_waive',
      contract_id: contract,
      waived: 1,
    };
    mocks.rpc.mockResolvedValueOnce({ data: waiveReceipt, error: null });
    const waive = await commitProjectCommercial(
      {
        projectId: project,
        action: 'advance_waive',
        input: { reason: 'Advance received offline via verified cash.' },
      },
      submission,
    );
    expect(waive).toEqual({
      ok: true,
      projectId: project,
      action: 'advance_waive',
      submissionId: submission,
      receipt: waiveReceipt,
      message: 'Project commercial decision confirmed.',
    });

    const proformaReceipt = {
      action: 'advance_proforma',
      invoice_id: invoice,
    };
    mocks.rpc.mockResolvedValueOnce({ data: proformaReceipt, error: null });
    const proforma = await commitProjectCommercial(
      {
        projectId: project,
        action: 'advance_proforma',
        input: { percent: 25.5 },
      },
      submission,
    );
    expect(proforma.ok).toBe(true);
    expect(proforma.receipt).toEqual(proformaReceipt);

    const linkReceipt = {
      action: 'quote_link',
      lead_id: lead,
      quotation_id: quotation,
      source_project_id: project,
    };
    mocks.rpc.mockResolvedValueOnce({ data: linkReceipt, error: null });
    const linked = await commitProjectCommercial(
      {
        projectId: project,
        action: 'quote_link',
        input: {
          lead_id: lead,
          quotation_id: quotation,
          source_project_id: project,
        },
      },
      submission,
    );
    expect(linked.ok).toBe(true);
    expect(linked.receipt).toEqual(linkReceipt);
  });

  it('reads absent receipts without mutation and validates decimal bounds', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
    const missing = await lookupProjectCommercialReceipt(
      {
        projectId: project,
        action: 'advance_waive',
        input: { reason: 'Advance received offline via verified cash.' },
      },
      submission,
    );
    expect(missing).toEqual({
      ok: false,
      message: 'No confirmed project commercial receipt found.',
    });

    const badPercent = await commitProjectCommercial(
      {
        projectId: project,
        action: 'advance_proforma',
        input: { percent: 12.345 },
      },
      submission,
    );
    expect(badPercent.ok).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
});
