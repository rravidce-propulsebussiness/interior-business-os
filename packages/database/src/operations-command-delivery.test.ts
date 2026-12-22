import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { createOperationsRepository } from './operations';

const organizationId = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const rpc = vi.fn();
const repository = createOperationsRepository(
  { rpc } as unknown as Parameters<typeof createOperationsRepository>[0],
  organizationId,
);
const command = {
  action: 'milestone_progress',
  input: {
    id,
    version: 7,
    status: 'in_progress',
    completion_percentage: '25.125000',
    reason: 'Original saved note',
  },
};
beforeEach(() => {
  vi.resetAllMocks();
});

it('delivers saved milestone progress to the existing versioned RPC with decimal strings unchanged', async () => {
  rpc.mockResolvedValue({ data: id, error: null });
  expect(await repository.command(command)).toEqual({
    id,
    entity: 'project_milestones',
  });
  expect(rpc).toHaveBeenCalledExactlyOnceWith('operations_task', {
    p_organization_id: organizationId,
    p_operation: 'milestone',
    p_input: command.input,
  });
});

it.each([
  ['42501', 'FORBIDDEN'],
  ['40001', 'CONFLICT'],
  ['22023', 'VALIDATION_FAILED'],
  ['23514', 'VALIDATION_FAILED'],
  ['23503', 'VALIDATION_FAILED'],
  ['08006', 'INTERNAL_ERROR'],
  ['XX000', 'INTERNAL_ERROR'],
  ['', 'INTERNAL_ERROR'],
])(
  'classifies SQL %s without turning an uncertain failure into a known rejection',
  async (code, expected) => {
    rpc.mockResolvedValue({ data: null, error: { code } });
    await expect(repository.command(command)).rejects.toMatchObject({
      code: expected,
    });
    expect(rpc).toHaveBeenCalledTimes(1);
  },
);

it('holds a missing canonical receipt even when the transport reports no error', async () => {
  rpc.mockResolvedValue({ data: null, error: null });
  await expect(repository.command(command)).rejects.toMatchObject({
    code: 'INTERNAL_ERROR',
  });
});

it('reads task-note eligibility through the narrow authenticated task RPC', async () => {
  const data = { id, organization_id: organizationId, can_submit: false };
  rpc.mockResolvedValue({ data, error: null });
  expect(await repository.taskNote(id)).toEqual(data);
  expect(rpc).toHaveBeenCalledExactlyOnceWith('operations_task_note_read', {
    p_organization_id: organizationId,
    p_task_id: id,
  });
});

it('never interpolates an invalid task ID into the eligibility read', async () => {
  await expect(repository.taskNote('../foreign')).rejects.toThrow();
  expect(rpc).not.toHaveBeenCalled();
});

it('delivers a note through the existing task transaction with original text and exact base version', async () => {
  rpc.mockResolvedValue({ data: id, error: null });
  expect(
    await repository.command({
      action: 'site_note',
      input: { id, version: 7, note: '  Checked at site.  ' },
    }),
  ).toEqual({
    id,
    entity: 'project_tasks',
  });
  expect(rpc).toHaveBeenCalledExactlyOnceWith('operations_task', {
    p_organization_id: organizationId,
    p_operation: 'note',
    p_input: { id, version: 7, note: '  Checked at site.  ' },
  });
});

it('reads task progress eligibility through its fixed scoped read RPC', async () => {
  const data = {
    id,
    organization_id: organizationId,
    can_submit: true,
    completion_allowed: false,
  };
  rpc.mockResolvedValue({ data, error: null });
  expect(await repository.taskProgress(id)).toEqual(data);
  expect(rpc).toHaveBeenCalledExactlyOnceWith('operations_task_progress_read', {
    p_organization_id: organizationId,
    p_task_id: id,
  });
});

it('uses the canonical task update transaction without normalizing submitted strings', async () => {
  const input = {
    id,
    version: 7,
    status: 'in_progress',
    completion_percentage: '025.125000',
    reason: ' Original reason ',
  };
  rpc.mockResolvedValue({ data: id, error: null });
  expect(await repository.command({ action: 'task_progress', input })).toEqual({
    id,
    entity: 'project_tasks',
  });
  expect(rpc).toHaveBeenCalledExactlyOnceWith('operations_task', {
    p_organization_id: organizationId,
    p_operation: 'task',
    p_input: input,
  });
});
