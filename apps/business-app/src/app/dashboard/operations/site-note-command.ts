import 'server-only';
import { z } from 'zod';
import { DomainError, safeFailure } from '@business-os/shared';
import { operationsServices } from './service';
import { canUseOperations } from './access';

export const siteNoteCommandSchema = z
  .object({
    action: z.literal('site_note'),
    input: z
      .object({
        id: z.uuid(),
        version: z
          .number()
          .int()
          .positive()
          .max(Number.MAX_SAFE_INTEGER - 1),
        note: z
          .string()
          .max(10000)
          .refine((value) => value.trim().length > 0),
      })
      .strict()
      // operations_task admits at most 15,000 bytes of jsonb::text. Its
      // three fixed fields add five separator spaces to compact JSON.
      .refine(
        (input) =>
          new TextEncoder().encode(JSON.stringify(input)).length + 5 <= 15000,
      ),
  })
  .strict();

export type SiteNoteCommandResult = {
  ok: boolean;
  message: string;
  id?: string;
  entity?: 'project_tasks';
  version?: number;
  status?: 401 | 403 | 409 | 422 | 503;
};

/** Share the existing operations_task note transaction with the website.
 * Its task row lock, expected version, current project rights and open-plan
 * check precede one version advance and the returned target UUID. */
export async function commitSiteNote(
  value: unknown,
): Promise<SiteNoteCommandResult> {
  try {
    const command = siteNoteCommandSchema.parse(value);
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
      message: 'Site note saved.',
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
          ? 'Save unconfirmed. Check the task before resubmitting the note.'
          : safeFailure(error).message,
    };
  }
}
