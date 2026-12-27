import { z } from 'zod';
import {
  companyConstructionStages,
  type CompanyConstructionStage,
} from '@business-os/core/company-construction-defaults';
import { companyCategoryOptions } from './company-categories';
import {
  COMPANY_SETTINGS_MAX_RAW_BYTES,
  COMPANY_SETTINGS_MAX_VERSION,
  COMPANY_SETTINGS_SECTIONS,
  type CompanySettingsForm,
  type CompanySettingsSection,
  type CompanySettingsWorkflowForm,
} from './company-settings-types';

const raw = z.string().max(16000);
const small = z.string().max(128);
const asciiTrim = (value: string) => value.replace(/^ +| +$/g, '');
const length = (value: string) => Array.from(value).length;
const text = (max: number) =>
  z.string().refine((value) => length(value) <= max);
export function companySettingsValidText(value: string): boolean {
  return Array.from(value).every((character) => {
    const point = character.codePointAt(0)!;
    return point !== 0 && !(point >= 0xd800 && point <= 0xdfff);
  });
}
function validJson(value: unknown): boolean {
  if (typeof value === 'string') return companySettingsValidText(value);
  if (Array.isArray(value)) return value.every(validJson);
  if (value !== null && typeof value === 'object')
    return Object.entries(value).every(
      ([key, item]) => companySettingsValidText(key) && validJson(item),
    );
  return (
    value === null || typeof value === 'boolean' || typeof value === 'number'
  );
}
/** PostgreSQL jsonb's canonical separators add a space after each colon/comma. */
export function companySettingsJsonbBytes(value: unknown): number {
  const spaces = (item: unknown): number => {
    if (Array.isArray(item))
      return (
        Math.max(0, item.length - 1) +
        item.reduce((sum, part) => sum + spaces(part), 0)
      );
    if (item !== null && typeof item === 'object') {
      const values = Object.values(item).filter((value) => value !== undefined);
      return (
        values.length +
        Math.max(0, values.length - 1) +
        values.reduce<number>((sum, part) => sum + spaces(part), 0)
      );
    }
    return 0;
  };
  return new TextEncoder().encode(JSON.stringify(value)).length + spaces(value);
}
export const companySettingsAccessSchema = z
  .object({
    schemaVersion: z.literal(1),
    complete: z.boolean(),
    submit: z.boolean(),
    readSections: z
      .array(z.enum(COMPANY_SETTINGS_SECTIONS))
      .max(6)
      .refine((values) => new Set(values).size === values.length),
  })
  .strict();
export function companySettingsSectionForKey(
  key: string,
): CompanySettingsSection | null {
  if (['company', 'branding', 'billing', 'invoice_template'].includes(key))
    return key as CompanySettingsSection;
  if (key === 'workflow:__new__' || /^workflow:[a-z][a-z0-9-]{0,59}$/.test(key))
    return 'workflow';
  if (
    key.startsWith('draft_branding:') &&
    key === key.toLowerCase() &&
    z.uuid().safeParse(key.slice(15)).success
  )
    return 'draft_branding';
  return null;
}
export const companySettingsSourceKeySchema = z
  .string()
  .max(80)
  .refine((key) => companySettingsSectionForKey(key) !== null);
export const companySettingsTargetSchema = z
  .object({
    section: z.enum(COMPANY_SETTINGS_SECTIONS),
    key: z.string().min(1).max(80),
    recordId: z.uuid(),
    title: z
      .string()
      .min(1)
      .max(400)
      .refine(
        (value) => length(value) <= 200 && companySettingsValidText(value),
      ),
    context: z
      .string()
      .length(69)
      .refine(
        (value) =>
          value[36] === ':' &&
          value === value.toLowerCase() &&
          z.uuid().safeParse(value.slice(0, 36)).success &&
          /^[a-f0-9]{32}$/.test(value.slice(37)),
      ),
    version: z.number().int().min(1).max(2147483647),
  })
  .strict()
  .refine((target) =>
    target.section === 'workflow'
      ? target.key === 'workflow:__new__' ||
        /^workflow:[a-z][a-z0-9-]{0,59}$/.test(target.key)
      : target.section === 'draft_branding'
        ? target.key === 'draft_branding:' + target.recordId &&
          target.key === target.key.toLowerCase()
        : target.key === target.section,
  );
