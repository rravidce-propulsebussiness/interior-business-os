import { beforeEach, expect, it, vi } from 'vitest';
import { classifyLead } from '../app/dashboard/crm/leads/[id]/lead-category-actions';

const state = vi.hoisted(() => ({
  service: vi.fn(),
  save: vi.fn(),
  memberships: vi.fn(),
  industries: vi.fn(),
  lead: vi.fn(),
  filter: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: state.revalidate }));
vi.mock('../app/dashboard/crm/service', () => ({ crmServices: state.service }));

const org = '11111111-1111-4111-8111-111111111111';
const leadId = '22222222-2222-4222-8222-222222222222';
const industryId = '33333333-3333-4333-8333-333333333333';
const input = { leadId, version: 8, category: 'interior' };
const raw = {
  id: leadId,
  version: 8,
  lifecycle: 'open',
  project_size: null,
  service_type: '3bhk',
};

beforeEach(() => {
  vi.resetAllMocks();
  state.memberships.mockResolvedValue({
    data: [{ industry_id: industryId }],
    error: null,
  });
  state.industries.mockResolvedValue([
    { id: industryId, key: 'interior_design', status: 'active' },
  ]);
  state.lead.mockResolvedValue({ data: { ...raw }, error: null });
  state.save.mockResolvedValue(leadId);
  state.service.mockResolvedValue({
    org,
    repository: { industries: state.industries },
    crm: { save: state.save },
    client: {
      from(table: string) {
        const query = {
          select() {
            return query;
          },
          eq(key: string, value: string) {
            state.filter(table, key, value);
            return query;
          },
          maybeSingle: state.lead,
          then(
            resolve: (value: unknown) => unknown,
            reject: (error: unknown) => unknown,
          ) {
            return state.memberships().then(resolve, reject);
          },
        };
        return query;
      },
    },
  });
});

it('uses the existing versioned CRM writer, retains legacy requirements and confirms the exact lead', async () => {
  expect(await classifyLead(input)).toEqual({
    ok: true,
    message: 'Service category updated.',
  });
  expect(state.service).toHaveBeenCalledExactlyOnceWith('lead.manage');
  expect(state.filter).toHaveBeenCalledWith('leads', 'organization_id', org);
  expect(state.filter).toHaveBeenCalledWith('leads', 'id', leadId);
  expect(state.filter).toHaveBeenCalledWith(
    'organization_industries',
    'organization_id',
    org,
  );
  expect(state.save).toHaveBeenCalledExactlyOnceWith('leads', {
    id: leadId,
    version: 8,
    industry_id: industryId,
    service_type: 'Interiors',
    project_size: '3bhk',
  });
  expect(state.revalidate.mock.calls).toEqual([
    ['/dashboard/crm/leads'],
    ['/dashboard/crm/leads/' + leadId],
  ]);
});

it('preserves explicit project requirements while classifying the service', async () => {
  state.lead.mockResolvedValue({
    data: { ...raw, project_size: '2000 sq ft' },
  });
  expect((await classifyLead(input)).ok).toBe(true);
  expect(state.save.mock.calls[0]![1]).not.toHaveProperty('project_size');
});

it.each([
  { version: 0 },
  { version: '8' },
  { version: 2147483648 },
  { leadId: 'invalid' },
  { category: 'unknown' },
  { organizationId: org },
  { action: 'delete' },
])(
  'rejects invalid or widened command fields before reading or writing: %j',
  async (patch) => {
    expect((await classifyLead({ ...input, ...patch })).ok).toBe(false);
    expect(state.service).not.toHaveBeenCalled();
    expect(state.save).not.toHaveBeenCalled();
  },
);

it.each([{ version: 9 }, { lifecycle: 'archived' }])(
  'holds a changed or archived lead without changing its source version: %j',
  async (patch) => {
    state.lead.mockResolvedValue({ data: { ...raw, ...patch } });
    expect((await classifyLead(input)).ok).toBe(false);
    expect(state.save).not.toHaveBeenCalled();
  },
);

it.each(['inactive', 'archived'])(
  'rejects disabled company industry %s',
  async (status) => {
    state.industries.mockResolvedValue([
      { id: industryId, key: 'interior_design', status },
    ]);
    expect((await classifyLead(input)).ok).toBe(false);
    expect(state.save).not.toHaveBeenCalled();
  },
);

it('holds missing membership, missing records, lookup failures and current permission denial', async () => {
  state.memberships.mockResolvedValueOnce({ data: [], error: null });
  expect((await classifyLead(input)).ok).toBe(false);
  state.memberships.mockResolvedValueOnce({
    data: null,
    error: { code: 'unavailable' },
  });
  expect((await classifyLead(input)).ok).toBe(false);
  state.lead.mockResolvedValueOnce({ data: null, error: null });
  expect((await classifyLead(input)).ok).toBe(false);
  state.lead.mockResolvedValueOnce({
    data: raw,
    error: { code: 'unavailable' },
  });
  expect((await classifyLead(input)).ok).toBe(false);
  state.service.mockRejectedValueOnce(new Error('permission changed'));
  expect((await classifyLead(input)).ok).toBe(false);
  expect(state.save).not.toHaveBeenCalled();
});

it.each([null, undefined, false, industryId])(
  'never confirms an absent or mismatched write acknowledgement: %j',
  async (receipt) => {
    state.save.mockResolvedValue(receipt);
    expect(await classifyLead(input)).toEqual({
      ok: false,
      message: 'The service change was not confirmed.',
    });
    expect(state.revalidate).not.toHaveBeenCalled();
  },
);
