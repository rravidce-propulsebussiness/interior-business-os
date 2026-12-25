import { beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  context: vi.fn(),
  operationStructure: vi.fn(),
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
vi.mock('../app/api/mobile/editor/operation-structure', () => ({
  deliverOperationStructure: mock.operationStructure,
}));
vi.mock('../app/api/mobile/editor/conditions', () => ({
  deliverQuotationConditions: mock.unexpected,
}));
vi.mock('../app/api/mobile/editor/quotation-authoring', () => ({
  deliverQuotationAuthoring: mock.unexpected,
}));
import { POST } from '../app/api/mobile/editor/route';

import {
  user,
  org,
  input,
  receipt,
  submissionId,
  inputFor,
  receiptFor,
} from './mobile-operation-structure-fixtures';
const kinds = ['operation-structure', 'operation-structure-receipt'] as const;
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
  mock.operationStructure.mockResolvedValue(receipt);
});
it.each([
  'save_work_packages',
  'save_project_milestones',
  'save_project_tasks',
  'dependency_add',
  'dependency_remove',
] as const)(
  'keeps %s on its dedicated immutable outcome paths',
  async (operation) => {
    const original = inputFor(operation);
    const expected = receiptFor(original);
    mock.operationStructure.mockResolvedValue(expected);
    for (const kind of kinds) {
      mock.operationStructure.mockClear();
      const response = await send(envelope({ kind, input: original }));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(expected);
      expect(mock.operationStructure).toHaveBeenCalledExactlyOnceWith(
        original,
        submissionId,
        kind === kinds[1],
      );
    }
    expect(mock.unexpected).not.toHaveBeenCalled();
  },
);

it.each(kinds)(
  'uses the original submission and distinct %s dispatch path',
  async (kind) => {
    const response = await send(envelope({ kind }));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual(receipt);
    expect(mock.operationStructure).toHaveBeenCalledExactlyOnceWith(
      input,
      submissionId,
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
    expect(mock.operationStructure).not.toHaveBeenCalled();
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
    expect(mock.operationStructure).not.toHaveBeenCalled();
    expect(mock.unexpected).not.toHaveBeenCalled();
  },
);

it.each([
  'site',
  'record',
  'finance',
  'operation',
  'project-schedule',
  'project-gate',
  'operation-handover',
  'operation-handover-receipt',
  'operation-request',
  'operation-request-receipt',
])('cannot adopt the structure receipt identity through %s', async (kind) => {
  expect((await send(envelope({ kind }))).status).toBe(400);
  expect(mock.operationStructure).not.toHaveBeenCalled();
  expect(mock.unexpected).not.toHaveBeenCalled();
});

it.each(kinds)('rejects attachments for the fixed %s command', async (kind) => {
  const body = new FormData();
  body.set('envelope', JSON.stringify(envelope({ kind })));
  body.set('file', new File(['evidence'], 'photo.jpg', { type: 'image/jpeg' }));
  const response = await POST(
    new Request('https://example.test/api/mobile/editor', {
      method: 'POST',
      headers: { origin: 'https://example.test', 'x-business-editor': '1' },
      body,
    }),
  );
  expect(response.status).toBe(400);
  expect(mock.operationStructure).not.toHaveBeenCalled();
  expect(mock.unexpected).not.toHaveBeenCalled();
});

it('preserves a missing receipt without dispatching or inventing a new submission', async () => {
  mock.operationStructure.mockResolvedValue({
    ok: false,
    message: 'Receipt not confirmed.',
  });
  const response = await send(envelope({ kind: kinds[1] }));
  expect(await response.json()).toEqual({
    ok: false,
    message: 'Receipt not confirmed.',
  });
  expect(mock.operationStructure).toHaveBeenCalledExactlyOnceWith(
    input,
    submissionId,
    true,
  );
  expect(mock.unexpected).not.toHaveBeenCalled();
});

it('does not retry a mutation when receipt lookup is unavailable', async () => {
  mock.operationStructure.mockRejectedValue(
    new Error('Receipt transport unavailable'),
  );
  await expect(send(envelope({ kind: kinds[1] }))).rejects.toThrow(
    'Receipt transport unavailable',
  );
  expect(mock.operationStructure).toHaveBeenCalledExactlyOnceWith(
    input,
    submissionId,
    true,
  );
  expect(mock.unexpected).not.toHaveBeenCalled();
});
