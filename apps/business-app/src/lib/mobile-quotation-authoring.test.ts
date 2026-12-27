import { beforeEach, expect, it, vi } from 'vitest';
import { deliverQuotationAuthoring } from '../app/api/mobile/editor/quotation-authoring';
import { POST } from '../app/api/mobile/editor/route';

const calls = vi.hoisted(() => ({
  context: vi.fn(),
  custom: vi.fn(),
  line: vi.fn(),
  package: vi.fn(),
  unexpected: vi.fn(),
}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: calls.context,
}));
vi.mock('../app/dashboard/execution/boq-actions', () => ({
  saveManualBoq: calls.unexpected,
}));
vi.mock('../app/dashboard/quotations/studio-actions', () => ({
  createStudioQuotation: calls.unexpected,
}));
vi.mock('../app/dashboard/quotations/construction-actions', () => ({
  saveFloorwiseSftEstimate: calls.unexpected,
  saveCustomBrandQuote: calls.custom,
}));
vi.mock('../app/dashboard/quotations/interior-actions', () => ({
  addInteriorStudioLine: calls.line,
}));
vi.mock('../app/dashboard/quotations/industry-package-actions', () => ({
  applyIndustryQuotationPackage: calls.package,
}));
vi.mock('../app/dashboard/execution/cutlist/actions', () => ({
  saveInteriorProject: calls.unexpected,
  saveInteriorDefaults: calls.unexpected,
}));
vi.mock('../app/dashboard/finance/actions', () => ({
  financeCommand: calls.unexpected,
}));
vi.mock('../app/dashboard/crm/leads/lead-project-actions', () => ({
  openOrCreateWonLeadProject: calls.unexpected,
}));
vi.mock('../app/dashboard/crm/actions', () => ({
  runCrmCommand: calls.unexpected,
}));
vi.mock('../app/dashboard/settings/payment-default-actions', () => ({
  saveConstructionPaymentDefaults: calls.unexpected,
}));
vi.mock('../app/api/mobile/editor/review', () => ({
  deliverRecord: calls.unexpected,
}));
vi.mock('../app/api/mobile/editor/site', () => ({
  deliverSite: calls.unexpected,
}));

const id = '11111111-1111-4111-8111-111111111111';
const org = '22222222-2222-4222-8222-222222222222';
const option = '33333333-3333-4333-8333-333333333333';
const version = 7;
const inputs = {
  'custom-brand': { id, version, ids: [option], areaSqft: '1250.25' },
  'interior-line': {
    id,
    version,
    room: 'Kitchen',
    item: 'Base cabinets',
    length: '8.25',
    width: '7.50',
    rate: '900',
    plywood: 'BWP',
    finish: 'Laminate',
    hardware: 'Soft close',
    door: 'Shaker',
    remarks: 'Retain this exact selection',
  },
  'interior-package': { id, version, packageId: option, quantity: '2' },
};
const kinds = ['custom-brand', 'interior-line', 'interior-package'] as const;
const send = (
  kind: string,
  input: unknown,
  headers: Record<string, string> = {},
  owner = id + ':' + org,
) =>
  POST(
    new Request('https://example.test/api/mobile/editor', {
      method: 'POST',
      headers: {
        origin: 'https://example.test',
        'x-business-editor': '1',
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({ owner, kind, input }),
    }),
  );
const all = () => [calls.custom, calls.line, calls.package, calls.unexpected];
beforeEach(() => {
  vi.resetAllMocks();
  calls.context.mockResolvedValue({ userId: id, organizationId: org });
  for (const save of [calls.custom, calls.line, calls.package])
    save.mockResolvedValue({ ok: true, id, version: 8, message: 'Saved.' });
});

it.each(kinds)(
  'delivers %s through the bound editor endpoint and accepts only its exact receipt',
  async (kind) => {
    const response = await send(kind, inputs[kind]);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      ok: true,
      id,
      version: 8,
      message: 'Saved.',
    });
    if (kind === 'custom-brand')
      expect(calls.custom).toHaveBeenCalledExactlyOnceWith(id, version, {
        ids: [option],
        areaSqft: '1250.25',
      });
    else if (kind === 'interior-line') {
      const { id: revisionId, ...entry } = inputs[kind];
      expect(calls.line).toHaveBeenCalledExactlyOnceWith({
        revisionId,
        ...entry,
      });
    } else
      expect(calls.package).toHaveBeenCalledExactlyOnceWith({
        revisionId: id,
        version,
        packageId: option,
        quantity: '2',
      });
    expect(all().reduce((count, fn) => count + fn.mock.calls.length, 0)).toBe(
      1,
    );
  },
);

