import { z } from 'zod';
import { milestoneProgressCommandSchema } from '../../../dashboard/operations/milestone-command';
import { siteNoteCommandSchema } from '../../../dashboard/operations/site-note-command';
import { taskProgressCommandSchema } from '../../../dashboard/operations/task-progress-command';

const commandSchema = z.discriminatedUnion('action', [
  milestoneProgressCommandSchema,
  siteNoteCommandSchema,
  taskProgressCommandSchema,
]);

function reply(body: unknown, status: number) {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
const uncertain = () =>
  reply(
    {
      ok: false,
      message: 'Save unconfirmed. Check the source record before resubmitting.',
    },
    503,
  );

/** Fixed adapters for the independently saved milestone and task forms. The outer
 * editor route authenticates the owner and origin. No arbitrary operation or
 * caller-provided optimistic result can become an acknowledgement. */
export async function deliverOperation(input: unknown) {
  const parsed = commandSchema.safeParse(input);
  if (!parsed.success)
    return reply(
      { ok: false, message: 'Review the saved operation form.' },
      422,
    );
  try {
    const { saveMilestoneProgress, saveSiteNote, saveTaskProgress } =
      await import('../../../dashboard/operations/actions');
    const isMilestone = parsed.data.action === 'milestone_progress';
    const result = isMilestone
      ? await saveMilestoneProgress(parsed.data)
      : parsed.data.action === 'site_note'
        ? await saveSiteNote(parsed.data)
        : await saveTaskProgress(parsed.data);
    if (!result || typeof result !== 'object') return uncertain();
    if (result.ok === false) {
      const status =
        result.status && [401, 403, 409, 422].includes(result.status)
          ? result.status
          : 503;
      return reply(
        {
          ok: false,
          message:
            typeof result.message === 'string'
              ? result.message.slice(0, 500)
              : 'Review the saved operation before trying again.',
        },
        status,
      );
    }
    if (
      result.ok !== true ||
      result.id !== parsed.data.input.id ||
      result.entity !==
        (isMilestone ? 'project_milestones' : 'project_tasks') ||
      result.version !== parsed.data.input.version + 1
    )
      return uncertain();
    return reply(
      {
        ok: true,
        id: result.id,
        entity: result.entity,
        version: result.version,
        message: result.message,
      },
      200,
    );
  } catch {
    return uncertain();
  }
}
