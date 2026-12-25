import { z } from 'zod';
import { crmSchemas } from './crm';

// Shared extraction of the existing quick-add intake. Raw drafts must remain
// separate from this validated, canonical CRM payload.
export type LeadService = 'construction' | 'interior';

export type LeadServiceOption = {
  value: LeadService;
  label: string;
};

/** Map canonical active industry keys, never arbitrary text entered by a client. */
export function leadServiceFromIndustryKey(key: string): LeadService | null {
  const normalized = key.toLowerCase().replaceAll('-', '_');
  if (normalized === 'construction') return 'construction';
  if (['interior', 'interiors', 'interior_design'].includes(normalized))
    return 'interior';
  return null;
}

export type RequirementType = 'text' | 'number' | 'select' | 'boolean';
export type RequirementField = {
  id: string;
  version: number;
  name: string;
  key: string;
  sortOrder: number;
  active: boolean;
  required: boolean;
  industryId: string | null;
  fieldType: RequirementType;
  options: string[];
};
export type RequirementIndustry = { id: string; name: string; key?: string };

export function mapRequirementField(
  value: Record<string, unknown>,
): RequirementField {
  const type = value.field_type;
  return {
    id: typeof value.id === 'string' ? value.id : '',
    version: typeof value.version === 'number' ? value.version : 1,
    name: typeof value.name === 'string' ? value.name : '',
    key: typeof value.key === 'string' ? value.key : '',
    sortOrder: typeof value.sort_order === 'number' ? value.sort_order : 0,
    active: value.active !== false,
    required: value.required === true,
    industryId:
      typeof value.industry_id === 'string' ? value.industry_id : null,
    fieldType:
      type === 'number' || type === 'select' || type === 'boolean'
        ? type
        : 'text',
    options: Array.isArray(value.options)
      ? value.options.filter((v): v is string => typeof v === 'string')
      : [],
  };
}
export function requirementKey(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}
export function applicableFields(
  fields: readonly RequirementField[],
  industryId: string | null,
) {
  return fields
    .filter(
      (field) =>
        field.active && (!field.industryId || field.industryId === industryId),
    )
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

export type QuickRequirementField = RequirementField & {
  service: 'construction' | 'interior' | null;
};
// These questions already have dedicated inputs in Add Lead. A configured
// field must not render as a duplicate question next to its existing input.
const builtInKeys = new Set([
  'service',
  'project_type',
  'plot_area_sq_yards',
  'floors',
  'built_up_area_sq_ft',
  'budget',
  'timeline',
  'property_type',
  'bhk',
  'interior_scope',
  'selected_work',
  'design_style',
]);
export function isBuiltInRequirementKey(key: string) {
  return builtInKeys.has(key);
}
export function quickRequirementFields(
  fields: readonly QuickRequirementField[],
  service: 'construction' | 'interior',
): QuickRequirementField[] {
  const seen = new Set<string>();
  return fields
    .filter((field) => {
      if (
        !field.active ||
        isBuiltInRequirementKey(field.key) ||
        (field.service !== null && field.service !== service) ||
        seen.has(field.key)
      )
        return false;
      seen.add(field.key);
      return true;
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

/** Existing quick-add control conversion. Keep the source answer strings in
 * durable capture; call this only while preparing an explicit new submission. */
export function prepareLeadIntakeRawAnswers(
  customAnswers: Readonly<Record<string, string>>,
  configuredFields: readonly QuickRequirementField[],
): Record<string, string | number | boolean> {
  return Object.fromEntries(
    configuredFields.flatMap((field) => {
      const answer = (customAnswers[field.key] ?? '').trim();
      if (!answer) return [];
      return [
        [
          field.key,
          field.fieldType === 'number'
            ? Number(answer)
            : field.fieldType === 'boolean'
              ? answer === 'yes'
              : answer,
        ],
      ];
    }),
  );
}

const rawText = z.string().max(16000);
/** Local form image, deliberately separate from canonical intake validation.
 * Both service subforms and incomplete strings survive a service change. */
export const leadIntakeRawCaptureSchema = z
  .object({
    name: rawText,
    phone: rawText,
    email: rawText,
    location: rawText,
    pincode: rawText,
    notes: rawText,
    service: z.enum(['', 'construction', 'interior']),
    sourceId: rawText,
    stageId: rawText,
    construction: z
      .object({
        projectType: rawText,
        plotArea: rawText,
        floors: rawText,
        builtUpArea: rawText,
        budget: rawText,
        timeline: rawText,
      })
      .strict(),
    interior: z
      .object({
        propertyType: rawText,
        bhk: rawText,
        scope: rawText,
        selectedWork: z.array(rawText).max(10),
        style: rawText,
        budget: rawText,
        timeline: rawText,
      })
      .strict(),
    customAnswers: z.record(z.string().max(64), rawText),
  })
  .strict()
  .refine(
    (value) =>
      Object.keys(value.customAnswers).length <= 100 &&
      new TextEncoder().encode(JSON.stringify(value)).byteLength <= 65536,
  );
export type LeadIntakeRawCapture = z.infer<typeof leadIntakeRawCaptureSchema>;

export const leadIntakeConstructionSchema = z
  .object({
    projectType: z.enum([
      'residential',
      'commercial',
      'renovation',
      'extension',
    ]),
    plotArea: z.string().trim().max(15),
    floors: z.enum(['ground', 'g1', 'g2', 'g3plus']),
    builtUpArea: z.string().trim().max(15),
    budget: z.string().trim().max(100),
    timeline: z.string().trim().max(100),
  })
  .strict();

export const leadIntakeInteriorSchema = z
  .object({
    propertyType: z.enum([
      'apartment',
      'villa',
      'independent_house',
      'office',
      'commercial_space',
    ]),
    bhk: z.string().trim().max(20),
    scope: z.enum(['end_to_end', 'selected_work']),
    selectedWork: z
      .array(
        z.enum([
          'modular_kitchen',
          'wardrobes',
          'tv_unit',
          'false_ceiling',
          'furniture',
          'lighting',
          'painting',
          'pooja_unit',
          'study_unit',
          'crockery_unit',
        ]),
      )
      .max(10),
    style: z.string().trim().max(100),
    budget: z.string().trim().max(100),
    timeline: z.string().trim().max(100),
  })
  .strict();

export const leadIntakeInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    phone: z.string().trim().min(3).max(50),
    email: z.string().trim().max(254),
    location: z.string().trim().max(500),
    pincode: z.string().trim().max(6),
    notes: z.string().trim().max(5000),
    service: z.enum(['construction', 'interior']),
    construction: leadIntakeConstructionSchema.optional(),
    interior: leadIntakeInteriorSchema.optional(),
    sourceId: z.uuid(),
    stageId: z.uuid(),
    extraRequirements: z
      .record(
        z.string().max(64),
        z.union([z.string().max(2000), z.number().finite(), z.boolean()]),
      )
      .default({}),
  })
  .strict();

export function validLeadIntakeArea(input: string): boolean {
  const value = Number(input);
  return (
    /^[0-9]+(?:\.[0-9]{1,2})?$/.test(input) &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= 10000000
  );
}

export type LeadIntakeInput = z.infer<typeof leadIntakeInputSchema>;

export function validateLeadIntakeDetails(
  data: LeadIntakeInput,
): { ok: false; message: string } | null {
  if (data.pincode && !/^[0-9]{6}$/.test(data.pincode))
    return { ok: false, message: 'Enter a valid 6-digit PIN code.' };

  if (
    data.service === 'construction' &&
    (!data.construction || !validLeadIntakeArea(data.construction.plotArea))
  )
    return {
      ok: false,
      message: 'Select construction details and a valid plot area.',
    };

  if (
    data.service === 'construction' &&
    data.construction?.builtUpArea &&
    !validLeadIntakeArea(data.construction.builtUpArea)
  )
    return {
      ok: false,
      message: 'Enter a valid built-up area in square feet.',
    };

  if (data.service === 'interior') {
    const details = data.interior;
    if (
      !details ||
      (!['office', 'commercial_space'].includes(details.propertyType) &&
        !['1_bhk', '2_bhk', '3_bhk', '4_bhk', '5_plus_bhk'].includes(
          details.bhk,
        )) ||
      (details.scope === 'selected_work' && !details.selectedWork.length)
    )
      return {
        ok: false,
        message: 'Complete the interior property, BHK and work scope.',
      };
  }

  return null;
}

export function validateLeadIntakeRequirements(
  data: LeadIntakeInput,
  allowed: readonly QuickRequirementField[],
):
  | { ok: true; values: Record<string, string | number | boolean> }
  | { ok: false; message: string } {
  const validExtra: Record<string, string | number | boolean> = {};
  for (const field of allowed) {
    const answer = data.extraRequirements[field.key];
    if (answer === undefined || answer === '') {
      if (field.required)
        return { ok: false, message: 'Answer required: ' + field.name };
      continue;
    }
    if (field.fieldType === 'number') {
      if (typeof answer !== 'number' || !Number.isFinite(answer))
        return {
          ok: false,
          message: 'Enter a valid number for ' + field.name,
        };
    } else if (field.fieldType === 'boolean') {
      if (typeof answer !== 'boolean')
        return { ok: false, message: 'Choose Yes or No for ' + field.name };
    } else if (
      typeof answer !== 'string' ||
      (field.fieldType === 'select' && !field.options.includes(answer))
    ) {
      return {
        ok: false,
        message: 'Choose a valid answer for ' + field.name,
      };
    }
    validExtra[field.key] = answer;
  }
  if (Object.keys(data.extraRequirements).some((key) => !(key in validExtra)))
    return {
      ok: false,
      message:
        'Some requirement fields changed. Refresh and review the lead form.',
    };

  return { ok: true, values: validExtra };
}

export function buildLeadIntakePayload(
  data: LeadIntakeInput,
  source: { id: string; key: string },
  industryId: string,
  validExtra: Record<string, string | number | boolean>,
) {
  const c = data.service === 'construction' ? data.construction : undefined;
  const i = data.service === 'interior' ? data.interior : undefined;
  const requirements: Record<string, string | number | boolean> =
    data.service === 'construction' && c
      ? {
          service: 'construction',
          project_type: c.projectType,
          plot_area_sq_yards: c.plotArea,
          floors: c.floors,
          ...(c.builtUpArea ? { built_up_area_sq_ft: c.builtUpArea } : {}),
          ...(c.budget ? { budget: c.budget } : {}),
          ...(c.timeline ? { timeline: c.timeline } : {}),
        }
      : i
        ? {
            service: 'interior',
            property_type: i.propertyType,
            ...(!['office', 'commercial_space'].includes(i.propertyType)
              ? { bhk: i.bhk }
              : {}),
            interior_scope: i.scope,
            ...(i.scope === 'selected_work'
              ? { selected_work: i.selectedWork.join(', ') }
              : {}),
            ...(i.style ? { design_style: i.style } : {}),
            ...(i.budget ? { budget: i.budget } : {}),
            ...(i.timeline ? { timeline: i.timeline } : {}),
          }
        : {};
  Object.assign(requirements, validExtra);

  return crmSchemas.leads.safeParse({
    name: data.name,
    phone: data.phone,
    email: data.email,
    source_id: source.id,
    stage_id: data.stageId,
    source_detail: source.key === 'manual' ? 'manual:entry' : 'manual:form',
    industry_id: industryId,
    service_type:
      data.service === 'construction' ? 'Construction' : 'Interiors',
    location: data.location,
    site_address: {
      line1: '',
      line2: '',
      city: data.location,
      region: '',
      postal_code: data.pincode,
      country_code: 'IN',
    },
    project_size: c ? c.plotArea + ' sq yards' : (i?.bhk ?? ''),
    requirements,
    notes: data.notes,
    budget_min: null,
    budget_max: null,
    expected_start_date: null,
  });
}
