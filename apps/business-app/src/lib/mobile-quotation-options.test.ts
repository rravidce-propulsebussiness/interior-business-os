import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from '../app/api/mobile/quotation-options/route';
const mock = vi.hoisted(() => ({ service: vi.fn(), choices: vi.fn() }));
vi.mock('../app/dashboard/commercial/service', () => ({
  commercialServices: mock.service,
}));
vi.mock('../app/dashboard/quotations/new/choices', () => ({
  quotationChoices: mock.choices,
}));
vi.mock('@/lib/whatsapp-cloud', () => ({
  privateHeaders: { 'cache-control': 'private, no-store' },
  validSameOrigin: (req: Request) =>
    req.headers.get('origin') === 'https://example.org',
}));
function load(
  owner = 'user:company',
  version = '',
  origin = 'https://example.org',
) {
  return GET(
    new Request(
      'https://example.org/api/mobile/quotation-options?version=' + version,
      { headers: { origin, 'X-Workspace-Scope': owner } },
    ),
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  mock.service.mockResolvedValue({
    context: { userId: 'user' },
    org: 'company',
    allowed: () => false,
    repository: {
      organization: async () => ({ default_currency: 'INR' }),
      industries: async () => [],
    },
  });
  mock.choices.mockResolvedValue({
    pricing: null,
    enabledIndustries: [],
    leads: [{ name: 'Test', requirements: 'private' }],
  });
});
it('rejects cross-origin and cross-workspace reads before loading customers', async () => {
  expect(
    (await load('user:company', '', 'https://other.example.org')).status,
  ).toBe(403);
  expect(mock.service).not.toHaveBeenCalled();
  for (const scope of ['other:company', 'user:other', ''])
    expect((await load(scope)).status).toBe(403);
  expect(mock.choices).not.toHaveBeenCalled();
});
it('rechecks permissions before confirming unchanged inputs and returns deletions', async () => {
  const first = await load();
  expect(first.headers.get('cache-control')).toContain('no-store');
  const { version, options } = await first.json();
  expect(options.leads).toEqual([{ name: 'Test' }]);
  expect(options.canPrepareWithoutLead).toBe(false);
  expect(await (await load(undefined, version)).json()).toEqual({
    mobileScope: 'user:company',
    version,
    offlineSeconds: 604800,
  });
  expect(mock.service).toHaveBeenCalledTimes(2);
  expect(mock.service).toHaveBeenCalledWith('quotation.create', 'quotation');
  mock.choices.mockResolvedValue({
    pricing: null,
    enabledIndustries: [],
    leads: [],
  });
  const changed = await (await load(undefined, version)).json();
  expect(changed.version).not.toEqual(version);
  expect(changed.options.leads).toEqual([]);
});
