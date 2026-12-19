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
};
export function template(module: string) {
  return Object.hasOwn(draftTemplates, module)
    ? draftTemplates[module]!
    : ['Title', 'Details'];
}
const name = z.string().trim().min(1).max(120);
const details = z.string().trim().max(2000);
export const editors = {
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
        site_address: z.string().trim().max(500),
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
    schema: z.object({ title: name }).strict(),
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
