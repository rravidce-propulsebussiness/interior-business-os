import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ context: vi.fn(), load: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.context,
}));
vi.mock('../app/dashboard/quotations/[id]/studio/studio-data', () => ({
  loadQuotationStudio: mock.load,
}));
import { loadQuotationWorkspace } from '../app/dashboard/quotations/mobile-quotation-workspace';

const user = '11111111-1111-4111-8111-111111111111';
const organization = '22222222-2222-4222-8222-222222222222';
const revision = '33333333-3333-4333-8333-333333333333';
const quotation = '44444444-4444-4444-8444-444444444444';
function result() {
  return {
    userId: user,
    organizationId: organization,
    shell: { companyName: 'Authorized company' },
    data: {
      organizationId: organization,
      revisionId: revision,
      quotationId: quotation,
      revisionVersion: 8,
      revisionStatus: 'draft',
      permissions: {
        view: true,
        edit: true,
        price: false,
        share: false,
        create: true,
        discount: false,
      },
      quotationActions: {
        customBrand: false,
        interiorLine: true,
        interiorPackage: false,
      },
      lines: [],
      quoteNumber: 'Q-100',
    },
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  mock.context.mockResolvedValue({
    userId: user,
    organizationId: organization,
  });
  mock.load.mockResolvedValue(result());
});
describe('saved quotation module boundary', () => {
  it('binds the detail and independent grant to the same revision scope and permission mask', async () => {
    const value = await loadQuotationWorkspace(user, organization, revision);
    expect(mock.load).toHaveBeenCalledExactlyOnceWith(revision);
    expect(value).toEqual({
      access: {
        organizationId: organization,
        revisionId: revision,
        quotationId: quotation,
        revisionVersion: 8,
        revisionStatus: 'draft',
        permissions: result().data.permissions,
        quotationActions: result().data.quotationActions,
      },
      details: [{ id: revision, data: result().data }],
    });
  });
  it('does not load invalid or foreign requested scope', async () => {
    expect(
      await loadQuotationWorkspace(user, organization, 'invalid'),
    ).toBeNull();
    expect(
      await loadQuotationWorkspace('another', organization, revision),
    ).toBeNull();
    expect(await loadQuotationWorkspace(user, 'another', revision)).toBeNull();
    expect(mock.load).not.toHaveBeenCalled();
  });
  it('rejects missing, foreign, stale-state and malformed revision contracts', async () => {
    for (const change of [
      { userId: 'another' },
      { organizationId: 'another' },
      { data: { ...result().data, organizationId: 'another' } },
      { data: { ...result().data, revisionId: quotation } },
      { data: { ...result().data, quotationId: 'invalid' } },
      { data: { ...result().data, revisionVersion: 0 } },
      { data: { ...result().data, revisionVersion: 1.2 } },
      { data: { ...result().data, revisionStatus: 'superseded' } },
      { data: { ...result().data, revisionStatus: 'cancelled' } },
      { data: { ...result().data, quotationActions: undefined } },
      { data: { ...result().data, quotationActions: { customBrand: true } } },
      {
        data: {
          ...result().data,
          quotationActions: {
            ...result().data.quotationActions,
            interiorLine: 'true',
          },
        },
      },
      {
        data: {
          ...result().data,
          quotationActions: {
            ...result().data.quotationActions,
            arbitraryAction: true,
          },
        },
      },
      {
        data: {
          ...result().data,
          permissions: { ...result().data.permissions, view: false },
        },
      },
      {
        data: {
          ...result().data,
          permissions: { ...result().data.permissions, edit: 'true' },
        },
      },
      {
        data: {
          ...result().data,
          permissions: { ...result().data.permissions, unrecognized: true },
        },
      },
    ]) {
      mock.load.mockResolvedValue({ ...result(), ...change });
      expect(
        await loadQuotationWorkspace(user, organization, revision),
      ).toBeNull();
    }
    mock.load.mockResolvedValue(null);
    expect(
      await loadQuotationWorkspace(user, organization, revision),
    ).toBeNull();
  });
  it('keeps issued revisions read-only as declared and propagates transient loader failure', async () => {
    const saved = result();
    saved.data.revisionStatus = 'issued';
    saved.data.permissions.edit = false;
    mock.load.mockResolvedValue(saved);
    expect(
      (await loadQuotationWorkspace(user, organization, revision))?.access,
    ).toMatchObject({
      revisionStatus: 'issued',
      permissions: { edit: false, price: false },
    });
    mock.load.mockRejectedValue(new Error('Temporary database failure'));
    await expect(
      loadQuotationWorkspace(user, organization, revision),
    ).rejects.toThrow('Temporary database failure');
  });
});
