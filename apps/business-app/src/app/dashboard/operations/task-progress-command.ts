import 'server-only';
import { z } from 'zod';
import { taskProgressInputSchema } from '@business-os/core/operations-command';
import { DomainError, safeFailure } from '@business-os/shared';
import { operationsServices } from './service';
import { canUseOperations } from './access';

export const taskProgressCommandSchema = z
  .object({
    action: z.literal('task_progress'),
    input: taskProgressInputSchema,
  })
  .strict();

export type TaskProgressCommandResult = {
  ok: boolean;
  message: string;
  id?: string;
  entity?: 'project_tasks';
  version?: number;
  status?: 401 | 403 | 409 | 422 | 503;
};

/** The existing task transaction checks its locked expected version, parent
 * plan and predecessors, normalizes status/progress and returns this UUID. */
export async function commitTaskProgress(
  value: unknown,
): Promise<TaskProgressCommandResult> {
  try {
    const command = taskProgressCommandSchema.parse(value);
    const s = await operationsServices('task.manage');
    const fresh = await s.authorization.requireOrganizationMembership(
      s.context.organizationId,
    );
    if (
      fresh.userId !== s.context.userId ||
      fresh.organizationId !== s.context.organizationId ||
      !canUseOperations(fresh, 'task.view') ||
      !canUseOperations(fresh, 'task.manage')
    )
      throw new DomainError('FORBIDDEN');
    const saved = await s.operations.command(command);
    if (
      !saved ||
      saved.id !== command.input.id ||
      saved.entity !== 'project_tasks'
    )
      throw new DomainError('INTERNAL_ERROR');
    return {
      ok: true,
      id: command.input.id,
      entity: 'project_tasks',
      version: command.input.version + 1,
      message: 'Task progress saved.',
    };
  } catch (error) {
    const code =
      error instanceof DomainError
        ? error.code
        : error instanceof z.ZodError
          ? 'VALIDATION_FAILED'
          : 'INTERNAL_ERROR';
    const status =
      code === 'UNAUTHENTICATED'
        ? 401
        : code === 'FORBIDDEN' || code === 'NOT_FOUND'
          ? 403
          : code === 'CONFLICT'
            ? 409
            : code === 'VALIDATION_FAILED'
              ? 422
              : 503;
    return {
      ok: false,
      status,
      message:
        status === 503
          ? 'Save unconfirmed. Check the task before resubmitting progress.'
          : safeFailure(error).message,
    };
  }
}
