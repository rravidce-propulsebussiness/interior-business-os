import { z } from 'zod';
import { crmSchemas } from './crm';
import {
  buildLeadIntakePayload,
  leadIntakeInputSchema,
  leadIntakeRawCaptureSchema,
  prepareLeadIntakeRawAnswers,
  leadServiceFromIndustryKey,
  isBuiltInRequirementKey,
  quickRequirementFields,
  validateLeadIntakeDetails,
  validateLeadIntakeRequirements,
} from './lead-intake';
import {
  universalLeadIdentitySchema as uuid,
  universalLeadScopeSchema,
} from './universal-lead-snapshot';

export const UNIVERSAL_LEAD_CREATE_ORIGINAL_MAX_BYTES = 65536;
export const UNIVERSAL_LEAD_CREATE_REQUEST_MAX_BYTES = 131072;
export const UNIVERSAL_LEAD_CREATE_RESPONSE_MAX_BYTES = 262144;
export const UNIVERSAL_LEAD_CREATE_CATALOG_MAX_BYTES = 196608;
export const UNIVERSAL_LEAD_CREATE_CATALOG_MAX_ROWS = 100;
export const universalLeadCreateFingerprintSchema = z
  .string()
  .regex(/^[a-f0-9]{64}$/);
const service = z.enum(['construction', 'interior']);
const key = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const row = z
  .object({
    id: uuid,
    version: z.number().int().min(1).max(2147483647),
    name: z.string().min(1).max(200),
  })
  .strict();
const rows = <T extends z.ZodType>(value: T) =>
  z.array(value).max(UNIVERSAL_LEAD_CREATE_CATALOG_MAX_ROWS);
export const universalLeadCreateCatalogSchema = z
  .object({
    complete: z.literal(true),
    services: z
      .array(
        z
          .object({
            service,
            industryId: uuid,
            industryKey: z.string().min(1).max(100),
            name: z.string().min(1).max(200),
          })
          .strict(),
      )
      .min(1)
      .max(2),
    sources: rows(row.extend({ key })).min(1),
    stages: rows(row.extend({ key, outcome: z.literal('open') })).min(1),
    requirementFields: rows(
      row.extend({
        key,
        active: z.literal(true),
        sortOrder: z.number().int().min(0).max(10000),
        required: z.boolean(),
        industryId: uuid.nullable(),
        fieldType: z.enum(['text', 'number', 'select', 'boolean']),
        options: z.array(z.string().max(200)).max(100),
        service: service.nullable(),
      }),
    ),
  })
  .strict()
  .superRefine((value, context) => {
    const idsSorted = (items: readonly { id: string }[]) =>
      items.every(
        (item, index) => index === 0 || items[index - 1]!.id < item.id,
      );
    if (
      !idsSorted(value.sources) ||
      !idsSorted(value.stages) ||
      !idsSorted(value.requirementFields) ||
      new Set(value.requirementFields.map((field) => field.key)).size !==
        value.requirementFields.length ||
      value.sources.some((source) => source.key === 'propulse_marketplace') ||
      value.services.some(
        (entry, index) =>
          leadServiceFromIndustryKey(entry.industryKey) !== entry.service ||
          (index > 0 && value.services[index - 1]!.service >= entry.service),
      ) ||
      value.requirementFields.some((field) =>
        field.industryId === null
          ? field.service !== null
          : !value.services.some(
              (entry) =>
                entry.industryId === field.industryId &&
                entry.service === field.service,
            ),
      ) ||
      new TextEncoder().encode(JSON.stringify(value)).byteLength >
        UNIVERSAL_LEAD_CREATE_CATALOG_MAX_BYTES
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Incomplete or inconsistent create catalog',
      });
    }
  });
export type UniversalLeadCreateCatalog = z.infer<
  typeof universalLeadCreateCatalogSchema
>;

/** The existing mapper normalizes once, before queueing. Raw form input stays
 * in the separate durable draft. These literal fields prevent assignment or
 * branch widening and distinguish CREATE from the existing edit operation. */
