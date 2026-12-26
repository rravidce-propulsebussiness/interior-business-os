import { z } from 'zod';

const submission = z
  .object({
    id: z.uuid(),
    version: z
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER - 1),
    conditions: z
      .object({ kind: z.enum(['terms', 'payments']) })
      .catchall(z.unknown()),
  })
  .strict();

function reply(body: unknown, status: number) {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** The outer editor endpoint verifies the current owner and request origin.
 * The website handler remains authoritative for permissions, section merging,
 * validation and the exact original revision version. No retry occurs here. */
export async function deliverQuotationConditions(
  request: Request,
  input: unknown,
) {
  const parsed = submission.safeParse(input);
  if (!parsed.success)
    return reply(
      { ok: false, message: 'Review the saved quotation section.' },
      422,
    );
  const { id, version, conditions } = parsed.data;
  const body = JSON.stringify(conditions);
  if (body.length > 300000)
    return reply(
      { ok: false, message: 'Quotation conditions exceed the allowed size.' },
      413,
    );
  try {
    const { POST: save } =
      await import('../../../dashboard/quotations/[id]/conditions/route');
    const headers = new Headers(request.headers);
    headers.delete('content-length');
    headers.set('content-type', 'application/json');
    headers.set('x-mobile-revision', String(version));
    const response = await save(
      new Request(request.url, { method: 'POST', headers, body }),
      { params: Promise.resolve({ id }) },
    );
    const value: unknown = await response.json().catch(() => null);
    const result =
      value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    if (!response.ok)
      return reply(
        {
          ok: false,
          message:
            typeof result.message === 'string'
              ? result.message.slice(0, 500)
              : 'Review the saved quotation before trying again.',
        },
        response.status === 404 ? 403 : response.status,
      );
    // An incomplete or unrelated reply cannot retire the durable submission.
    if (result.id !== id || result.version !== version + 1)
      return reply(
        {
          ok: false,
          message: 'Save unconfirmed. Check the quotation before resubmitting.',
        },
        503,
      );
    return reply(
      {
        ok: true,
        id,
        version: result.version,
        message:
          typeof result.message === 'string'
            ? result.message.slice(0, 500)
            : 'Quotation section saved.',
      },
      200,
    );
  } catch {
    return reply(
      {
        ok: false,
        message: 'Save unconfirmed. Check the quotation before resubmitting.',
      },
      503,
    );
  }
}
