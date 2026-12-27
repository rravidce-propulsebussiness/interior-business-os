import 'server-only';
import { z } from 'zod';
import { DomainError, safeFailure } from '@business-os/shared';
import { operationsServices } from './service';
import { canUseOperations } from './access';
import { milestoneStatuses } from './milestone-command-types';

const inputSchema = z
  .object({
    id: z.uuid(),
    version: z
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER - 1),
    status: z.enum(milestoneStatuses),
    completion_percentage: z
      .string()
      .regex(/^(0|[1-9]\d{0,2})(\.\d{1,6})?$/)
      .refine((value) => Number(value) <= 100),
    reason: z.string().max(10000).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.status !== 'blocked' || (value.reason?.trim().length ?? 0) >= 3,
  );

export const milestoneProgressCommandSchema = z
  .object({
    action: z.literal('milestone_progress'),
    input: inputSchema,
  })
  .strict();

export type MilestoneCommandResult = {
  ok: boolean;
  message: string;
  id?: string;
  entity?: 'project_milestones';
  version?: number;
  status?: 401 | 403 | 409 | 422 | 503;
};

/** The website and the saved phone form share the canonical operations_task
 * transaction. It locks this target, checks its exact version/current project
 * access and final-state gates, increments once, and returns the target UUID.
 * No later SELECT can be used as proof of which version this command saved. */
export async function commitMilestoneProgress(
  value: unknown,
): Promise<MilestoneCommandResult> {
  try {
    const command = milestoneProgressCommandSchema.parse(value);
    const s = await operationsServices('milestone.manage');
    const fresh = await s.authorization.requireOrganizationMembership(
      s.context.organizationId,
    );
    if (
      fresh.userId !== s.context.userId ||
      fresh.organizationId !== s.context.organizationId ||
      !canUseOperations(fresh, 'milestone.view') ||
      !canUseOperations(fresh, 'milestone.manage')
    )
      throw new DomainError('FORBIDDEN');
    const saved = await s.operations.command(command);
    if (
      !saved ||
      saved.id !== command.input.id ||
      saved.entity !== 'project_milestones'
    )
      throw new DomainError('INTERNAL_ERROR');
    return {
      ok: true,
      id: command.input.id,
      entity: 'project_milestones',
      version: command.input.version + 1,
      message: 'Milestone progress saved.',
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
          ? 'Save unconfirmed. Check the milestone before resubmitting.'
          : safeFailure(error).message,
    };
  }
}