export const universalLeadCreateBodySchema = crmSchemas.leads
  .omit({ id: true, version: true, assigned_to: true })
  .extend({
    stage_id: uuid,
    industry_id: uuid,
    branch_id: z.null(),
    company_name: z.literal(''),
    secondary_phone: z.literal(''),
    source_detail: z.enum(['manual:entry', 'manual:form']),
    service_type: z.enum(['Construction', 'Interiors']),
    budget_min: z.null(),
    budget_max: z.null(),
    expected_start_date: z.null(),
    priority: z.literal('normal'),
    notes: z.string().trim().max(5000),
  })
  .strict()
  .superRefine((value, context) => {
    const address = value.site_address;
    if (
      address.line1 !== '' ||
      address.line2 !== '' ||
      address.region !== '' ||
      address.city !== value.location ||
      address.country_code !== 'IN' ||
      (address.postal_code !== '' && !/^[0-9]{6}$/.test(address.postal_code)) ||
      value.requirements.service !==
        (value.service_type === 'Construction' ? 'construction' : 'interior')
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Invalid manual create projection',
      });
    }
    if (!matchesIntakeProjection(value))
      context.addIssue({
        code: 'custom',
        message: 'Payload is not a complete supported intake projection',
      });
  });
export type UniversalLeadCreateBody = z.infer<
  typeof universalLeadCreateBodySchema
>;

function matchesIntakeProjection(value: z.infer<typeof crmSchemas.leads>) {
  const answers = value.requirements;
  const extra = Object.fromEntries(
    Object.entries(answers).filter(([key]) => !isBuiltInRequirementKey(key)),
  );
  const common = {
    name: value.name,
    phone: value.phone,
    email: value.email,
    location: value.location,
    pincode: value.site_address.postal_code,
    notes: value.notes,
    sourceId: value.source_id,
    stageId: value.stage_id,
    extraRequirements: extra,
  };
  const parsed = leadIntakeInputSchema.safeParse(
    value.service_type === 'Construction'
      ? {
          ...common,
          service: 'construction',
          construction: {
            projectType: answers.project_type,
            plotArea: answers.plot_area_sq_yards,
            floors: answers.floors,
            builtUpArea: answers.built_up_area_sq_ft ?? '',
            budget: answers.budget ?? '',
            timeline: answers.timeline ?? '',
          },
        }
      : {
          ...common,
          service: 'interior',
          interior: {
            propertyType: answers.property_type,
            bhk: answers.bhk ?? value.project_size,
            scope: answers.interior_scope,
            selectedWork:
              typeof answers.selected_work === 'string'
                ? answers.selected_work.split(', ')
                : [],
            style: answers.design_style ?? '',
            budget: answers.budget ?? '',
            timeline: answers.timeline ?? '',
          },
        },
  );
  if (!parsed.success || validateLeadIntakeDetails(parsed.data)) return false;
  const projection = buildLeadIntakePayload(
    parsed.data,
    {
      id: value.source_id,
      key: value.source_detail === 'manual:entry' ? 'manual' : 'other',
    },
    value.industry_id ?? '',
    extra,
  );
  return (
    projection.success &&
    canonicalLeadCreateValue(projection.data) ===
      canonicalLeadCreateValue(value)
  );
}

