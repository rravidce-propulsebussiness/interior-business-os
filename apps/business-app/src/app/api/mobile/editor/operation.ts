import { milestoneProgressCommandSchema } from '../../../dashboard/operations/milestone-command';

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
      message: 'Save unconfirmed. Check the milestone before resubmitting.',
    },
    503,
  );

/** A fixed adapter for the independently saved milestone form. The outer
 * editor route authenticates the owner and origin. No arbitrary operation or
 * caller-provided optimistic result can become an acknowledgement. */
export async function deliverOperation(input: unknown) {
  const parsed = milestoneProgressCommandSchema.safeParse(input);
  if (!parsed.success)
    return reply(
      { ok: false, message: 'Review the saved milestone progress.' },
      422,
    );
  try {
    const { saveMilestoneProgress } =
      await import('../../../dashboard/operations/actions');
    const result = await saveMilestoneProgress(parsed.data);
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
              : 'Review the saved milestone before trying again.',
        },
        status,
      );
    }
    if (
      result.ok !== true ||
      result.id !== parsed.data.input.id ||
      result.entity !== 'project_milestones' ||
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
