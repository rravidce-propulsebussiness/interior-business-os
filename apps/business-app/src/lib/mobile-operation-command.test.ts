import { beforeEach, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({
  context: vi.fn(),
  save: vi.fn(),
  saveNote: vi.fn(),
  saveProgress: vi.fn(),
  unexpected: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: calls.context,
}));
vi.mock('../app/dashboard/operations/service', () => ({
  operationsServices: calls.unexpected,
}));
vi.mock('../app/dashboard/operations/actions', () => ({
  saveMilestoneProgress: calls.save,
  saveSiteNote: calls.saveNote,
  saveTaskProgress: calls.saveProgress,
}));
vi.mock('../app/dashboard/execution/boq-actions', () => ({
  saveManualBoq: calls.unexpected,
}));
vi.mock('../app/dashboard/quotations/studio-actions', () => ({
  createStudioQuotation: calls.unexpected,
}));
vi.mock('../app/dashboard/quotations/construction-actions', () => ({
  saveFloorwiseSftEstimate: calls.unexpected,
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
import { POST } from '../app/api/mobile/editor/route';
import { deliverOperation } from '../app/api/mobile/editor/operation';

const user = '11111111-1111-4111-8111-111111111111';
const org = '22222222-2222-4222-8222-222222222222';
const id = '33333333-3333-4333-8333-333333333333';
const command = {
  action: 'milestone_progress',
  input: {
    id,
    version: 7,
    status: 'in_progress',
    completion_percentage: '25.125000',
    reason: 'Saved site input',
  },
};
const receipt = {
  ok: true,
  id,
  entity: 'project_milestones',
  version: 8,
  message: 'Saved.',
};
const send = (
  input: unknown = command,
  headers: Record<string, string> = {},
  owner = user + ':' + org,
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
      body: JSON.stringify({ owner, kind: 'operation', input }),
    }),
  );
beforeEach(() => {
  vi.resetAllMocks();
  calls.context.mockResolvedValue({ userId: user, organizationId: org });
  calls.save.mockResolvedValue(receipt);
});

it('delivers only the exact saved milestone command through the owner-bound endpoint', async () => {
  const response = await send();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual(receipt);
  expect(calls.save).toHaveBeenCalledExactlyOnceWith(command);
  expect(calls.unexpected).not.toHaveBeenCalled();
});

it('checks account, company, origin and editor request identity before delivery', async () => {
  expect((await send(command, {}, org + ':' + user)).status).toBe(403);
  expect((await send(command, { origin: 'https://other.test' })).status).toBe(
    403,
  );
  expect((await send(command, { 'x-business-editor': '0' })).status).toBe(403);
  calls.context.mockResolvedValue(null);
  expect((await send()).status).toBe(401);
  expect(calls.save).not.toHaveBeenCalled();
});

it.each([
  { ...command, action: 'save_project_milestones' },
  { ...command, action: 'stock_consumption' },
  { ...command, grant: 'submit' },
  { ...command, input: { ...command.input, version: '7' } },
  { ...command, input: { ...command.input, organization_id: org } },
  { ...command, input: { ...command.input, completion_percentage: '' } },
])(
  'does not turn unvalidated operation input into a command: %#',
  async (value) => {
    expect((await send(value)).status).toBe(422);
    expect(calls.save).not.toHaveBeenCalled();
  },
);

it.each([
  { ...receipt, id: user },
  { ...receipt, entity: 'project_tasks' },
  { ...receipt, version: 7 },
  { ...receipt, version: 9 },
  { ...receipt, version: '8' },
  { ...receipt, ok: undefined },
  null,
  { id },
])(
  'retains uncertainty for a missing or mismatched commit receipt: %#',
  async (value) => {
    calls.save.mockResolvedValue(value);
    const response = await deliverOperation(command);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ ok: false });
  },
);

it.each([401, 403, 409, 422])(
  'preserves known delivery status %s',
  async (status) => {
    calls.save.mockResolvedValue({
      ok: false,
      status,
      message: 'Review the original input.',
    });
    const response = await deliverOperation(command);
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({
      ok: false,
      message: 'Review the original input.',
    });
  },
);

it('holds unknown failures and interrupted responses without sending a second command', async () => {
  calls.save.mockResolvedValue({ ok: false, status: 500 });
  expect((await deliverOperation(command)).status).toBe(503);
  calls.save.mockRejectedValue(new Error('Lost response'));
  expect((await deliverOperation(command)).status).toBe(503);
  expect(calls.save).toHaveBeenCalledTimes(2);
});