export const companySettingsCompanyFormSchema = z
  .object({
    tradeName: raw,
    businessType: raw,
    pan: small,
    cin: small,
    phone: raw,
    email: raw,
    website: raw,
    address: raw,
    city: raw,
    state: raw,
    pin: small,
    categories: z.array(z.string().max(200)).max(8),
    bankHolder: raw,
    bankAccount: small,
    bankIfsc: small,
    bankName: raw,
    bankBranch: raw,
  })
  .strict();
export const companySettingsBrandingFormSchema = z
  .object({
    prefix: small,
    validityDays: small,
    defaultTerms: raw,
    defaultCustomerNotes: raw,
    showQuantity: z.boolean(),
    showUnitRate: z.boolean(),
    showSpecifications: z.boolean(),
    accent: small,
    logoDataUri: z.string().max(240000),
    coverImageDataUri: z.string().max(120000),
    detailImageDataUri: z.string().max(80000),
    materialsImageDataUri: z.string().max(90000),
  })
  .strict();
export const companySettingsBillingFormSchema = z
  .object({
    legalName: raw,
    address: raw,
    stateCode: small,
    gstin: small,
    authorizedSignatory: raw,
  })
  .strict();
export const companySettingsInvoiceFormSchema = z
  .object({
    templateId: small,
    mode: z.enum(['preset', 'custom']),
    layout: small,
    accent: small,
    subtitle: raw,
    footer: raw,
    showUnit: z.boolean(),
    showDiscount: z.boolean(),
    blankRows: small,
  })
  .strict();
export const companySettingsWorkflowFormSchema = z
  .object({
    industryKey: small,
    rows: z
      .array(
        z
          .object({
            id: small,
            name: raw,
            description: raw,
            percent: small.nullable(),
            repeatsPerFloor: z.boolean(),
            days: small,
            items: z
              .array(
                z
                  .object({
                    id: small,
                    kind: small,
                    title: raw,
                    days: small,
                    guideText: raw,
                    guideVideoUrl: raw,
                  })
                  .strict(),
              )
              .max(100),
          })
          .strict(),
      )
      .max(30),
  })
  .strict()
  .refine(
    (value) =>
      value.rows.reduce((sum, row) => sum + row.items.length, 0) <= 400,
  );
export const companySettingsDraftBrandingFormSchema = z
  .object({ apply: z.boolean() })
  .strict();
export const companySettingsFormSchemas = {
  company: companySettingsCompanyFormSchema,
  branding: companySettingsBrandingFormSchema,
  billing: companySettingsBillingFormSchema,
  invoice_template: companySettingsInvoiceFormSchema,
  workflow: companySettingsWorkflowFormSchema,
  draft_branding: companySettingsDraftBrandingFormSchema,
};
export const companySettingsFormSchema = z
  .union([
    companySettingsCompanyFormSchema,
    companySettingsBrandingFormSchema,
    companySettingsBillingFormSchema,
    companySettingsInvoiceFormSchema,
    companySettingsWorkflowFormSchema,
    companySettingsDraftBrandingFormSchema,
  ])
  .refine(
    (value) =>
      companySettingsJsonbBytes(value) <= COMPANY_SETTINGS_MAX_RAW_BYTES,
  );
/** Saved sources and original receipts retain the earlier code-point envelope.
 * New preparation uses the phone/browser UTF-16 budget. A long historical value
 * remains readable; this check never truncates or rewrites it into a new save. */
export function companySettingsRawUnits(value: unknown, key = ''): boolean {
  if (typeof value === 'string') {
    const images: Record<string, number> = {
      logoDataUri: 240000,
      coverImageDataUri: 120000,
      detailImageDataUri: 80000,
      materialsImageDataUri: 90000,
    };
    const small = new Set([
      'pan',
      'cin',
      'pin',
      'bankAccount',
      'bankIfsc',
      'prefix',
      'validityDays',
      'accent',
      'stateCode',
      'gstin',
      'templateId',
      'mode',
      'layout',
      'blankRows',
      'industryKey',
      'id',
      'kind',
      'days',
      'percent',
    ]);
    const limit =
      images[key] ??
      (key === 'categories' ? 200 : small.has(key) ? 128 : 16000);
    return value.length <= limit;
  }
  if (Array.isArray(value))
    return value.every((item) => companySettingsRawUnits(item, key));
  if (value !== null && typeof value === 'object')
    return Object.entries(value).every(([name, item]) =>
      companySettingsRawUnits(item, name),
    );
  return true;
}
export const companySettingsRawFormSchema = companySettingsFormSchema.refine(
  companySettingsRawUnits,
  'This preparation exceeds the phone text limit. Its earlier saved original remains readable.',
);
function checked<T>(schema: z.ZodType<T>, value: unknown): T {
  return schema.parse(value);
}
/** Raw form values and receipts stay byte-for-byte unchanged. This separate
 * conversion is the only preparation of the existing canonical writer input. */
