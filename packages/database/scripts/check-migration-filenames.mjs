// Existing exceptions are kept by exact filename, not by timestamp. Never
// rename an applied migration or add a new collision to this historical list.
const legacyNames = new Set([
  '20261010000600_gst_billing_register.sql',
  '20261010000600_workspace_host_routing.sql',
  '20261013000900_quotation_packages.sql',
  '20261013000900_quote_package_specifications.sql',
  '20261013_propulse_lead_connections.sql',
  '20261014000100_company_only_construction_packages.sql',
  '20261014000100_crm_won_only_conversion.sql',
  '20261014000200_project_site_owner_access.sql',
  '20261014000200_propulse_purchaser_single_tenant.sql',
  '20261014000300_construction_project_workflows.sql',
  '20261014000300_prevent_duplicate_customer_identity.sql',
  '20261015000100_lead_quotation_links.sql',
  '20261015000100_site_curing_photo_access.sql',
  '20261015000200_lead_quotation_anon_revoke.sql',
  '20261015000200_site_tomorrow_labour.sql',
  '20261015000300_construction_stage_record_links.sql',
  '20261015000300_crm_won_quote_reuse.sql',
  '20261015000400_construction_engineer_stage_options.sql',
  '20261015000400_quotation_prospects.sql',
  '20261015000500_agreement_advance_gate.sql',
  '20261015000500_quote_industry_timeline_owner_edits.sql',
  '20261015000600_design_client_changes_interior.sql',
  '20261015000600_quote_first_workflow_enforcement.sql',
  '20261015001000_client_dashboard_read.sql',
  '20261015001000_crm_builtin_intake_fields.sql',
  '20261016000100_client_access_after_agreement.sql',
  '20261016000100_quotation_draft_branding_refresh.sql',
  '20261017001200_company_invoice_template_choice.sql',
  '20261017001200_project_remove_keep_quotations.sql',
  '20261017001400_finance_readonly_authorization.sql',
  '20261017001400_keep_removed_projects_out_of_crm.sql',
]);

export function migrationFilenameIssues(filenames) {
  const issues = [];
  const groups = new Map();
  for (const name of filenames) {
    if (!name.endsWith('.sql')) continue;
    if (!/^\d{14}_[a-zA-Z0-9_-]+\.sql$/.test(name) && !legacyNames.has(name))
      issues.push(`Invalid migration filename: ${name}`);
    const version = name.split('_')[0];
    const group = groups.get(version) ?? [];
    group.push(name);
    groups.set(version, group);
  }
  for (const [version, group] of groups) {
    if (group.length > 1 && !group.every((name) => legacyNames.has(name)))
      issues.push(
        `Duplicate migration version ${version}: ${group.join(', ')}`,
      );
  }
  return issues.sort();
}

export function assertMigrationFilenames(filenames) {
  const issues = migrationFilenameIssues(filenames);
  if (issues.length) throw new Error(issues.join('\n'));
}
