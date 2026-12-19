import { z } from 'zod';
export const draftTemplates: Record<string, string[]> = {
  Dashboard: ['Title', 'Next step', 'Due date'],
  Leads: ['Customer', 'Phone', 'Location', 'Requirement'],
  'Meta Lead Ads': ['Form', 'Audience', 'Follow up'],
  Quotations: ['Customer', 'Scope', 'Quantity', 'Unit price', 'Terms'],
  'BOQ & Estimating': ['Project', 'Item', 'Quantity', 'Unit', 'Rate'],
  Projects: ['Project', 'Work completed', 'Materials', 'Next step'],
  'Project Management': ['Task', 'Assigned to', 'Due date', 'Details'],
  'My Sites': ['Site', 'Progress', 'Blockers'],
  Finance: ['Description', 'Amount', 'Date', 'Reference'],
  Marketplace: ['Product', 'Vendor', 'Quantity', 'Target price'],
  Purchases: ['Product', 'Vendor', 'Quantity', 'Unit price'],
  'Website Studio': ['Page', 'Headline', 'Content'],
  Reports: ['Report', 'Period', 'Findings'],
  WhatsApp: ['Recipient', 'Message'],
  Employees: ['Name', 'Department', 'Role'],
  Team: ['Name', 'Role', 'Responsibilities'],
  Settings: ['Setting', 'Proposed change'],
  'Create Quote': ['Customer', 'Scope', 'Price', 'Terms'],
  'My Quotes': ['Quote', 'Customer', 'Revision', 'Next step'],
  Packages: ['Package', 'Description', 'Unit price'],
  'Construction Pricing': ['Work', 'Unit', 'Rate', 'Notes'],
  'Task Board': ['Project', 'Task', 'Assignee', 'Due date'],
  'Task Register': ['Project', 'Task', 'Status', 'Progress'],
  Milestones: ['Project', 'Milestone', 'Target date', 'Notes'],
  'ERP: Site Execution': ['Site', 'Work', 'Progress', 'Issue'],
  'Construction BOQ': ['Project', 'Item', 'Unit', 'Quantity', 'Rate'],
  'Interior BOQ': ['Project', 'Room', 'Material', 'Size', 'Quantity'],
  'BOQ Rates': ['Item', 'Unit', 'Rate', 'Source'],
  'ERP: Procurement': ['Project', 'Vendor', 'Item', 'Quantity'],
  'ERP: Inventory & Stock': ['Store', 'Item', 'Lot', 'Quantity'],
  'ERP: Quality Inspections': ['Site', 'Check', 'Result', 'Issue'],
  'ERP: Handover': ['Project', 'Checklist', 'Pending work', 'Notes'],
  Automations: ['Trigger', 'Recipient', 'Message', 'Timing'],
};
export function template(module: string) {
  return Object.hasOwn(draftTemplates, module)
    ? draftTemplates[module]!
    : ['Title', 'Details'];
}
const name = z.string().trim().min(1).max(120);
const details = z.string().trim().max(2000);
export const editors = {
  quotation_revisions: {
    section: 'Quotations',
    permission: 'quotation.edit',
    moduleKey: 'quotation',
    schema: z
      .object({
        valid_until: z.iso.date(),
        customer_notes: z.string().max(10000),
        internal_notes: z.string().max(10000),
      })
      .strict(),
  },
  invoices: {
    section: 'Finance',
    permission: 'invoice.manage',
    moduleKey: 'billing',
    schema: z.record(z.string(), z.string().max(10000)),
  },
  customers: {
    section: 'Finance',
    permission: 'customer.manage',
    moduleKey: 'customers',
    schema: z
      .object({
        display_name: name,
        legal_name: z.string().max(200),
        phone: z.string().max(32),
        email: z.union([z.literal(''), z.email()]),
        notes: details,
      })
      .strict(),
  },
  customer_contacts: {
    section: 'Finance',
    permission: 'customer.manage',
    moduleKey: 'customers',
    schema: z
      .object({
        name,
        role: z.string().max(120),
        phone: z.string().max(32),
        email: z.union([z.literal(''), z.email()]),
      })
      .strict(),
  },
  project_areas: {
    section: 'Projects',
    permission: 'project.manage',
    moduleKey: 'projects',
    schema: z.object({ name, notes: details }).strict(),
  },
  project_milestones: {
    section: 'Projects',
    permission: 'milestone.manage',
    moduleKey: 'projects',
    schema: z.object({ name, description: details, notes: details }).strict(),
  },
  organization_quotation_settings: {
    section: 'Settings',
    permission: 'settings.manage',
    moduleKey: 'quotation',
    schema: z
      .object({
        prefix: z.string().trim().min(1).max(20),
        validity_days: z.string().regex(/^[1-9]\d{0,2}$/),
        default_customer_notes: z.string().max(10000),
      })
      .strict(),
  },

  websites: {
    section: 'Website Studio',
    permission: 'website.seo.manage',
    moduleKey: 'website',
    schema: z
      .object({
        name: z.string().trim().min(1).max(160),
        description: z.string().max(320),
        phone: z.string().max(50),
        email: z.string().max(254),
        address: z.string().max(500),
      })
      .strict(),
  },
  leads: {
    section: 'Leads',
    permission: 'lead.manage',
    moduleKey: 'crm',
    schema: z
      .object({
        name,
        phone: z.string().trim().max(32),
        location: z.string().trim().max(200),
        notes: details,
      })
      .strict(),
  },
  projects: {
    section: 'Projects',
    permission: 'project.manage',
    moduleKey: 'projects',
    schema: z
      .object({
        name,
        site_address: z.string().trim().max(200),
        city: z.string().trim().max(200).optional(),
        region: z.string().trim().max(200).optional(),
        notes: details,
      })
      .strict(),
  },
  project_tasks: {
    section: 'Projects',
    permission: 'task.manage',
    moduleKey: 'projects',
    schema: z
      .object({ title: name, description: details, notes: details })
      .strict(),
  },
  construction_boq_documents: {
    section: 'Construction BOQ',
    permission: 'estimate.edit',
    moduleKey: 'projects',
    schema: z.object({ title: name }).strict(),
  },
  interior_cutlist_projects: {
    section: 'Interior BOQ',
    permission: 'estimate.edit',
    moduleKey: 'projects',
    schema: z.record(z.string(), z.string().max(2000)),
  },
};
export type Entity = keyof typeof editors;
export function sameFields(a: unknown, b: Record<string, string>) {
  return (
    !!a &&
    typeof a === 'object' &&
    Object.entries(b).every(
      ([k, v]) => ((a as Record<string, unknown>)[k] ?? '') === v,
    )
  );
}

export function websiteDraft(value: unknown) {
  const result = z
    .object({
      version: z.number().int(),
      status: z.string(),
      document: z.object({ settings: editors.websites.schema.passthrough() }),
    })
    .safeParse(value);
  if (!result.success || ['archived', 'suspended'].includes(result.data.status))
    return null;
  return {
    version: result.data.version,
    settings: result.data.document.settings,
  };
}
