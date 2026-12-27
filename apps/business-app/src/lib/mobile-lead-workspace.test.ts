import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ context: vi.fn(), detail: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.context,
}));
vi.mock('../app/dashboard/crm/leads/lead-detail-data', () => ({
  loadLeadDetail: mock.detail,
}));
import { loadLeadWorkspace } from '../app/dashboard/crm/leads/mobile-lead-workspace';

const id = '11111111-1111-4111-8111-111111111111';
function result() {
  return {
    userId: 'user',
    organizationId: 'org',
    shell: { internal: 'not transferred' },
    props: {
      lead: { id, organization_id: 'org', version: 12, lifecycle: 'open' },
      permissions: { view: true, manage: false },
      history: [
        { id: '22222222-2222-4222-8222-222222222222', body: 'Saved note' },
      ],
      historyTotal: 1,
      historyPage: 1,
    },
  };
}
describe('scoped lead detail and indexed activity transfer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.context.mockResolvedValue({ userId: 'user', organizationId: 'org' });
    mock.detail.mockResolvedValue(result());
  });
  it('limits saved quotation defaults to authorized classified services and uses shared floor parsing', async () => {
    for (const [quote, category, expected] of [
      [true, 'construction', { industryKey: 'construction', floorCount: 2 }],
      [true, 'interior', { industryKey: 'interior', floorCount: null }],
      [false, 'construction', undefined],
      [true, 'combined', undefined],
      [true, null, undefined],
    ] as const) {
      const source = result();
      mock.detail.mockResolvedValue({
        ...source,
        props: {
          ...source.props,
          lead: { ...source.props.lead, requirements: { floors: 'G+1' } },
          permissions: { view: true, quote },
          category,
          serviceOptions: ['construction', 'interior'],
        },
      });
      const value = await loadLeadWorkspace('user', 'org', id);
      const data = value?.details[0]?.data;
      if (expected) expect(data).toHaveProperty('quoteDefaults', expected);
      else expect(data).not.toHaveProperty('quoteDefaults');
    }
  });
  it('separates activities from the single detail so pagination need not decode the entire history', async () => {
    const source = result();
    mock.detail.mockResolvedValue(source);
    const value = await loadLeadWorkspace('user', 'org', id);
    expect(mock.detail).toHaveBeenCalledExactlyOnceWith(id, {
      fullHistory: true,
    });
    expect(value).toMatchObject({
      access: {
        leadId: id,
        organizationId: 'org',
        permissions: { view: true, manage: false },
      },
      details: [
        {
          id,
          data: { lead: { id, version: 12 }, historyTotal: 1, historyPage: 1 },
        },
      ],
      activities: source.props.history,
    });
    expect(value?.details[0]?.data).not.toHaveProperty('history');
    expect(value).not.toHaveProperty('shell');
    expect(source.props.history).toHaveLength(1);
  });
  it('never loads a foreign workspace or malformed lead', async () => {
    expect(await loadLeadWorkspace('other', 'org', id)).toBeNull();
    expect(await loadLeadWorkspace('user', 'other', id)).toBeNull();
    expect(await loadLeadWorkspace('user', 'org', 'bad')).toBeNull();
    expect(mock.detail).not.toHaveBeenCalled();
  });
  it('rejects mismatched returned identities and revoked view permission', async () => {
    for (const change of [
      (value: ReturnType<typeof result>) => {
        value.userId = 'other';
      },
      (value: ReturnType<typeof result>) => {
        value.organizationId = 'other';
      },
      (value: ReturnType<typeof result>) => {
        value.props.lead.id = 'other';
      },
      (value: ReturnType<typeof result>) => {
        value.props.lead.organization_id = 'other';
      },
      (value: ReturnType<typeof result>) => {
        value.props.permissions.view = false;
      },
    ]) {
      const value = result();
      change(value);
      mock.detail.mockResolvedValue(value);
      expect(await loadLeadWorkspace('user', 'org', id)).toBeNull();
    }
  });
});