it('routes only the fixed site-note shape to its matching typed receipt', async () => {
  const note = {
    action: 'site_note',
    input: { id, version: 7, note: 'Checked at site.' },
  };
  const result = { ...receipt, entity: 'project_tasks' };
  calls.saveNote.mockResolvedValue(result);
  const response = await send(note);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(result);
  expect(calls.saveNote).toHaveBeenCalledExactlyOnceWith(note);
  expect(calls.save).not.toHaveBeenCalled();
  expect(calls.unexpected).not.toHaveBeenCalled();
});

it.each([
  { ...receipt, entity: 'project_milestones' },
  { ...receipt, entity: 'project_tasks', id: user },
  { ...receipt, entity: 'project_tasks', version: 9 },
  { ...receipt, entity: 'project_tasks', version: '8' },
  { ...receipt, entity: 'project_tasks', ok: undefined },
  null,
])(
  'does not accept milestone, stale or uncertain receipts for a task note: %#',
  async (result) => {
    calls.saveNote.mockResolvedValue(result);
    expect(
      (
        await send({
          action: 'site_note',
          input: { id, version: 7, note: 'Checked at site.' },
        })
      ).status,
    ).toBe(503);
    expect(calls.save).not.toHaveBeenCalled();
  },
);

it.each([
  { action: 'site_note', input: { ...command.input, note: 'Wrong fields' } },
  { action: 'site_note', input: { id, version: 7, note: '   ' } },
  { action: 'site_note', input: { id, version: 7, note: 'x'.repeat(10001) } },
  {
    action: 'site_note',
    input: { id, version: 7, note: 'Check', project_id: org },
  },
  {
    action: 'site_note',
    input: { id, version: 7, note: 'Check' },
    permissions: { submit: true },
  },
])(
  'does not send invalid or cross-action task note fields: %#',
  async (value) => {
    expect((await send(value)).status).toBe(422);
    expect(calls.saveNote).not.toHaveBeenCalled();
    expect(calls.save).not.toHaveBeenCalled();
  },
);

it('applies the same owner/origin gate before a note and retains uncertain delivery', async () => {
  const note = {
    action: 'site_note',
    input: { id, version: 7, note: 'Checked at site.' },
  };
  expect((await send(note, {}, org + ':' + user)).status).toBe(403);
  expect((await send(note, { origin: 'https://other.test' })).status).toBe(403);
  expect(calls.saveNote).not.toHaveBeenCalled();
  calls.saveNote.mockRejectedValue(new Error('Lost acknowledgement'));
  expect((await send(note)).status).toBe(503);
  expect(calls.saveNote).toHaveBeenCalledTimes(1);
});

it('sends task progress only through its fixed adapter with the original percentage and reason', async () => {
  const progress = {
    action: 'task_progress',
    input: {
      id,
      version: 7,
      status: 'in_progress',
      completion_percentage: '025.125000',
      reason: ' Exact site reason ',
    },
  };
  const result = { ...receipt, entity: 'project_tasks' };
  calls.saveProgress.mockResolvedValue(result);
  const response = await send(progress);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(result);
  expect(calls.saveProgress).toHaveBeenCalledExactlyOnceWith(progress);
  expect(calls.saveNote).not.toHaveBeenCalled();
  expect(calls.save).not.toHaveBeenCalled();
});

it.each([
  { ...receipt },
  { ...receipt, entity: 'project_tasks', id: user },
  { ...receipt, entity: 'project_tasks', version: 7 },
  { ...receipt, entity: 'project_tasks', version: 9 },
  { ...receipt, entity: 'project_tasks', ok: undefined },
  null,
])('holds mismatched or missing task-progress receipts: %#', async (result) => {
  calls.saveProgress.mockResolvedValue(result);
  expect(
    (
      await send({
        action: 'task_progress',
        input: {
          id,
          version: 7,
          status: 'in_progress',
          completion_percentage: '25',
          reason: '',
        },
      })
    ).status,
  ).toBe(503);
});

it.each([
  {
    action: 'task_progress',
    input: { id, version: 7, note: 'A note is not progress' },
  },
  {
    action: 'task_progress',
    input: {
      id,
      version: 7,
      status: 'done',
      completion_percentage: '100',
      reason: '',
      complete: true,
    },
  },
  {
    action: 'task_progress',
    input: {
      id,
      version: 7,
      status: 'cancelled',
      completion_percentage: '100',
      reason: '',
    },
  },
  {
    action: 'task_progress',
    input: {
      id,
      version: 7,
      status: 'blocked',
      completion_percentage: '25',
      reason: ' a ',
    },
  },
])(
  'rejects cross-action or malformed progress before delivery: %#',
  async (value) => {
    expect((await send(value)).status).toBe(422);
    expect(calls.saveProgress).not.toHaveBeenCalled();
    expect(calls.saveNote).not.toHaveBeenCalled();
  },
);
