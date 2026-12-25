import { z } from 'zod';

const version = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER - 1);
const target = { id: z.uuid(), version };
const dimension = z
  .string()
  .regex(/^(?:[1-9]\d{0,3}|0)(?:\.\d{1,2})?$/)
  .refine((value) => Number(value) > 0);
const price = z
  .string()
  .regex(/^(?:[1-9]\d{0,5}|0)(?:\.\d{1,2})?$/)
  .refine((value) => Number(value) > 0);
const customBrand = z
  .object({
    ...target,
    ids: z
      .array(z.uuid())
      .min(1)
      .max(20)
      .refine((ids) => new Set(ids).size === ids.length),
    areaSqft: z
      .string()
      .regex(/^(0|[1-9]\d{0,5})(\.\d{1,2})?$/)
      .refine((value) => Number(value) > 0),
  })
  .strict();
const interiorLine = z
  .object({
    ...target,
    room: z.string().trim().min(2).max(80),
    item: z.string().trim().min(2).max(150),
    length: dimension,
    width: dimension,
    rate: price,
    plywood: z.string().trim().max(120),
    finish: z.string().trim().max(120),
    hardware: z.string().trim().max(120),
    door: z.string().trim().max(120),
    remarks: z.string().trim().max(350),
  })
  .strict();
const interiorPackage = z
  .object({
    ...target,
    packageId: z.uuid(),
    quantity: z
      .string()
      .regex(/^(0|[1-9]\d{0,6})(\.\d{1,2})?$/)
      .refine((value) => Number(value) > 0 && Number(value) <= 1_000_000),
  })
  .strict();

type AuthoringKind = 'custom-brand' | 'interior-line' | 'interior-package';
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
      message: 'Save unconfirmed. Check the quotation before resubmitting.',
    },
    503,
  );

/** Only these three persisted commands may reach the existing server actions.
 * The outer route binds the current account/company and origin. Each action
 * rechecks permissions, exact draft version, company references and pricing;
 * commit_quotation remains the authoritative versioned transaction. */
export async function deliverQuotationAuthoring(
  kind: AuthoringKind,
  input: unknown,
) {
  try {
    let result: unknown;
    let id: string;
    let submittedVersion: number;
    if (kind === 'custom-brand') {
      const parsed = customBrand.safeParse(input);
      if (!parsed.success)
        return reply(
          { ok: false, message: 'Review the saved custom selections.' },
          422,
        );
      const value = parsed.data;
      id = value.id;
      submittedVersion = value.version;
      const { saveCustomBrandQuote } =
        await import('../../../dashboard/quotations/construction-actions');
      result = await saveCustomBrandQuote(id, submittedVersion, {
        ids: value.ids,
        areaSqft: value.areaSqft,
      });
    } else if (kind === 'interior-line') {
      const parsed = interiorLine.safeParse(input);
      if (!parsed.success)
        return reply(
          { ok: false, message: 'Review the saved interior measurements.' },
          422,
        );
      const { id: revisionId, ...value } = parsed.data;
      id = revisionId;
      submittedVersion = value.version;
      const { addInteriorStudioLine } =
        await import('../../../dashboard/quotations/interior-actions');
      result = await addInteriorStudioLine({ revisionId, ...value });
    } else if (kind === 'interior-package') {
      const parsed = interiorPackage.safeParse(input);
      if (!parsed.success)
        return reply(
          { ok: false, message: 'Review the saved company package.' },
          422,
        );
      const { id: revisionId, ...value } = parsed.data;
      id = revisionId;
      submittedVersion = value.version;
      const { applyIndustryQuotationPackage } =
        await import('../../../dashboard/quotations/industry-package-actions');
      result = await applyIndustryQuotationPackage({ revisionId, ...value });
    } else {
      return reply({ ok: false }, 422);
    }
    if (!result || typeof result !== 'object' || Array.isArray(result))
      return uncertain();
    const saved = result as Record<string, unknown>;
    if (saved.ok === false) {
      const status =
        typeof saved.status === 'number' &&
        [401, 403, 409, 422].includes(saved.status)
          ? saved.status
          : 503;
      return reply(
        {
          ok: false,
          message:
            typeof saved.message === 'string'
              ? saved.message.slice(0, 500)
              : 'Review the saved quotation before trying again.',
        },
        status,
      );
    }
    if (
      saved.ok !== true ||
      saved.id !== id ||
      saved.version !== submittedVersion + 1
    )
      return uncertain();
    return reply(
      {
        ok: true,
        id,
        version: saved.version,
        message:
          typeof saved.message === 'string'
            ? saved.message.slice(0, 500)
            : 'Quotation saved.',
      },
      200,
    );
  } catch {
    return uncertain();
  }
}
