import { beforeEach, expect, it, vi } from 'vitest';
import { deliverQuotationConditions } from '../app/api/mobile/editor/conditions';
import { POST } from '../app/api/mobile/editor/route';

const endpoint = vi.hoisted(() => ({ save: vi.fn() }));
const auth = vi.hoisted(() => ({ context: vi.fn(), unexpected: vi.fn() }));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: auth.context,
}));
vi.mock('../app/dashboard/execution/boq-actions', () => ({
  saveManualBoq: auth.unexpected,
}));
vi.mock('../app/dashboard/quotations/studio-actions', () => ({
  createStudioQuotation: auth.unexpected,
}));
vi.mock('../app/dashboard/quotations/construction-actions', () => ({
  saveFloorwiseSftEstimate: auth.unexpected,
}));
vi.mock('../app/dashboard/execution/cutlist/actions', () => ({
  saveInteriorProject: auth.unexpected,
  saveInteriorDefaults: auth.unexpected,
}));
vi.mock('../app/dashboard/finance/actions', () => ({
  financeCommand: auth.unexpected,
}));
vi.mock('../app/dashboard/crm/leads/lead-project-actions', () => ({
  openOrCreateWonLeadProject: auth.unexpected,
}));
vi.mock('../app/dashboard/crm/actions', () => ({
  runCrmCommand: auth.unexpected,
}));
vi.mock('../app/dashboard/settings/payment-default-actions', () => ({
  saveConstructionPaymentDefaults: auth.unexpected,
}));
vi.mock('../app/api/mobile/editor/review', () => ({
  deliverRecord: auth.unexpected,
}));
vi.mock('../app/api/mobile/editor/site', () => ({
  deliverSite: auth.unexpected,
}));
vi.mock('../app/dashboard/quotations/[id]/conditions/route', () => ({
  POST: endpoint.save,
}));

const id = 'a77cd188-23db-47af-b9e5-2598bf29ebcb';
const other = 'b77cd188-23db-47af-b9e5-2598bf29ebcb';
const request = () =>
  new Request('https://example.test/api/mobile/editor', {
    method: 'POST',
    headers: {
      origin: 'https://example.test',
      cookie: 'test-session',
      'content-type': 'application/json',
      'content-length': '6000000',
      'x-mobile-revision': '999',
    },
    body: '{}',
  });

beforeEach(() => {
  endpoint.save.mockReset();
  auth.context.mockReset();
  auth.context.mockResolvedValue({ userId: id, organizationId: other });
  auth.unexpected.mockReset();
  endpoint.save.mockImplementation(async () =>
    Response.json({ id, version: 8, message: 'Section saved.' }),
  );
});

const envelope = () => ({
  owner: id + ':' + other,
  kind: 'conditions',
  input: { id, version: 7, conditions: { kind: 'terms' } },
});
const send = (
  value: unknown = envelope(),
  origin = 'https://example.test',
  bridge = '1',
) =>
  POST(
    new Request('https://example.test/api/mobile/editor', {
      method: 'POST',
      headers: {
        origin,
        'x-business-editor': bridge,
        'content-type': 'application/json',
      },
      body: JSON.stringify(value),
    }),
  );

it('routes a scoped conditions envelope through the existing authenticated editor endpoint', async () => {
  const response = await send();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ ok: true, id, version: 8 });
  expect(endpoint.save).toHaveBeenCalledOnce();
  expect(auth.unexpected).not.toHaveBeenCalled();
});

it.each([
  {
    patch: { owner: other + ':' + id },
    origin: 'https://example.test',
    bridge: '1',
  },
  { patch: {}, origin: 'https://foreign.test', bridge: '1' },
  { patch: {}, origin: 'https://example.test', bridge: '0' },
])(
  'rejects an unbound section request before invoking any mutation',
  async ({ patch, origin, bridge }) => {
    expect(
      (await send({ ...envelope(), ...patch }, origin, bridge)).status,
    ).toBe(403);
    expect(endpoint.save).not.toHaveBeenCalled();
    expect(auth.unexpected).not.toHaveBeenCalled();
  },
);

