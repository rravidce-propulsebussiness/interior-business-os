import 'server-only';
import { pageServices } from '@business-os/auth/server';
import {
  defaultCompanyConstructionStages,
  defaultInteriorStages,
} from '@business-os/core/company-construction-defaults';
import { z } from 'zod';
import {
  companySettingsAccessSchema,
  companySettingsSourceSchema,
  companySettingsTemplateSchema,
  companySettingsWorkflowFormSchema,
  companySettingsWorkflowValues,
  prepareCompanySettingsValues,
} from './company-settings-schema';
import {
  COMPANY_SETTINGS_MAX_DRAFTS,
  COMPANY_SETTINGS_MAX_SOURCES,
  COMPANY_SETTINGS_MAX_TEMPLATES,
  COMPANY_SETTINGS_MAX_WORKFLOWS,
  COMPANY_SETTINGS_SECTIONS,
  type CompanySettingsAccess,
  type CompanySettingsSource,
  type CompanySettingsTemplate,
} from './company-settings-types';
const unavailable =
  'Current company settings, complete source inventory and section permissions could not be confirmed.';
const contextSchema = z
  .object({
    organization_id: z.uuid(),
    complete: z.boolean(),
    can_submit: z.boolean(),
    read_sections: z.array(z.enum(COMPANY_SETTINGS_SECTIONS)).max(6),
    sources: z
      .array(companySettingsSourceSchema)
      .max(COMPANY_SETTINGS_MAX_SOURCES),
    templates: z
      .array(companySettingsTemplateSchema)
      .max(COMPANY_SETTINGS_MAX_TEMPLATES),
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict();
export type CompanySettingsContext = {
  access: CompanySettingsAccess;
  sources: CompanySettingsSource[];
  templates: CompanySettingsTemplate[];
  reason: string | null;
};
export function parseCompanySettingsContext(
  value: unknown,
  organizationId: string,
): CompanySettingsContext {
  const parsed = contextSchema.safeParse(value);
  if (!parsed.success || parsed.data.organization_id !== organizationId)
    throw Error(unavailable);
  const data = parsed.data;
  const access = companySettingsAccessSchema.parse({
    schemaVersion: 1,
    complete: data.complete,
    submit: data.can_submit,
    readSections: data.read_sections,
  });
  if (!data.complete) {
    if (
      data.can_submit ||
      data.read_sections.length ||
      data.sources.length ||
      data.templates.length ||
      !data.reason
    )
      throw Error(unavailable);
    return { access, sources: [], templates: [], reason: data.reason };
  }
  if (
    data.reason !== null ||
    data.can_submit !== data.sources.some((source) => source.submit) ||
    new Set(data.sources.map((source) => source.target.key)).size !==
      data.sources.length ||
    new Set(data.templates.map((template) => template.id)).size !==
      data.templates.length ||
    data.sources.some(
      (source) => !access.readSections.includes(source.target.section),
    ) ||
    (!access.readSections.includes('invoice_template') &&
      data.templates.length > 0)
  )
    throw Error(unavailable);
  for (const section of [
    'company',
    'branding',
    'billing',
    'invoice_template',
  ] as const) {
    const rows = data.sources.filter(
      (source) => source.target.section === section,
    );
    if (rows.length !== (access.readSections.includes(section) ? 1 : 0))
      throw Error(unavailable);
  }
  const workflow = data.sources.filter(
    (source) => source.target.section === 'workflow',
  );
  if (
    workflow.length > COMPANY_SETTINGS_MAX_WORKFLOWS + 1 ||
    (access.readSections.includes('workflow') &&
      (!workflow.some(
        (source) => source.target.key === 'workflow:construction',
      ) ||
        !workflow.some((source) => source.target.key === 'workflow:interior') ||
        !workflow.some(
          (source) => source.target.key === 'workflow:__new__',
        ))) ||
    data.sources.filter((source) => source.target.section === 'draft_branding')
      .length > COMPANY_SETTINGS_MAX_DRAFTS
  )
    throw Error(unavailable);
  const sources = data.sources.map((source): CompanySettingsSource => {
    if (
      !['branding', 'draft_branding'].includes(source.target.section) &&
      source.target.recordId !== organizationId
    )
      throw Error(unavailable);
    if (source.target.section !== 'workflow') return source;
    const values = companySettingsWorkflowFormSchema.parse(source.values);
    if (values.rows.length === 0)
      return {
        ...source,
        values: companySettingsWorkflowValues(
          source.target.key === 'workflow:__new__'
            ? ['Planning', 'Delivery', 'Quality review'].map((name, index) => ({
                id: 'stage-' + (index + 1),
                name,
                description: '',
                repeatsPerFloor: false,
                days: index === 0 ? 5 : 10,
                items: [],
              }))
            : source.target.key === 'workflow:interior'
              ? defaultInteriorStages
              : defaultCompanyConstructionStages,
          values.industryKey,
        ),
      };
    prepareCompanySettingsValues(
      'workflow',
      source.target.key === 'workflow:__new__'
        ? { ...values, industryKey: 'new-industry' }
        : values,
    );
    return source;
  });
  return { access, sources, templates: data.templates, reason: null };
}
export async function loadCompanySettingsContext(
  organizationId: string,
): Promise<CompanySettingsContext> {
  z.uuid().parse(organizationId);
  const { client } = await pageServices();
  const result = await client.rpc('company_settings_context', {
    p_org: organizationId,
  });
  if (result.error?.code === '42501')
    return {
      access: {
        schemaVersion: 1,
        complete: false,
        submit: false,
        readSections: [],
      },
      sources: [],
      templates: [],
      reason: unavailable,
    };
  if (result.error) throw Error(unavailable);
  return parseCompanySettingsContext(result.data, organizationId);
}
