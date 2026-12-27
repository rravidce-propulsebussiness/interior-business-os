import { z } from 'zod';
import {
  companySettingsAccessSchema,
  companySettingsSourceIndexSchema,
  companySettingsTargetSchema,
} from './company-settings-schema';
import type {
  CompanySettingsSection,
  CompanySettingsTarget,
} from './company-settings-types';

const sectionTabs: Record<CompanySettingsSection, string> = {
  company: 'company',
  branding: 'branding',
  billing: 'invoice',
  invoice_template: 'invoice',
  workflow: 'payments',
  draft_branding: 'branding',
};
export function companySettingsSectionTab(
  section: CompanySettingsSection,
): string {
  return sectionTabs[section];
}
/** Native and shared routing accept the same exact Settings tabs and anchors. */
export function companySettingsRoute(
  url: URL,
  section?: CompanySettingsSection,
): boolean {
  if (url.pathname !== '/dashboard/settings') return false;
  if (!url.search) return !url.hash;
  const tab = url.searchParams.get('tab');
  if (
    !tab ||
    url.search !== '?tab=' + tab ||
    ![
      'company',
      'branding',
      'invoice',
      'payments',
      'documents',
      'preferences',
      'team',
    ].includes(tab) ||
    (section && sectionTabs[section] !== tab)
  )
    return false;
  return (
    !url.hash ||
    (tab === 'branding' &&
      ['#brand-identity', '#quotation-template-settings'].includes(url.hash)) ||
    (tab === 'payments' && url.hash === '#company-payment-stages')
  );
}

export async function requestCompanySettingsReview(
  organizationId: string,
  target: CompanySettingsTarget,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !z.uuid().safeParse(organizationId).success ||
    !companySettingsTargetSchema.safeParse(target).success
  )
    return false;
  const url = window.location.href;
  if (!companySettingsRoute(new URL(url), target.section)) return false;
  return new Promise<boolean>((resolve) => {
    let finished = false;
    const finish = (ok: boolean) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timer);
      resolve(ok === true && window.location.href === url);
    };
    const timer = window.setTimeout(() => finish(false), 5000);
    const unhandled = window.dispatchEvent(
      new CustomEvent('business-company-settings-review', {
        cancelable: true,
        detail: {
          url,
          organizationId,
          target: structuredClone(target),
          complete: finish,
        },
      }),
    );
    if (unhandled) finish(false);
  });
}
const authoritySchema = z.object({
  module: z.literal('settings'),
  props: z.object({
    organizationId: z.uuid(),
    sections: z.array(z.json()),
    companySettingsAccess: companySettingsAccessSchema,
    companySettingsSources: z
      .array(
        z.object({ target: companySettingsTargetSchema, submit: z.boolean() }),
      )
      .max(320)
      .optional(),
    companySettingsSourceIndex: z
      .array(companySettingsSourceIndexSchema)
      .max(320)
      .optional(),
  }),
  shell: z.object({
    navigation: z.array(z.json()),
    accountEmail: z.string(),
    currentHref: z.literal('/dashboard/settings'),
  }),
});
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)]),
    );
  return value;
}
/** Keep neighboring forms mounted only under the same company, readable sections
 * and independent per-source write grants. The selected source may be revoked or
 * removed; its native retained read remains bound to its current section grant. */
export function sameCompanySettingsAuthority(
  current: unknown,
  next: unknown,
  target: CompanySettingsTarget,
): boolean {
  if (!companySettingsTargetSchema.safeParse(target).success) return false;
  const before = authoritySchema.safeParse(current),
    after = authoritySchema.safeParse(next);
  if (!before.success || !after.success) return false;
  const descriptor = (entry: typeof before.data) => {
    const full = entry.props.companySettingsSources;
    const metadata = entry.props.companySettingsSourceIndex;
    if (metadata ? full && full.length > 0 : !full) return null;
    const sources = metadata ?? full!;
    if (
      new Set(sources.map((source) => source.target.key)).size !==
        sources.length ||
      sources.some(
        (source) =>
          !entry.props.companySettingsAccess.readSections.includes(
            source.target.section,
          ) ||
          (!['branding', 'draft_branding'].includes(source.target.section) &&
            source.target.recordId !== entry.props.organizationId),
      )
    )
      return null;
    return {
      organizationId: entry.props.organizationId,
      sections: entry.props.sections,
      shell: entry.shell,
      complete: entry.props.companySettingsAccess.complete,
      readSections: [...entry.props.companySettingsAccess.readSections].sort(),
      otherGrants: sources
        .filter((source) => source.target.key !== target.key)
        .map((source) => ({
          key: source.target.key,
          section: source.target.section,
          recordId: source.target.recordId,
          submit: source.submit,
        }))
        .sort((a, b) => a.key.localeCompare(b.key)),
    };
  };
  const a = descriptor(before.data),
    b = descriptor(after.data);
  if (a === null || b === null) return false;
  // New sources cannot rebind mounted neighboring editors. Every old source
  // must keep its exact independent grant; removal or revocation still locks.
  const previousKeys = new Set(a.otherGrants.map((grant) => grant.key));
  b.otherGrants = b.otherGrants.filter((grant) => previousKeys.has(grant.key));
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}
