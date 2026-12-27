import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { expectSource as expect } from '../source-test-expect';
import { companyCategoryOptions } from './company-categories';

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8');
const page = read('./page.tsx') + read('./settings-detail.tsx');
const workflowEditor = read('./construction-payment-defaults.tsx');
const designMigration = read(
  '../../../../../../packages/database/supabase/migrations/20261118134000_workflow_design_item_kind.sql',
);
const finishingMigration = read(
  '../../../../../../packages/database/supabase/migrations/20261119134500_seed_finishing_workflows.sql',
);
const action = read('./actions.ts');
const sql = read(
  '../../../../../../packages/database/supabase/migrations/20261017000600_unified_company_settings.sql',
);
const dashboard = read('../page.tsx');
const companyLegacy = read('../company/settings/page.tsx');
const quotesLegacy = read('../quotations/settings/page.tsx');
const billing = read('../billing/page.tsx');
const finance = read('../finance/page.tsx');
describe('unified company settings', () => {
  it('contains the approved sections with responsive company and logo previews', () => {
    expect(page).toContain("label:'Company Details'");
    expect(page).toContain("label:'Branding'");
    expect(page).toContain("label:'Invoice & GST'");
    expect(page).toContain("label:'Documents'");
    expect(page).toContain("label:'Workflow'");
    expect(page).toContain("label:'Team & Access'");
    expect(page).toContain("label:'Preferences'");
    expect(page).toContain('us-company-preview');
    expect(page).toContain('<SettingsHome sections={sections}/>');
    expect(page).not.toContain('<nav className="us-tabs"');
    expect(page).toContain('<OwnerShell');
    expect(companyCategoryOptions).toHaveLength(8);
  });
  it('keeps workflow settings compact and exposes design as an item type', () => {
    expect(page).toContain("tab === 'payments' ? null");
    expect(workflowEditor).toContain("'design'");
    expect(workflowEditor).not.toContain('All changes saved');
    expect(workflowEditor).not.toContain('Workflow Settings</h1>');
    expect(workflowEditor).not.toContain('className="wf-tabs"');
    expect(workflowEditor).not.toContain('Save Changes');
    expect(workflowEditor).toContain('wf-toolbar');
    expect(workflowEditor).toContain('void autosave.flush(industryKey)');
    expect(workflowEditor).toContain('wf-autosave-status');
    expect(designMigration).toContain(
      "item->>'kind' not in ('work','design','material','check','test','qc','payment')",
    );
    expect(designMigration).toContain(
      "private.has_permission(p_org,'organization.manage')",
    );
    expect(workflowEditor).toContain('useState<string | null>(null)');
    expect(finishingMigration).toContain('external-plastering-elevation');
    expect(finishingMigration).toContain('tiles-test-waterproofing');
    expect(finishingMigration).toContain('painting-qc-final');
    expect(finishingMigration).toContain("where existing_items.value->>'id'");
  });

  it('prefills available source data, never invents GST or banking data', () => {
    expect(page).toContain('repository.propulseCompanyProfile');
    expect(page).toContain('const synced=source.success?source.data:null');
    expect(page).toContain('identity.bankAccount');
    expect(page).toContain('invoiceProfile?.gstin');
    expect(page).toContain('client.rpc');
    expect(page).toContain(
      "canEdit?client.rpc('organization_identity_settings_read'",
    );
  });
  it('saves only authorized tenant settings and protects bank details', () => {
    expect(action).toContain(
      "requirePermission(context.organizationId,'organization.manage')",
    );
    expect(action).toContain('organization_identity_settings_save');
    expect(action).toContain('inputSchema.safeParse');
    expect(sql).toContain(
      "private.has_permission(p_org,'organization.manage')",
    );
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain(
      'REVOKE ALL ON private.organization_identity_settings',
    );
    expect(sql).not.toContain('DROP TABLE');
    expect(sql).not.toContain('TRUNCATE');
  });
  it('redirects duplicate settings pages and dashboard has one settings navigation', () => {
    expect(companyLegacy).toContain(
      "redirect('/dashboard/settings?tab=company')",
    );
    expect(quotesLegacy).toContain(
      "redirect('/dashboard/settings?tab=branding')",
    );
    expect(dashboard).not.toContain("href: '/dashboard/quotations/settings'");
    expect(dashboard).not.toContain("href: '/dashboard/company/settings'");
    expect(billing).toContain('Billing & Plans');
    expect(page).toContain('InvoiceTemplateSelector');
    expect(finance).not.toContain('Quick Actions');
  });
});