function postgresText(value: string) {
  return Array.from(value).every((character) => {
    const point = character.codePointAt(0)!;
    return point !== 0 && (point < 0xd800 || point > 0xdfff);
  });
}
function strictCreateJson(text: string): unknown {
  // Native JSON.parse validates the grammar; this bounded lexical walk then
  // rejects duplicate decoded keys, including escaped spellings and nesting.
  const parsed: unknown = JSON.parse(text);
  let offset = 0;
  const whitespace = () => {
    while (/\s/.test(text[offset] ?? '') && offset < text.length) offset++;
  };
  const string = () => {
    const begin = offset++;
    while (offset < text.length) {
      const character = text[offset++];
      if (character === '\\') offset++;
      else if (character === '"') {
        const value = JSON.parse(text.slice(begin, offset)) as string;
        if (!postgresText(value))
          throw new TypeError('Unsupported PostgreSQL text');
        return value;
      }
    }
    throw new TypeError('Incomplete JSON string');
  };
  const value = (depth: number): void => {
    if (depth > 32) throw new TypeError('Create JSON is too deeply nested');
    whitespace();
    const token = text[offset];
    if (token === '"') {
      string();
      return;
    }
    if (token === '{') {
      offset++;
      whitespace();
      const keys = new Set<string>();
      if (text[offset] === '}') {
        offset++;
        return;
      }
      while (offset < text.length) {
        whitespace();
        const key = string();
        if (keys.has(key)) throw new TypeError('Duplicate create JSON key');
        keys.add(key);
        whitespace();
        offset++;
        value(depth + 1);
        whitespace();
        if (text[offset++] === '}') return;
      }
    } else if (token === '[') {
      offset++;
      whitespace();
      if (text[offset] === ']') {
        offset++;
        return;
      }
      while (offset < text.length) {
        value(depth + 1);
        whitespace();
        if (text[offset++] === ']') return;
      }
    } else {
      while (offset < text.length && !/[\s,}\]]/.test(text[offset]!)) offset++;
      return;
    }
    throw new TypeError('Incomplete create JSON');
  };
  value(0);
  whitespace();
  if (offset !== text.length)
    throw new TypeError('Unexpected create JSON content');
  return parsed;
}
export function canonicalLeadCreateValue(value: unknown): string {
  if (Array.isArray(value))
    return '[' + value.map(canonicalLeadCreateValue).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map(
          (key) =>
            JSON.stringify(key) +
            ':' +
            canonicalLeadCreateValue((value as Record<string, unknown>)[key]),
        )
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
/** Parses without rewriting the retained text. SQL also rejects duplicate
 * object keys. Missing defaults or a second normalization are not accepted. */
export function parseUniversalLeadCreateBody(
  body: string,
): UniversalLeadCreateBody {
  if (
    !body ||
    !postgresText(body) ||
    new TextEncoder().encode(body).byteLength >
      UNIVERSAL_LEAD_CREATE_ORIGINAL_MAX_BYTES
  )
    throw new TypeError('Invalid retained lead create body');
  const raw: unknown = strictCreateJson(body);
  const parsed = universalLeadCreateBodySchema.parse(raw);
  if (canonicalLeadCreateValue(raw) !== canonicalLeadCreateValue(parsed))
    throw new TypeError('Create payload must already be canonical');
  return parsed;
}

/** Only a complete freshly admitted catalog may prepare a new command. This
 * function never mutates the raw form or an already retained original. */
export function prepareUniversalLeadCreate(
  input: unknown,
  supplied: UniversalLeadCreateCatalog,
): UniversalLeadCreateBody {
  const catalog = universalLeadCreateCatalogSchema.parse(supplied);
  const data = leadIntakeInputSchema.parse(input);
  const details = validateLeadIntakeDetails(data);
  if (details) throw new TypeError(details.message);
  const industry = catalog.services.find(
    (entry) => entry.service === data.service,
  );
  const source = catalog.sources.find((entry) => entry.id === data.sourceId);
  if (
    !industry ||
    !source ||
    !catalog.stages.some((entry) => entry.id === data.stageId)
  )
    throw new TypeError('Current service, source and open stage are required');
  const extra = validateLeadIntakeRequirements(
    data,
    quickRequirementFields(catalog.requirementFields, data.service),
  );
  if (!extra.ok) throw new TypeError(extra.message);
  const built = buildLeadIntakePayload(
    data,
    source,
    industry.industryId,
    extra.values,
  );
  if (!built.success)
    throw new TypeError('Invalid customer or project details');
  const body = universalLeadCreateBodySchema.parse(built.data);
  assertUniversalLeadCreateCatalog(body, catalog);
  return parseUniversalLeadCreateBody(JSON.stringify(body));
}

/** Explicit enqueue preparation from the exact durable raw image. Switching
 * service never erases the other subform, and this does not remap old commands. */
export function prepareRawUniversalLeadCreate(
  input: unknown,
  supplied: UniversalLeadCreateCatalog,
): UniversalLeadCreateBody {
  const raw = leadIntakeRawCaptureSchema.parse(input);
  const catalog = universalLeadCreateCatalogSchema.parse(supplied);
  if (raw.service === '') throw new TypeError('Choose a company service');
  const { customAnswers, construction, interior, ...common } = raw;
  return prepareUniversalLeadCreate(
    {
      ...common,
      ...(raw.service === 'construction' ? { construction } : { interior }),
      extraRequirements: prepareLeadIntakeRawAnswers(
        customAnswers,
        quickRequirementFields(catalog.requirementFields, raw.service),
      ),
    },
    catalog,
  );
}

/** Recheck the canonical payload against the exact catalog at delivery. The
 * database independently repeats canonical CRM validation inside its writer. */
export function assertUniversalLeadCreateCatalog(
  body: UniversalLeadCreateBody,
  catalog: UniversalLeadCreateCatalog,
): void {
  const type =
    body.service_type === 'Construction' ? 'construction' : 'interior';
  const selected = catalog.services.find(
    (entry) => entry.service === type && entry.industryId === body.industry_id,
  );
  const source = catalog.sources.find((entry) => entry.id === body.source_id);
  if (
    !selected ||
    !source ||
    !catalog.stages.some((entry) => entry.id === body.stage_id) ||
    body.source_detail !==
      (source.key === 'manual' ? 'manual:entry' : 'manual:form')
  )
    throw new TypeError('Create configuration changed');
  const fields = catalog.requirementFields.filter(
    (field) =>
      field.industryId === null || field.industryId === body.industry_id,
  );
  for (const field of fields) {
    const answer = body.requirements[field.key];
    if (answer === undefined || answer === '') {
      if (field.required)
        throw new TypeError('Required create answer is missing');
      continue;
    }
    if (
      (field.fieldType === 'text' && typeof answer !== 'string') ||
      (field.fieldType === 'number' &&
        (typeof answer !== 'number' || !Number.isFinite(answer))) ||
      (field.fieldType === 'boolean' && typeof answer !== 'boolean') ||
      (field.fieldType === 'select' &&
        (typeof answer !== 'string' || !field.options.includes(answer)))
    )
      throw new TypeError('Create answer does not match current configuration');
  }
}

export const universalLeadCreateOriginSchema = z
  .object({
    kind: z.literal('lead-create-v1'),
    draftId: uuid,
    branchId: z.null(),
    readFingerprint: universalLeadCreateFingerprintSchema,
    authorityFingerprint: universalLeadCreateFingerprintSchema,
    authorizationEpoch: universalLeadCreateFingerprintSchema,
    catalogEpoch: universalLeadCreateFingerprintSchema,
    enrollmentGeneration: uuid,
  })
  .strict();
export const universalLeadCreateExpectedSchema = z
  .object({
    purpose: z.enum(['command', 'receipt-recovery']),
    readFingerprint: universalLeadCreateFingerprintSchema,
    authorityFingerprint: universalLeadCreateFingerprintSchema,
    authorizationEpoch: universalLeadCreateFingerprintSchema,
    catalogEpoch: universalLeadCreateFingerprintSchema,
    enrollmentGeneration: uuid,
  })
  .strict();
export const universalLeadCreateOriginalSchema = z
  .object({
    scope: universalLeadScopeSchema,
    id: uuid,
    operation: z.literal('lead_create'),
    body: z.string().refine((value) => {
      try {
        parseUniversalLeadCreateBody(value);
        return true;
      } catch {
        return false;
      }
    }),
  })
  .strict();
export const universalLeadCreateRequestSchema = z
  .object({
    version: z.literal(1),
    original: universalLeadCreateOriginalSchema,
    origin: universalLeadCreateOriginSchema,
    expected: universalLeadCreateExpectedSchema,
  })
  .strict();
export const universalLeadCreateReceiptSchema = z
  .object({
    operation: z.literal('lead_create'),
    submissionId: uuid,
    draftId: uuid,
    leadId: uuid,
    leadNumber: z.string().min(1).max(200),
    committedVersion: z.literal(1),
  })
  .strict();
export const universalLeadCreateConfirmedSchema = z
  .object({
    version: z.literal(1),
    outcome: z.literal('confirmed'),
    original: universalLeadCreateOriginalSchema,
    origin: universalLeadCreateOriginSchema,
    receipt: universalLeadCreateReceiptSchema,
  })
  .strict()
  .refine(
    (value) =>
      value.receipt.submissionId === value.original.id &&
      value.receipt.draftId === value.origin.draftId,
  );
export const universalLeadCreateUnknownSchema = z
  .object({
    version: z.literal(1),
    outcome: z.literal('unknown'),
    original: universalLeadCreateOriginalSchema,
    origin: universalLeadCreateOriginSchema,
    receipt: z.null(),
  })
  .strict();
export const universalLeadCreateResponseSchema = z.union([
  universalLeadCreateConfirmedSchema,
  universalLeadCreateUnknownSchema,
]);
export type UniversalLeadCreateOrigin = z.infer<
  typeof universalLeadCreateOriginSchema
>;
export type UniversalLeadCreateExpected = z.infer<
  typeof universalLeadCreateExpectedSchema
>;
export type UniversalLeadCreateOriginal = z.infer<
  typeof universalLeadCreateOriginalSchema
>;
export type UniversalLeadCreateRequest = z.infer<
  typeof universalLeadCreateRequestSchema
>;
export type UniversalLeadCreateResponse = z.infer<
  typeof universalLeadCreateResponseSchema
>;
export type UniversalLeadCreateReceipt = z.infer<
  typeof universalLeadCreateReceiptSchema
>;
export function sameUniversalLeadCreateOriginal(
  left: UniversalLeadCreateOriginal,
  right: UniversalLeadCreateOriginal,
) {
  return (
    left.scope.userId === right.scope.userId &&
    left.scope.organizationId === right.scope.organizationId &&
    left.id === right.id &&
    left.operation === right.operation &&
    left.body === right.body
  );
}