it('requires a current authenticated owner for a section submission', async () => {
  auth.context.mockResolvedValue(null);
  expect((await send()).status).toBe(401);
  expect(endpoint.save).not.toHaveBeenCalled();
  expect(auth.unexpected).not.toHaveBeenCalled();
});

it.each(['terms', 'payments'] as const)(
  'delivers the %s section without changing its captured version or payload',
  async (kind) => {
    const conditions =
      kind === 'terms'
        ? {
            kind,
            customerNotes: 'Retained text '.repeat(3000),
            discount: { kind: 'none', value: '0' },
          }
        : {
            kind,
            stages: [{ name: 'First stage', percent: '100' }],
            program: { floors: ['Ground'] },
          };
    const response = await deliverQuotationConditions(request(), {
      id,
      version: 7,
      conditions,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      id,
      version: 8,
      message: 'Section saved.',
    });
    expect(endpoint.save).toHaveBeenCalledOnce();
    const [forwarded, route] = endpoint.save.mock.calls[0]!;
    expect(await forwarded.json()).toEqual(conditions);
    expect(forwarded.headers.get('x-mobile-revision')).toBe('7');
    expect(forwarded.headers.has('content-length')).toBe(false);
    expect(forwarded.headers.get('origin')).toBe('https://example.test');
    expect(forwarded.headers.get('cookie')).toBe('test-session');
    expect(await route.params).toEqual({ id });
  },
);

it.each([
  { id, version: 0, conditions: { kind: 'terms' } },
  { id, version: 1.5, conditions: { kind: 'terms' } },
  { id: 'foreign-path', version: 7, conditions: { kind: 'terms' } },
  { id, version: 7, conditions: { kind: 'issue' } },
  { id, version: 7, conditions: { kind: 'terms' }, replaceAll: true },
])(
  'rejects an invalid typed submission before calling the existing handler',
  async (input) => {
    expect((await deliverQuotationConditions(request(), input)).status).toBe(
      422,
    );
    expect(endpoint.save).not.toHaveBeenCalled();
  },
);

it('retains the conditions endpoint size bound', async () => {
  const response = await deliverQuotationConditions(request(), {
    id,
    version: 7,
    conditions: { kind: 'terms', additional: 'x'.repeat(300000) },
  });
  expect(response.status).toBe(413);
  expect(endpoint.save).not.toHaveBeenCalled();
});

it.each([401, 403, 404, 409, 422, 500])(
  'preserves denial or conflict (%s) without replaying the section',
  async (status) => {
    endpoint.save.mockResolvedValue(
      Response.json({ message: 'Review this section.' }, { status }),
    );
    const response = await deliverQuotationConditions(request(), {
      id,
      version: 7,
      conditions: { kind: 'payments' },
    });
    expect(response.status).toBe(status === 404 ? 403 : status);
    expect(await response.json()).toEqual({
      ok: false,
      message: 'Review this section.',
    });
    expect(endpoint.save).toHaveBeenCalledOnce();
  },
);

it.each([
  { id: other, version: 8 },
  { id },
  { id, version: 7 },
  { id, version: 9 },
])(
  'keeps a submission unconfirmed when the acknowledgement does not match it',
  async (acknowledgement) => {
    endpoint.save.mockResolvedValue(Response.json(acknowledgement));
    const response = await deliverQuotationConditions(request(), {
      id,
      version: 7,
      conditions: { kind: 'terms' },
    });
    expect(response.status).toBe(503);
    expect((await response.json()).ok).toBe(false);
    expect(endpoint.save).toHaveBeenCalledOnce();
  },
);

it('does not replay an interrupted response', async () => {
  endpoint.save.mockRejectedValue(Error('connection interrupted'));
  const response = await deliverQuotationConditions(request(), {
    id,
    version: 7,
    conditions: { kind: 'terms' },
  });
  expect(response.status).toBe(503);
  expect((await response.json()).ok).toBe(false);
  expect(endpoint.save).toHaveBeenCalledOnce();
});