export function prepareCompanySettingsValues(
  section: CompanySettingsSection,
  input: unknown,
  historical = false,
): unknown {
  const values = companySettingsFormSchemas[section].parse(input);
  if (!historical) companySettingsRawFormSchema.parse(values);
  if (
    !validJson(values) ||
    companySettingsJsonbBytes(values) > COMPANY_SETTINGS_MAX_RAW_BYTES
  )
    throw Error('Invalid settings text.');
  if (section === 'company') {
    const v = companySettingsCompanyFormSchema.parse(values);
    const canonical = Object.fromEntries(
      Object.entries(v).map(([key, value]) => [
        key,
        typeof value === 'string' ? asciiTrim(value) : value,
      ]),
    );
    for (const key of ['pan', 'cin', 'bankIfsc'])
      canonical[key] = String(canonical[key]).toUpperCase();
    return checked(
      z
        .object({
          tradeName: text(200),
          businessType: text(80),
          pan: z.string().regex(/^$|^[A-Z]{5}[0-9]{4}[A-Z]$/),
          cin: text(25),
          phone: text(40),
          email: z.union([z.literal(''), z.email().max(254)]),
          website: z.union([
            z.literal(''),
            z
              .url()
              .max(255)
              .refine((value) => value.startsWith('https://')),
          ]),
          address: text(1000),
          city: text(100),
          state: text(100),
          pin: z.string().regex(/^$|^[0-9]{6}$/),
          categories: z.array(z.enum(companyCategoryOptions)).max(8),
          bankHolder: text(200),
          bankAccount: z.string().regex(/^$|^[0-9]{6,34}$/),
          bankIfsc: z.string().regex(/^$|^[A-Z]{4}0[A-Z0-9]{6}$/),
          bankName: text(120),
          bankBranch: text(160),
        })
        .strict(),
      canonical,
    );
  }
  if (section === 'billing') {
    const v = companySettingsBillingFormSchema.parse(values);
    const result = checked(
      z
        .object({
          legalName: text(200).refine((value) => length(value) >= 2),
          address: text(1000).refine((value) => length(value) >= 5),
          stateCode: z.string().regex(/^[0-9]{2}$/),
          gstin: z
            .string()
            .regex(/^$|^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/),
          authorizedSignatory: text(150),
        })
        .strict(),
      {
        ...v,
        legalName: asciiTrim(v.legalName),
        address: asciiTrim(v.address),
        gstin: asciiTrim(v.gstin).toUpperCase(),
        authorizedSignatory: asciiTrim(v.authorizedSignatory),
      },
    );
    if (
      (result.gstin && !result.gstin.startsWith(result.stateCode)) ||
      companySettingsJsonbBytes(result) > 3300
    )
      throw Error('Check the billing state, GSTIN and profile size.');
    return result;
  }
  if (section === 'branding') {
    const v = companySettingsBrandingFormSchema.parse(values);
    const image = (max: number) =>
      z
        .string()
        .max(max)
        .regex(/^$|^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/);
    return checked(
      z
        .object({
          prefix: z.string().regex(/^[A-Z][A-Z0-9-]{0,15}$/),
          validityDays: z
            .string()
            .regex(/^[0-9]{1,3}$/)
            .refine((value) => Number(value) >= 1 && Number(value) <= 365),
          defaultTerms: text(10000),
          defaultCustomerNotes: text(10000),
          showQuantity: z.boolean(),
          showUnitRate: z.boolean(),
          showSpecifications: z.boolean(),
          accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
          logoDataUri: image(180000),
          coverImageDataUri: image(85000),
          detailImageDataUri: image(55000),
          materialsImageDataUri: image(60000),
        })
        .strict()
        .refine(
          (value) =>
            JSON.stringify({
              accent: value.accent,
              logo_data_uri: value.logoDataUri,
              cover_image_data_uri: value.coverImageDataUri,
              detail_image_data_uri: value.detailImageDataUri,
              materials_image_data_uri: value.materialsImageDataUri,
            }).length <= 190000,
        ),
      v,
    );
  }
  if (section === 'invoice_template') {
    const v = companySettingsInvoiceFormSchema.parse(values);
    z.uuid().parse(v.templateId);
    if (v.mode === 'preset') return { templateId: v.templateId, style: null };
    const style = checked(
      z
        .object({
          layout: z.enum(['modern', 'classic', 'minimal']),
          accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
          subtitle: text(120),
          footer: text(400),
          showUnit: z.boolean(),
          showDiscount: z.boolean(),
          blankRows: z
            .string()
            .regex(/^[0-9]{1,2}$/)
            .refine((value) => Number(value) >= 1 && Number(value) <= 10),
        })
        .strict(),
      {
        layout: v.layout,
        accent: v.accent,
        subtitle: v.subtitle,
        footer: v.footer,
        showUnit: v.showUnit,
        showDiscount: v.showDiscount,
        blankRows: v.blankRows,
      },
    );
    return {
      templateId: v.templateId,
      style: { ...style, blankRows: Number(style.blankRows) },
    };
  }
  if (section === 'workflow') {
    const v = values as CompanySettingsWorkflowForm;
    if (!/^[a-z][a-z0-9-]{0,59}$/.test(v.industryKey))
      throw Error('Choose a valid industry key.');
    const days = (value: string) => {
      if (!/^[0-9]{1,3}$/.test(value) || Number(value) > 365)
        throw Error('Check workflow durations.');
      return Number(value);
    };
    const rows = companyConstructionStages.parse(
      v.rows.map((row) => {
        if (
          row.percent !== null &&
          !/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(
            row.percent,
          )
        )
          throw Error('Check the retained legacy workflow percentage.');
        return {
          ...row,
          days: days(row.days),
          percent: row.percent === null ? undefined : Number(row.percent),
          items: row.items.map((item) => {
            if (!/^[A-Za-z0-9_-]{1,80}$/.test(item.id))
              throw Error('Check workflow item identifiers.');
            return { ...item, days: days(item.days) };
          }),
        };
      }),
    );
    if (companySettingsJsonbBytes(rows) > 300000)
      throw Error('Workflow is too large.');
    return rows;
  }
  return checked(z.object({ apply: z.literal(true) }).strict(), values);
}
function sameSection(
  value: {
    target: { section: CompanySettingsSection; key: string };
    values: unknown;
  },
  submit: boolean,
  historical = false,
): boolean {
  try {
    if (submit)
      prepareCompanySettingsValues(
        value.target.section,
        value.values,
        historical,
      );
    else companySettingsFormSchemas[value.target.section].parse(value.values);
    if (value.target.section === 'workflow') {
      const form = companySettingsWorkflowFormSchema.parse(value.values);
      if (value.target.key === 'workflow:__new__') {
        if (!submit && form.industryKey !== '') return false;
      } else if (value.target.key !== 'workflow:' + form.industryKey)
        return false;
    }
    return true;
  } catch {
    return false;
  }
}
export const companySettingsSourceSchema = z
  .object({
    target: companySettingsTargetSchema,
    values: companySettingsFormSchema,
    submit: z.boolean(),
    blockers: z.array(z.string().min(1).max(1000)).max(20),
  })
  .strict()
  .refine(
    (value) =>
      sameSection(value, false) &&
      (!value.submit ||
        (value.blockers.length === 0 &&
          value.target.version <= COMPANY_SETTINGS_MAX_VERSION)),
  );
