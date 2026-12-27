import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareUniversalLeadCreate } from '@business-os/core/universal-lead-create';
import {
  leadCreateCatalog,
  leadCreateIds as ids,
  leadCreateRaw,
} from '../../../../../../../packages/core/src/universal-lead-create.test-support';

const state = vi.hoisted(() => ({
  services: vi.fn(),
  save: vi.fn(),
  duplicates: vi.fn(),
  search: vi.fn(),
  revalidate: vi.fn(),
  refresh: vi.fn(),
  source: {} as { id: string; key: string } | null,
  stage: {} as { id: string; outcome: string } | null,
  membership: [] as { industry_id: string }[],
}));
vi.mock('next/cache', () => ({ revalidatePath: state.revalidate }));
vi.mock('@/lib/lead-refresh', () => ({ refreshLeadDevices: state.refresh }));
vi.mock('../service', async () => {
  const { z } = await import('zod');
  return {
    crmServices: state.services,
    resultSchema: z.object({
      rows: z.array(z.record(z.string(), z.unknown())),
      total: z.number(),
      page: z.number(),
    }),
  };
});
import { createQuickLead } from './quick-add-action';

beforeEach(() => {
  vi.resetAllMocks();
  state.source = { id: ids.source, key: 'manual' };
  state.stage = { id: ids.stage, outcome: 'open' };
  state.membership = [
    { industry_id: ids.construction },
    { industry_id: ids.interior },
  ];
  state.save.mockResolvedValue(ids.lead);
  state.duplicates.mockResolvedValue({ leads: [], customers: [] });
  state.search.mockResolvedValue({ rows: [], total: 0, page: 1 });
  state.refresh.mockResolvedValue(undefined);
  state.services.mockImplementation(async () => ({
    org: ids.org,
    client: {
      from: (table: string) => {
        if (table === 'organization_industries')
          return {
            select: () => ({
              eq: () =>
                Promise.resolve({ data: state.membership, error: null }),
            }),
          };
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({
            data: table === 'lead_sources' ? state.source : state.stage,
            error: null,
          }),
        };
        return query;
      },
    },
    repository: {
      industries: async () =>
        leadCreateCatalog().services.map((entry) => ({
          id: entry.industryId,
          key: entry.industryKey,
          name: entry.name,
        })),
    },
    crm: {
      save: state.save,
      duplicates: state.duplicates,
      search: state.search,
    },
  }));
});

describe('retained quick-add action after pure intake extraction', () => {
  it.each(['construction', 'interior'] as const)(
    'keeps the canonical %s payload and authorization/refresh sequence',
    async (service) => {
      const input = leadCreateRaw(service),
        before = structuredClone(input);
      const result = await createQuickLead(input);
      expect(result).toEqual({ ok: true, message: 'Lead added to All Leads.' });
      expect(state.services).toHaveBeenCalledWith('lead.create');
      expect(state.save).toHaveBeenCalledExactlyOnceWith(
        'leads',
        prepareUniversalLeadCreate(input, leadCreateCatalog()),
      );
      expect(state.duplicates).toHaveBeenCalledExactlyOnceWith(
        input.phone.trim(),
        input.email.trim(),
      );
      expect(state.refresh).toHaveBeenCalledWith(ids.org);
      expect(state.revalidate).toHaveBeenCalledWith('/dashboard/crm/leads');
      expect(input).toEqual(before);
    },
  );
  it('validates incomplete raw input before authorization or writer calls', async () => {
    const result = await createQuickLead({ ...leadCreateRaw(), name: '' });
    expect(result.ok).toBe(false);
    expect(state.services).not.toHaveBeenCalled();
    expect(state.save).not.toHaveBeenCalled();
  });
  it('keeps enabled-company service verification', async () => {
    state.membership = [{ industry_id: ids.interior }];
    expect(await createQuickLead(leadCreateRaw())).toEqual({
      ok: false,
      message: 'This service is not enabled for your company.',
    });
    expect(state.save).not.toHaveBeenCalled();
  });
  it.each(['inactive-source', 'closed-stage', 'propulse-source'] as const)(
    'retains %s rejection before duplicate or writer calls',
    async (kind) => {
      if (kind === 'inactive-source') state.source = null;
      if (kind === 'closed-stage')
        state.stage = { id: ids.stage, outcome: 'won' };
      if (kind === 'propulse-source')
        state.source = { id: ids.source, key: 'propulse_marketplace' };
      expect((await createQuickLead(leadCreateRaw())).ok).toBe(false);
      expect(state.duplicates).not.toHaveBeenCalled();
      expect(state.save).not.toHaveBeenCalled();
    },
  );
  it.each(['leads', 'customers'] as const)(
    'keeps existing %s contact preflight separate from submission receipts',
    async (kind) => {
      state.duplicates.mockResolvedValue({
        leads: [],
        customers: [],
        [kind]: [{ id: ids.lead }],
      });
      expect(await createQuickLead(leadCreateRaw())).toEqual({
        ok: false,
        message:
          'A matching phone number or email already exists in this company CRM.',
      });
      expect(state.save).not.toHaveBeenCalled();
    },
  );
  it('still checks configured required/type/choice fields before saving', async () => {
    state.search.mockResolvedValue({
      rows: [
        {
          id: ids.field,
          name: 'Access',
          key: 'access',
          active: true,
          sort_order: 0,
          required: true,
          industry_id: null,
          field_type: 'select',
          options: ['yes', 'no'],
        },
      ],
      total: 1,
      page: 1,
    });
    expect((await createQuickLead(leadCreateRaw())).ok).toBe(false);
    expect(
      (
        await createQuickLead({
          ...leadCreateRaw(),
          extraRequirements: { access: 'other' },
        })
      ).ok,
    ).toBe(false);
    expect(state.save).not.toHaveBeenCalled();
    expect(
      (
        await createQuickLead({
          ...leadCreateRaw(),
          extraRequirements: { access: 'yes' },
        })
      ).ok,
    ).toBe(true);
    expect(state.save.mock.calls[0]![1].requirements.access).toBe('yes');
  });
  it('preserves construction area and PIN validation without normalizing the supplied draft', async () => {
    const input = leadCreateRaw();
    if (!('construction' in input))
      throw new Error('Construction fixture required');
    const invalid = {
      ...input,
      pincode: '123',
      construction: { ...input.construction, plotArea: '0' },
    };
    const before = structuredClone(invalid);
    expect((await createQuickLead(invalid)).ok).toBe(false);
    expect(state.save).not.toHaveBeenCalled();
    expect(invalid).toEqual(before);
  });
});
