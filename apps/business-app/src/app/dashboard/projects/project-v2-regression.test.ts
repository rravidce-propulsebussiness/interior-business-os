import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
const read = (name: string) =>
  readFileSync(new URL(name, import.meta.url), 'utf8');
const page = read('./page.tsx');
const detail = read('./[id]/page.tsx');
const sections = read('./[id]/[section]/page.tsx');
const ui = read('./project-workspace-view.tsx');
const loader = read('./project-v2-data.ts');
const forms = read('./project-v2-forms.tsx');
const timeline = read('./project-milestone-timeline.tsx');
const design = read('./project-design-stage-workflow.tsx');
const upload = read('./project-agreement-upload.tsx');

describe('Projects routes and canonical records', () => {
  it('retains the directory, deep links and a single selected workspace section', () => {
    expect(page).toContain('ProjectsDirectory');
    expect(detail).toContain('ProjectV2Page');
    expect(sections).toContain('ProjectV2Page');
    expect(ui).toContain('const Component = pages[view]');
    expect(ui).toContain('overview: Milestones');
    expect(ui).toContain('timeline: Milestones');
    expect(ui).toContain('milestones: Milestones');
    for (const section of [
      'documents',
      'payments',
      'procurement',
      'labour',
      'execution',
      'designs',
      'team',
    ])
      expect(ui).toContain("slug: '" + section + "'");
    expect(page).not.toContain('Ready for a fresh workspace');
    expect(ui).not.toContain('pcc-module-grid');
  });

  it('prepares the agreement from the saved Final quotation without sharing or accepting it', () => {
    const actions = read('./project-agreement-actions.ts');
    const migration = read(
      '../../../../../../packages/database/supabase/migrations/20261113170000_project_contract_uses_final_quote.sql',
    );
    expect(timeline).toContain(
      'quote && d.permissions.manage && d.permissions.finance && !d.agreement',
    );
    expect(timeline).toContain('<PrepareAgreement');
    expect(loader).toContain("'quotation_final_choices'");
    expect(actions).toContain('contract_create_for_project_quote');
    expect(migration).toContain('public.quotation_final_choices');
    expect(migration).toContain("r.status not in ('draft','issued')");
    expect(migration).toContain('v_final_quote is distinct from q.id::text');
    expect(actions).not.toContain("p_action: 'record_signed_pdf'");
  });

  it('explains missing agreement state and keeps construction imports tied to the current contract', () => {
    expect(timeline).toContain('Confirm the project to activate milestones');
    expect(ui).toMatch(
      /Prepare an agreement from the issued final quotation before\s+uploading or recording a signed copy/,
    );
    expect(design).toContain('agreement?.authorized');
    expect(loader).toContain('syncQuotedConstructionTimeline');
    expect(loader).toContain('quotePaymentTriggers');
  });

  it('uses existing permission-checked site actions and only recorded Finance receipts for received totals', () => {
    for (const name of [
      'saveProjectSite',
      'uploadProjectSiteMedia',
      'assignConstructionRole',
    ])
      expect(forms).toContain(name);
    expect(loader).toContain('project_site_read');
    expect(loader).toContain('construction_project_read');
    expect(loader).toContain('workCompletionByProject');
    expect(ui).toContain(".filter((x) => x.status === 'recorded')");
    expect(loader).toMatch(/expenditure:\s*null/);
    expect(ui).toContain('Finance payments');
  });
});

