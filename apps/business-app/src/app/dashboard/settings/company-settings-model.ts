import { z } from 'zod';
import {
  companySettingsAccessSchema,
  companySettingsCommandSchema,
  companySettingsOriginalSchema,
  companySettingsFormSchema,
  companySettingsSourceSchema,
  companySettingsSourceIndexSchema,
  companySettingsTemplateSchema,
} from './company-settings-schema';
import {
  COMPANY_SETTINGS_MAX_SOURCES,
  COMPANY_SETTINGS_MAX_TEMPLATES,
  type CompanySettingsAccess,
  type CompanySettingsForm,
  COMPANY_SETTINGS_MAX_WORKFLOWS,
  COMPANY_SETTINGS_MAX_DRAFTS,
  type CompanySettingsSource,
  type CompanySettingsSourceIndex,
  type CompanySettingsTarget,
  type CompanySettingsTemplate,
  type CompanySettingsView,
} from './company-settings-types';
type Source = {
  target: CompanySettingsTarget;
  values: CompanySettingsForm | null;
  valuesHash: string | null;
  submit: boolean;
  blockers: string[];
};
export type CompanySettingsIndex = {
  organizationId: string;
  access: CompanySettingsAccess | null;
  sources: ReadonlyMap<string, Source>;
  templates: readonly CompanySettingsTemplate[];
  message: string;
};
export function companySettingsIndex({
  organizationId,
  access,
  sources,
  sourceIndex,
  templates,
  reason,
}: {
  organizationId: string;
  access?: CompanySettingsAccess | undefined;
  sources?: readonly CompanySettingsSource[] | undefined;
  templates?: readonly CompanySettingsTemplate[] | undefined;
  sourceIndex?: readonly CompanySettingsSourceIndex[] | undefined;
  reason?: string | null | undefined;
}): CompanySettingsIndex {
  const unavailable = (): CompanySettingsIndex => ({
    organizationId,
    access: null,
    sources: new Map(),
    templates: [],
    message:
      typeof reason === 'string' && reason.length > 0 && reason.length <= 1000
        ? reason
        : 'Sync complete company settings and current section access before editing.',
  });
  const grant = companySettingsAccessSchema.safeParse(access);
  const full = z
    .array(companySettingsSourceSchema)
    .max(COMPANY_SETTINGS_MAX_SOURCES)
    .safeParse(sources);
  const metadata = z
    .array(companySettingsSourceIndexSchema)
    .max(COMPANY_SETTINGS_MAX_SOURCES)
    .safeParse(sourceIndex);
  if (
    sourceIndex !== undefined
      ? !metadata.success ||
        (sources !== undefined && (!full.success || full.data.length > 0))
      : !full.success
  )
    return unavailable();
  const rows: Source[] =
    sourceIndex !== undefined && metadata.success
      ? metadata.data.map((source) => ({ ...source, values: null }))
      : full.success
        ? full.data.map((source) => ({ ...source, valuesHash: null }))
        : [];
  const catalog = z
    .array(companySettingsTemplateSchema)
    .max(COMPANY_SETTINGS_MAX_TEMPLATES)
    .safeParse(templates);
  if (
    !z.uuid().safeParse(organizationId).success ||
    !grant.success ||
    !grant.data.complete ||
    !catalog.success ||
    (reason !== undefined && reason !== null) ||
    new Set(rows.map((source) => source.target.key)).size !== rows.length ||
    new Set(catalog.data.map((template) => template.id)).size !==
      catalog.data.length ||
    rows.some(
      (source) =>
        !grant.data.readSections.includes(source.target.section) ||
        (!['branding', 'draft_branding'].includes(source.target.section) &&
          source.target.recordId !== organizationId),
    ) ||
    grant.data.submit !== rows.some((source) => source.submit) ||
    (!grant.data.readSections.includes('invoice_template') &&
      catalog.data.length > 0) ||
    rows.filter(
      (source) =>
        source.target.section === 'workflow' &&
        source.target.key !== 'workflow:__new__',
    ).length > COMPANY_SETTINGS_MAX_WORKFLOWS ||
    rows.filter((source) => source.target.section === 'draft_branding').length >
      COMPANY_SETTINGS_MAX_DRAFTS
  )
    return unavailable();
  for (const section of [
    'company',
    'branding',
    'billing',
    'invoice_template',
  ] as const)
    if (
      rows.filter((source) => source.target.section === section).length !==
      (grant.data.readSections.includes(section) ? 1 : 0)
    )
      return unavailable();
  if (
    grant.data.readSections.includes('workflow') &&
    (!rows.some((source) => source.target.key === 'workflow:construction') ||
      !rows.some((source) => source.target.key === 'workflow:interior') ||
      !rows.some((source) => source.target.key === 'workflow:__new__'))
  )
    return unavailable();
  return {
    organizationId,
    access: grant.data,
    sources: new Map(rows.map((source) => [source.target.key, source])),
    templates: catalog.data,
    message: '',
  };
}
export function sameCompanySettingsTarget(
  a: CompanySettingsTarget,
  b: CompanySettingsTarget,
): boolean {
  return (
    a.section === b.section &&
    a.key === b.key &&
    a.recordId === b.recordId &&
    a.title === b.title &&
    a.context === b.context &&
    a.version === b.version
  );
}
export function sameCompanySettingsForm(
  a: CompanySettingsForm | null,
  b: CompanySettingsForm | null,
): boolean {
  if (a === null || b === null) return a === b;
  const first = companySettingsFormSchema.safeParse(a),
    second = companySettingsFormSchema.safeParse(b);
  return (
    first.success &&
    second.success &&
    JSON.stringify(first.data) === JSON.stringify(second.data)
  );
}
export function selectCompanySettings(
  index: CompanySettingsIndex | null,
  organizationId: string,
  key: string,
) {
  if (!index?.access?.complete || index.organizationId !== organizationId)
    return null;
  const source = index.sources.get(key);
  if (!source || !index.access.readSections.includes(source.target.section))
    return null;
  return {
    organizationId,
    key,
    source,
    target: source.target,
    values: source.values,
    valuesHash: source.valuesHash,
    templates: index.templates,
    submit: index.access.submit && source.submit,
    scope: JSON.stringify([
      organizationId,
      source.target,
      source.submit,
      source.valuesHash ?? source.values,
      source.target.section === 'invoice_template' ? index.templates : [],
    ]),
  };
}
export type CompanySettingsSelection = NonNullable<
  ReturnType<typeof selectCompanySettings>
