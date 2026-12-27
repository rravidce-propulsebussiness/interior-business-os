import { beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  context: vi.fn(),
  field: vi.fn(),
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
vi.mock('../app/api/mobile/editor/site', () => ({
  deliverSite: mock.unexpected,
}));
vi.mock('../app/api/mobile/editor/project-field', () => ({
  deliverProjectField: mock.field,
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
const stageId = '44444444-4444-4444-8444-444444444444';
const submissionId = '55555555-5555-4555-8555-555555555555';
const photoId = '66666666-6666-4666-8666-666666666666';
const input = {
  operation: 'stage_field',
  projectId,
  target: {
    stageId,
    stageTitle: 'Foundation',
    index: 0,
    title: 'Verify founding depth',
    kind: 'check',
    status: 'pending',
    recordId: null,
    actorId: null,
    assigneeId: null,
    photo: null,
    context: stageId + ':' + 'a'.repeat(32),
    version: 2,
    stageStatus: 'in_progress',
  },
  values: {
    action: 'done',
    note: 'Original observations',
    measurements: [],
    userId: '',
    crew: '',
    reason: '',
    changeOrderId: '',
    title: '',
    photo: {
      kind: 'existing',
      mediaId: photoId,
      generation: stageId,
      version: 1,
      filename: 'evidence.png',
      mime: 'image/png',
      byteSize: 4,
      sha256: 'a'.repeat(64),
    },
  },
};
const receipt = {
  ok: true,
  operation: 'stage_field',
  projectId,
  stageId,
  index: 0,
  submissionId,
  recordId: '88888888-8888-4888-8888-888888888888',
  kind: 'check',
  resultIndex: 0,
  status: 'passed',
  photoId,
  target: input.target,
  values: input.values,
};
const kinds = ['project-stage-field', 'project-stage-field-receipt'] as const;
const envelope = (overrides: Record<string, unknown> = {}) => ({
  owner: user + ':' + org,
  kind: kinds[0],
  input,
  submissionId,
  ...overrides,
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
        'x-business-editor': '1',
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  mock.context.mockResolvedValue({ userId: user, organizationId: org });
  mock.field.mockResolvedValue(receipt);
});

it.each(kinds)(
  'uses the original submission and distinct %s dispatch path',
  async (kind) => {
    const response = await send(envelope({ kind }));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual(receipt);
    expect(mock.field).toHaveBeenCalledExactlyOnceWith(
      input,
      submissionId,
      null,
      kind === kinds[1],
    );
    expect(mock.unexpected).not.toHaveBeenCalled();
  },
);

it.each(kinds)(
  'requires the exact owner, active company and same-origin editor for %s',
  async (kind) => {
    expect(
      (await send(envelope({ kind, owner: org + ':' + user }))).status,
    ).toBe(403);
    expect(
      (await send(envelope({ kind }), { origin: 'https://foreign.test' }))
        .status,
    ).toBe(403);
    expect(
      (await send(envelope({ kind }), { 'x-business-editor': '0' })).status,
    ).toBe(403);
    mock.context.mockResolvedValue(null);
    expect((await send(envelope({ kind }))).status).toBe(401);
    expect(mock.field).not.toHaveBeenCalled();
    expect(mock.unexpected).not.toHaveBeenCalled();
  },
);

it.each([
  { submissionId: undefined },
  { submissionId: null },
  { submissionId: 'bad' },
  { input: { ...input, operation: 'schedule' } },
  { input: { ...input, operation: undefined } },
  { receiptOnly: true },
  { receiptOnly: false },
])(
  'rejects malformed protected envelope fields before dispatch: %j',
  async (overrides) => {
    for (const kind of kinds)
      expect((await send(envelope({ ...overrides, kind }))).status).toBe(400);
    expect(mock.field).not.toHaveBeenCalled();
    expect(mock.unexpected).not.toHaveBeenCalled();
  },
);

it.each(['site', 'record', 'finance', 'project-schedule', 'project-gate'])(
  'cannot adopt the field receipt identity through %s',
  async (kind) => {
    expect((await send(envelope({ kind }))).status).toBe(400);
    expect(mock.field).not.toHaveBeenCalled();
    expect(mock.unexpected).not.toHaveBeenCalled();
  },
);

it.each([kinds[1]])(
  'rejects attachments for the fixed %s lookup',
  async (kind) => {
    const body = new FormData();
    body.set('envelope', JSON.stringify(envelope({ kind })));
    body.set(
      'file',
      new File(['evidence'], 'photo.jpg', { type: 'image/jpeg' }),
    );
    const response = await POST(
      new Request('https://example.test/api/mobile/editor', {
        method: 'POST',
        headers: { origin: 'https://example.test', 'x-business-editor': '1' },
        body,
      }),
    );
    expect(response.status).toBe(400);
    expect(mock.field).not.toHaveBeenCalled();
    expect(mock.unexpected).not.toHaveBeenCalled();
  },
);

it('preserves a missing receipt without dispatching or inventing a new submission', async () => {
  mock.field.mockResolvedValue({
    ok: false,
    message: 'Receipt not confirmed.',
  });
  const response = await send(envelope({ kind: kinds[1] }));
  expect(await response.json()).toEqual({
    ok: false,
    message: 'Receipt not confirmed.',
  });
  expect(mock.field).toHaveBeenCalledExactlyOnceWith(
    input,
    submissionId,
    null,
    true,
  );
  expect(mock.unexpected).not.toHaveBeenCalled();
});

it('does not retry a mutation when receipt lookup is unavailable', async () => {
  mock.field.mockRejectedValue(new Error('Receipt transport unavailable'));
  await expect(send(envelope({ kind: kinds[1] }))).rejects.toThrow(
    'Receipt transport unavailable',
  );
  expect(mock.field).toHaveBeenCalledExactlyOnceWith(
    input,
    submissionId,
    null,
    true,
  );
  expect(mock.unexpected).not.toHaveBeenCalled();
});

it('passes one multipart evidence file only through the dedicated field commit adapter', async () => {
  const body = new FormData();
  const upload = {
    ...input,
    values: {
      ...input.values,
      photo: {
        kind: 'upload',
        filename: 'evidence.png',
        mime: 'image/png',
        byteSize: 4,
        sha256: 'a'.repeat(64),
      },
    },
  };
  body.set('envelope', JSON.stringify(envelope({ input: upload })));
  body.set(
    'file',
    new File([new Uint8Array([137, 80, 78, 71])], 'evidence.png', {
      type: 'image/png',
    }),
  );
  const response = await POST(
    new Request('https://example.test/api/mobile/editor', {
      method: 'POST',
      headers: { origin: 'https://example.test', 'x-business-editor': '1' },
      body,
    }),
  );
  expect(response.status).toBe(200);
  expect(mock.field).toHaveBeenCalledExactlyOnceWith(
    upload,
    submissionId,
    expect.any(File),
    false,
  );
  expect(mock.field.mock.calls[0]?.[2].size).toBe(4);
  expect(mock.unexpected).not.toHaveBeenCalled();
});