describe('Frozen quotation and private agreement evidence', () => {
  it('pins a prepared project to its exact quotation revision while Final alternatives remain in history', () => {
    expect(ui).toContain('title="Final Quotation"');
    expect(ui).toContain("q.status === 'draft' ? 'Saved' : q.status");
    expect(ui).toContain('Quotation history / change Final');
    expect(ui).toContain('id="project-agreement"');
    expect(loader).toContain("quotation: has('quotation.view', 'quotation')");
    expect(loader).toContain(
      'const contractQuoteSource = contractedScopeSource || pendingContractSource',
    );
    expect(loader).toContain(".eq('id', contractedRevision)");
    expect(loader).toMatch(
      /const quotations: ProjectQuotation\[\] = contractedQuote\s*\? \[contractedQuote\]/,
    );
    expect(loader).toMatch(/contractQuoteSource\s*\? \[\]\s*:\s*currentQuote/);
    expect(loader).toContain('revisionId: contractedRevision');
    expect(loader).toContain('lead_quotation_list');
    expect(loader).toContain('quotations: []');
  });

  it('keeps signing evidence in one guarded upload form backed by the private project action', () => {
    const action = read('./[id]/site/agreement-actions.ts');
    expect(ui.match(/<ProjectAgreementUpload\s/g)).toHaveLength(1);
    expect(upload).toContain('<SignedAgreementUploadForm');
    expect(upload).toContain('Upload or record signed agreement');
    expect(upload).toContain('!data.permissions.contractManage');
    expect(upload).toContain('!data.site?.canManage');
    expect(upload).toContain(
      "agreement.clearanceType === 'signed_copy_recorded'",
    );
    expect(forms).toContain('saveSignedAgreement(projectId, contractId, form)');
    expect(forms).not.toContain('export function AgreementPdfUpload');
    expect(forms).not.toContain('export function SignedAgreementForm');
    expect(action).toContain("p_action: 'record_signed_pdf'");
    expect(action).toContain("p_category: 'agreement'");
    expect(action).toContain('uploaded: true');
    expect(action).toContain(
      'Select the existing PDF to finish without uploading it again.',
    );
    expect(action).not.toContain("p_action: 'record_payment'");
  });

  it('preserves an unsigned-scope mismatch warning and does not ask to sign twice', () => {
    expect(ui).toContain(
      'd.quotations[0].revisionId !== d.agreement.revisionId',
    );
    expect(ui).toContain(
      'The unsigned agreement references a different quotation.',
    );
    expect(ui).toMatch(
      /Signed agreement recorded\. No second upload or confirmation\s+is needed/,
    );
    expect(ui).toContain("!canSeeCommercial && group('Agreement', agreement)");
    expect(ui).toContain("'/site/media/'");
  });
});