export const companySettingsSourceIndexSchema = z
  .object({
    target: companySettingsTargetSchema,
    submit: z.boolean(),
    blockers: z.array(z.string().min(1).max(1000)).max(20),
    valuesHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict()
  .refine(
    (value) =>
      !value.submit ||
      (value.blockers.length === 0 &&
        value.target.version <= COMPANY_SETTINGS_MAX_VERSION),
  );
export const companySettingsTemplateSchema = z
  .object({
    id: z.uuid(),
    name: text(200).refine((value) => length(value) > 0),
    config: z
      .object({
        layout: z.enum(['modern', 'classic', 'minimal']),
        accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
        subtitle: text(120),
        footer: text(400),
        showUnit: z.boolean(),
        showDiscount: z.boolean(),
        blankRows: z.number().int().min(1).max(10),
        customFields: z
          .array(z.object({ label: text(80), value: text(300) }).strict())
          .max(10),
      })
      .strict(),
  })
  .strict();
const command = z
  .object({
    operation: z.literal('settings_save'),
    organizationId: z.uuid(),
    target: companySettingsTargetSchema,
    values: companySettingsFormSchema,
  })
  .strict();
function validParent(value: {
  organizationId: string;
  target: { section: CompanySettingsSection; recordId: string };
}): boolean {
  return (
    ['branding', 'draft_branding'].includes(value.target.section) ||
    value.target.recordId === value.organizationId
  );
}
function validResult(value: {
  target: {
    section: CompanySettingsSection;
    recordId: string;
    version: number;
  };
  values: unknown;
  result: { recordId: string; version: number };
}): boolean {
  const expected =
    value.target.section === 'invoice_template'
      ? companySettingsInvoiceFormSchema.parse(value.values).templateId
      : value.target.recordId;
  return (
    value.result.recordId === expected &&
    value.result.version === value.target.version + 1
  );
}
/** Read the exact historical request envelope without re-running today's
 * canonical business rules. Only a new command uses sameSection(..., true). */
function originalSection(value: {
  target: { section: CompanySettingsSection; key: string };
  values: unknown;
}): boolean {
  const parsed = companySettingsFormSchemas[value.target.section].safeParse(
    value.values,
  );
  if (
    !parsed.success ||
    !validJson(parsed.data) ||
    companySettingsJsonbBytes(parsed.data) > COMPANY_SETTINGS_MAX_RAW_BYTES
  )
    return false;
  if (value.target.section !== 'workflow') return true;
  const form = companySettingsWorkflowFormSchema.parse(parsed.data);
  return (
    /^[a-z][a-z0-9-]{0,59}$/.test(form.industryKey) &&
    form.rows.length > 0 &&
    (value.target.key === 'workflow:__new__' ||
      value.target.key === 'workflow:' + form.industryKey)
  );
}
export const companySettingsOriginalSchema = command.refine(
  (value) =>
    validParent(value) &&
    value.target.version <= COMPANY_SETTINGS_MAX_VERSION &&
    originalSection(value),
);
export const companySettingsCommandSchema = command.refine(
  (value) =>
    validParent(value) &&
    value.target.version <= COMPANY_SETTINGS_MAX_VERSION &&
    sameSection(value, true),
);
export const companySettingsResultSchema = z
  .object({
    saved: z.literal(true),
    recordId: z.uuid(),
    version: z.number().int().min(2).max(2147483647),
  })
  .strict();
export const companySettingsReceiptSchema = command
  .extend({
    ok: z.literal(true),
    submissionId: z.uuid(),
    result: companySettingsResultSchema,
  })
  .strict()
  .refine(
    (value) =>
      originalSection(value) &&
      value.target.version <= COMPANY_SETTINGS_MAX_VERSION &&
      validParent(value) &&
      validResult(value),
  );
export const companySettingsDatabaseReceiptSchema = z
  .object({
    organization_id: z.uuid(),
    submission_id: z.uuid(),
    target: companySettingsTargetSchema,
    values: companySettingsFormSchema,
    result: companySettingsResultSchema,
  })
  .strict()
  .refine(
    (value) =>
      originalSection(value) &&
      value.target.version <= COMPANY_SETTINGS_MAX_VERSION &&
      validParent({
        organizationId: value.organization_id,
        target: value.target,
      }) &&
      validResult(value),
  );
export function validateCompanySettingsSubmission(
  section: CompanySettingsSection,
  input: unknown,
): CompanySettingsForm {
  const rawValues = companySettingsFormSchemas[section].parse(
    companySettingsRawFormSchema.parse(input),
  );
  prepareCompanySettingsValues(section, rawValues);
  return rawValues;
}
export function companySettingsWorkflowValues(
  rows: CompanyConstructionStage[],
  industryKey: string,
): CompanySettingsWorkflowForm {
  return {
    industryKey,
    rows: companyConstructionStages.parse(rows).map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description ?? '',
      percent: row.percent === undefined ? null : String(row.percent),
      repeatsPerFloor: row.repeatsPerFloor,
      days: String(row.days),
      items: row.items.map((item) => ({
        id: item.id,
        kind: item.kind,
        title: item.title,
        days: String(item.days),
        guideText: item.guideText ?? '',
        guideVideoUrl: item.guideVideoUrl ?? '',
      })),
    })),
  };
}