>;
export function companySettingsCommand(
  organizationId: string,
  target: CompanySettingsTarget,
  values: CompanySettingsForm,
) {
  const result = companySettingsCommandSchema.safeParse({
    operation: 'settings_save',
    organizationId,
    target,
    values,
  });
  return result.success ? result.data : null;
}
export function companySettingsOriginal(
  organizationId: string,
  target: CompanySettingsTarget,
  values: CompanySettingsForm,
) {
  const result = companySettingsOriginalSchema.safeParse({
    operation: 'settings_save',
    organizationId,
    target,
    values,
  });
  return result.success ? result.data : null;
}
export function canEditCompanySettings(
  view: CompanySettingsView | null,
  selection: CompanySettingsSelection | null,
): boolean {
  return (
    !!view &&
    !!selection &&
    selection.submit &&
    view.organizationId === selection.organizationId &&
    view.key === selection.key &&
    view.status === 'draft' &&
    view.canSave &&
    !view.conflict &&
    !!view.currentTarget &&
    sameCompanySettingsTarget(view.currentTarget, selection.target) &&
    sameCompanySettingsTarget(view.target, selection.target) &&
    sameCompanySettingsCurrent(view, selection)
  );
}
export function sameCompanySettingsCurrent(
  view: CompanySettingsView,
  selection: CompanySettingsSelection,
): boolean {
  return (
    !!view.currentValues &&
    (selection.valuesHash !== null
      ? view.currentValuesHash === selection.valuesHash
      : sameCompanySettingsForm(view.currentValues, selection.values))
  );
}
export function canSubmitCompanySettings(
  view: CompanySettingsView | null,
  selection: CompanySettingsSelection | null,
  values: CompanySettingsForm | null,
): boolean {
  return (
    canEditCompanySettings(view, selection) &&
    !!view?.canSubmit &&
    !!values &&
    sameCompanySettingsForm(view.values, values) &&
    !!companySettingsCommand(view.organizationId, view.target, values) &&
    (view.target.section !== 'invoice_template' ||
      ('templateId' in values &&
        selection!.templates.some(
          (template) => template.id === values.templateId,
        )))
  );
}