describe('Single agreement, design and site execution workflow', () => {
  it('requires technical and homeowner approval of each plan before the next submission', () => {
    const drawing = read('./project-design-actions.ts');
    expect(design).toContain(
      "row?.status === 'approved' && Boolean(row.clientApprovedAt)",
    );
    expect(design).toContain('planKinds.slice(0, index).every(ready)');
    expect(design).toMatch(
      /liveDesignPhase\s*&&\s*canUpload\s*&&\s*previousReady\s*&&\s*isCurrent/,
    );
    expect(design).toContain('<ProjectDrawingForm');
    expect(design).toContain('<DesignDecisionForm');
    expect(design).toContain('allApproved && liveDesignPhase && canManage');
    expect(design).toContain('operation="client_approve"');
    expect(drawing).toMatch(/p_action:\s*'design_submit'/);
    expect(drawing).toMatch(/p_category:\s*'design'/);
  });

  it('keeps project edit and client sharing inline and scopes sharing to the current project', () => {
    const entry = read('./project-v2-view.tsx');
    expect(ui).toMatch(/Edit project\s*<\/summary>/);
    expect(ui).toMatch(/Share with client\s*<\/summary>/);
    expect(ui).toContain('clientAccess={clientAccess}');
    expect(ui).toContain(
      'p.customerId && clientAccessAvailable && clientAccess',
    );
    expect(entry).toContain('loadProjectClientAccess({');
    expect(entry).toContain('projectId: data.project.id');
    expect(entry).toContain('customerId: data.project.customerId');
    expect(entry).toContain('clientAccessAvailable={clientAccess !== null}');
    expect(entry).toContain('<ProjectClientAccessView data={clientAccess}');
  });

  it('mounts one agreement and one design workflow in their actual timeline sub-stages', () => {
    expect(timeline.match(/<ProjectDesignPaymentAndAgreement\s/g)).toHaveLength(
      1,
    );
    expect(timeline.match(/<ProjectDesignPlansWorkflow\s/g)).toHaveLength(1);
    expect(timeline).toMatch(
      /code === 'PRECONSTRUCTION' && \(\s*<ProjectDesignPaymentAndAgreement/,
    );
    expect(timeline).toMatch(
      /code === 'DESIGN' && <ProjectDesignPlansWorkflow/,
    );
    expect(timeline).toContain('designSubstageDisplayStatus({');
    expect(ui).not.toContain('<ProjectPriority');
    expect(ui).not.toContain('<ProjectLifecycle');
  });

  it('keeps the design advance in the single Finance register and labels proformas correctly', () => {
    const finance = read('../finance/workspace-data.tsx');
    const oldDetail = read('../finance/[entity]/[id]/page.tsx');
    expect(design).toContain('data.advance?.invoiceNumber');
    expect(design).toContain('data.advance.received');
    expect(design).toContain(
      "'/dashboard/projects/' + data.project.id + '/payments'",
    );
    expect(finance).toContain(".eq('invoice_type', 'proforma')");
    expect(finance).toContain('advanceProformas.data');
    expect(finance).toContain('Proforma · Not a receipt');
    expect(oldDetail).toContain("if (entity === 'invoices')");
    expect(oldDetail).toMatch(
      /redirect\(\s*'\/dashboard\/finance\?tab=invoices'/,
    );
  });

  it('never treats planned dates, an uploaded agreement or a waiver as a payment or authority to execute', () => {
    expect(design).toContain('agreement?.authorized ?');
    expect(design).toContain(
      "data.site?.stage === 'client_approved' && hasOwnerAccess",
    );
    expect(design).toContain('<StartSiteExecution');
    expect(design).toContain('the payment stays pending in Finance.');
    expect(timeline).toContain("const executing = site?.stage === 'execution'");
    expect(timeline).toContain(
      "const canWork = executing && (role === 'owner' || role === 'engineer')",
    );
    expect(forms).toMatch(
      /if \(stage === 'client_approved'\)\s*return executionReady \?/,
    );
    expect(forms).toContain('operation="execution_start"');
    expect(ui).not.toContain("'/dashboard/finance/payments/new?contract_id='");
    expect(ui).not.toContain(
      "'/dashboard/finance/payment_schedules/new?contract_id='",
    );
  });

  it('activates the existing contract through its versioned command and redirects retired contract pages', () => {
    const oldDetail = read('../finance/[entity]/[id]/page.tsx');
    expect(ui).toContain("d.agreement.status === 'pending'");
    expect(ui).toContain('d.permissions.contractManage');
    expect(ui).toContain('<ProjectContractActivation');
    expect(forms).toContain("action: 'contract_status'");
    expect(forms).toContain('version,');
    expect(oldDetail).toMatch(/redirect\(\s*'\/dashboard\/projects\/'/);
    expect(oldDetail).toContain("'/documents#project-agreement'");
  });

  it('reuses the signed quotation schedule without adding a parallel payment schedule form', () => {
    const route = read('../finance/[entity]/new/page.tsx');
    expect(design).toContain('data.advance?.scheduleActive');
    expect(design).toContain('Payment schedule active');
    expect(ui).not.toContain('Prepare payment schedule');
    expect(route).toContain("entity === 'payment_schedules'");
    expect(route).toMatch(/redirect\(\s*'\/dashboard\/projects\/'/);
    expect(route).toContain("'/payments'");
  });

  it('keeps project payments read-only and directs receipts to the Finance tab', () => {
    expect(ui).toContain('label="Finance ledger"');
    expect(ui).toContain("'/dashboard/finance?tab=payments&contract_id='");
    expect(ui).toContain(
      'Read-only mirror of recorded and voided receipts in Finance',
    );
    expect(ui).not.toContain("'/dashboard/finance/payments/new?contract_id='");
  });

  it('filters quotation-only stages from the visible milestone timeline', () => {
    const selector = read('./project-visible-stages.ts');
    expect(timeline).toContain(
      'const stages = projectTimelineStages(d.stages)',
    );
    expect(timeline).toContain('timelineCards.map');
    expect(selector).toContain(
      "!stage.template_code.startsWith('QUOTED_SCOPE')",
    );
    expect(ui).toContain('Quotation & Agreement');
  });
});
