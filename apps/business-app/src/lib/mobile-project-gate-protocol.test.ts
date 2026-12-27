import { beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  context: vi.fn(),
  gate: vi.fn(),
  site: vi.fn(),
  unexpected: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.context,
}));
vi.mock('../app/dashboard/execution/boq-actions', () => ({
  saveManualBoq: mock.unexpected,
}));
vi.mock('../app/dashboard/quotations/studio-actions', () => ({
  createStudioQuotation: mock.unexpected,
}));
vi.mock('../app/dashboard/quotations/construction-actions', () => ({
  saveFloorwiseSftEstimate: mock.unexpected,
}));
vi.mock('../app/dashboard/execution/cutlist/actions', () => ({
  saveInteriorProject: mock.unexpected,
  saveInteriorDefaults: mock.unexpected,
}));
vi.mock('../app/dashboard/finance/actions', () => ({
  financeCommand: mock.unexpected,
}));
vi.mock('../app/dashboard/crm/leads/lead-project-actions', () => ({
  openOrCreateWonLeadProject: mock.unexpected,
}));
vi.mock('../app/dashboard/crm/actions', () => ({
  runCrmCommand: mock.unexpected,
}));
vi.mock('../app/dashboard/settings/payment-default-actions', () => ({
  saveConstructionPaymentDefaults: mock.unexpected,
}));
vi.mock('../app/api/mobile/editor/review', () => ({
  deliverRecord: mock.unexpected,
}));
vi.mock('../app/api/mobile/editor/site', () => ({ deliverSite: mock.site }));
vi.mock('../app/api/mobile/editor/project-gate', () => ({
  deliverProjectGate: mock.gate,
}));
vi.mock('../app/api/mobile/editor/conditions', () => ({
  deliverQuotationConditions: mock.unexpected,
}));
vi.mock('../app/api/mobile/editor/quotation-authoring', () => ({
  deliverQuotationAuthoring: mock.unexpected,
}));
import { POST } from '../app/api/mobile/editor/route';

const user = '11111111-1111-4111-8111-111111111111';
const org = '22222222-2222-4222-8222-222222222222';
const projectId = '33333333-3333-4333-8333-333333333333';
const submissionId = '44444444-4444-4444-8444-444444444444';
const entryId = '55555555-5555-4555-8555-555555555555';
const input = {
  operation: 'gate_add',
  projectId,
  target: {},
  values: {
    kind: 'visitor',
    description: '  Site visitor arrived  ',
    notes: '\nKeep the original note ',
  },
};
const receipt = {
  ok: true,
  operation: 'gate_add',
  projectId,
  entryId,
  submissionId,
};
const envelope = (patch: Record<string, unknown> = {}) => ({
  owner: user + ':' + org,
  kind: 'project-gate',
  input,
  submissionId,
  ...patch,
});
const send = (
  body: unknown = envelope(),
  headers: Record<string, string> = {},
) =>
  POST(
    new Request('https://example.test/api/mobile/editor', {
      method: 'POST',
      headers: {
        origin: 'https://example.test',
        'content-type': 'application/json',
        'x-business-editor': '1',
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  mock.context.mockResolvedValue({ userId: user, organizationId: org });
  mock.gate.mockResolvedValue(receipt);
  mock.site.mockResolvedValue({ ok: true });
});

it.each([
  ['project-gate', false],
  ['project-gate-receipt', true],
] as const)(
  'routes %s to its fixed operation with the unchanged original identity',
  async (kind, lookup) => {
    const response = await send(envelope({ kind }));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual(receipt);
    expect(mock.gate).toHaveBeenCalledExactlyOnceWith(
      input,
      submissionId,
      lookup,
    );
    expect(mock.site).not.toHaveBeenCalled();
    expect(mock.unexpected).not.toHaveBeenCalled();
  },
);

it('keeps an unknown read-only result without falling through to the legacy gate writer', async () => {
  mock.gate.mockResolvedValue({ ok: false, message: 'No receipt' });
  expect(
    await (await send(envelope({ kind: 'project-gate-receipt' }))).json(),
  ).toEqual({ ok: false, message: 'No receipt' });
  expect(mock.gate).toHaveBeenCalledExactlyOnceWith(input, submissionId, true);
  expect(mock.site).not.toHaveBeenCalled();
});

it.each(['project-gate', 'project-gate-receipt'])(
  'requires current identity and the established same-origin editor headers for %s',
  async (kind) => {
    expect(
      (await send(envelope({ kind, owner: org + ':' + user }))).status,
    ).toBe(403);
    expect(
      (await send(envelope({ kind }), { origin: 'https://other.test' })).status,
    ).toBe(403);
    expect(
      (await send(envelope({ kind }), { 'x-business-editor': '0' })).status,
    ).toBe(403);
    mock.context.mockResolvedValue(null);
    expect((await send(envelope({ kind }))).status).toBe(401);
    expect(mock.gate).not.toHaveBeenCalled();
    expect(mock.site).not.toHaveBeenCalled();
  },
);

it.each(['project-gate', 'project-gate-receipt'])(
  'requires an original UUID and fixed gate operation for %s',
  async (kind) => {
    for (const patch of [
      { submissionId: undefined },
      { submissionId: 'new-copy' },
      { input: { ...input, operation: 'schedule' } },
      { receiptOnly: true },
      { receiptOnly: false },
    ])
      expect((await send(envelope({ kind, ...patch }))).status).toBe(400);
    expect(mock.gate).not.toHaveBeenCalled();
    expect(mock.site).not.toHaveBeenCalled();
  },
);

it.each(['project-gate', 'project-gate-receipt'])(
  'rejects attachments before dispatching %s',
  async (kind) => {
    const form = new FormData();
    form.set('envelope', JSON.stringify(envelope({ kind })));
    form.set('file', new File(['entry'], 'entry.txt', { type: 'text/plain' }));
    const response = await POST(
      new Request('https://example.test/api/mobile/editor', {
        method: 'POST',
        headers: { origin: 'https://example.test', 'x-business-editor': '1' },
        body: form,
      }),
    );
    expect(response.status).toBe(400);
    expect(mock.gate).not.toHaveBeenCalled();
    expect(mock.site).not.toHaveBeenCalled();
  },
);

it('preserves the legacy site request without attributing a protected receipt', async () => {
  expect(
    await (
      await send(envelope({ kind: 'site', submissionId: undefined }))
    ).json(),
  ).toEqual({ ok: true });
  expect(mock.site).toHaveBeenCalledExactlyOnceWith(input, null);
  expect(mock.gate).not.toHaveBeenCalled();
});

it('rejects a receipt UUID or flag on a legacy kind instead of executing an ambiguous gate request', async () => {
  for (const patch of [
    { submissionId },
    { submissionId: undefined, receiptOnly: true },
  ])
    expect((await send(envelope({ kind: 'site', ...patch }))).status).toBe(400);
  expect(mock.gate).not.toHaveBeenCalled();
  expect(mock.site).not.toHaveBeenCalled();
});

it('never dispatches a second path after the fixed adapter fails', async () => {
  mock.gate.mockRejectedValue(new Error('Lost response'));
  await expect(
    send(envelope({ kind: 'project-gate-receipt' })),
  ).rejects.toThrow('Lost response');
  expect(mock.gate).toHaveBeenCalledTimes(1);
  expect(mock.site).not.toHaveBeenCalled();
  expect(mock.unexpected).not.toHaveBeenCalled();
});