it.each(kinds)(
  'rejects foreign owner and origin for %s before any action runs',
  async (kind) => {
    expect((await send(kind, inputs[kind], {}, org + ':' + id)).status).toBe(
      403,
    );
    expect(
      (await send(kind, inputs[kind], { origin: 'https://foreign.test' }))
        .status,
    ).toBe(403);
    expect(
      (await send(kind, inputs[kind], { 'x-business-editor': '0' })).status,
    ).toBe(403);
    for (const save of all()) expect(save).not.toHaveBeenCalled();
  },
);
it('requires a current authenticated account and denies arbitrary operation names', async () => {
  calls.context.mockResolvedValue(null);
  expect((await send('custom-brand', inputs['custom-brand'])).status).toBe(401);
  calls.context.mockResolvedValue({ userId: id, organizationId: org });
  expect(
    (await send('saveCustomBrandQuote', inputs['custom-brand'])).status,
  ).toBe(400);
  for (const save of all()) expect(save).not.toHaveBeenCalled();
});

it.each([
  {
    kind: 'custom-brand' as const,
    input: { ...inputs['custom-brand'], ids: [option, option] },
  },
  {
    kind: 'custom-brand' as const,
    input: { ...inputs['custom-brand'], ids: [] },
  },
  {
    kind: 'custom-brand' as const,
    input: { ...inputs['custom-brand'], areaSqft: '0' },
  },
  {
    kind: 'custom-brand' as const,
    input: { ...inputs['custom-brand'], rate: '1' },
  },
  {
    kind: 'interior-line' as const,
    input: { ...inputs['interior-line'], length: '-1' },
  },
  {
    kind: 'interior-line' as const,
    input: { ...inputs['interior-line'], room: 'x' },
  },
  {
    kind: 'interior-line' as const,
    input: { ...inputs['interior-line'], version: 1.5 },
  },
  {
    kind: 'interior-package' as const,
    input: { ...inputs['interior-package'], packageId: 'foreign-path' },
  },
  {
    kind: 'interior-package' as const,
    input: { ...inputs['interior-package'], quantity: '1000001' },
  },
  {
    kind: 'interior-package' as const,
    input: { ...inputs['interior-package'], version: Number.MAX_SAFE_INTEGER },
  },
])(
  'rejects an invalid immutable $kind payload before mutation',
  async ({ kind, input }) => {
    expect((await deliverQuotationAuthoring(kind, input)).status).toBe(422);
    for (const save of all()) expect(save).not.toHaveBeenCalled();
  },
);

it.each(kinds)(
  'holds %s when a returned acknowledgement cannot identify the committed submission',
  async (kind) => {
    const save =
      kind === 'custom-brand'
        ? calls.custom
        : kind === 'interior-line'
          ? calls.line
          : calls.package;
    for (const result of [
      null,
      { id, version: 8 },
      { ok: true },
      { ok: true, id: org, version: 8 },
      { ok: true, id, version: 7 },
      { ok: true, id, version: 9 },
    ]) {
      save.mockResolvedValueOnce(result);
      const before = save.mock.calls.length;
      const response = await deliverQuotationAuthoring(kind, inputs[kind]);
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ ok: false });
      expect(save.mock.calls.length).toBe(before + 1);
    }
  },
);
it.each([401, 403, 409, 422, 503])(
  'preserves known authoring status %s without retrying',
  async (status) => {
    calls.custom.mockResolvedValue({
      ok: false,
      status,
      message: 'Review the original submission.',
    });
    const response = await deliverQuotationAuthoring(
      'custom-brand',
      inputs['custom-brand'],
    );
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({
      ok: false,
      message: 'Review the original submission.',
    });
    expect(calls.custom).toHaveBeenCalledOnce();
  },
);
it('does not retry a thrown delivery error or turn an unclassified failure into an acknowledgement', async () => {
  calls.line.mockRejectedValue(new Error('Connection lost after commit'));
  expect(
    (await deliverQuotationAuthoring('interior-line', inputs['interior-line']))
      .status,
  ).toBe(503);
  expect(calls.line).toHaveBeenCalledOnce();
  calls.package.mockResolvedValue({ ok: false, message: 'Unconfirmed.' });
  expect(
    (
      await deliverQuotationAuthoring(
        'interior-package',
        inputs['interior-package'],
      )
    ).status,
  ).toBe(503);
  expect(calls.package).toHaveBeenCalledOnce();
});
