import { describe, it } from 'vitest';
import { expectSource as expect } from '../source-test-expect';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = (name: string) =>
  readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8');

const savedStudioSource = () =>
  file('./[id]/studio/page.tsx') +
  file('./[id]/studio/studio-data.ts') +
  file('./[id]/studio/studio-view.tsx');
const directorySource = () =>
  file('./page.tsx') +
  file('./workspace-data.ts') +
  file('./quotation-directory-projector.ts') +
  file('./directory.tsx');

describe('lead quotation preview and secure WhatsApp PDF sharing', () => {
  const preview = file('../crm/leads/lead-quote-preview.tsx');
  const workspace = file('../crm/leads/workspace.tsx');
  const leadsPage = file('../crm/leads/workspace-data.ts');
  const styles = file('../crm/leads/leads-premium.css');
  const share = file('./sharing-actions.ts');

  it('fetches authenticated HTML instead of embedding the blocked preview route as iframe URL', () => {
    expect(preview).toContain("fetch(base + '/preview'");
    expect(preview).toContain("credentials: 'same-origin'");
    expect(preview).toContain("cache: 'no-store'");
    expect(preview).toContain('iframe srcDoc={html} sandbox=""');
    expect(preview).not.toContain("iframe src={base+'/preview'}");
    expect(preview).toContain('Preview unavailable');
    expect(preview).toContain('Try again');
    expect(preview).toContain("base + '/preview'");
    expect(preview).toContain("base + '/pdf?view=1'");
  });

  it('finalizes approved drafts but attaches PDF file bytes, never creates a customer link', () => {
    const file = readFileSync(
      fileURLToPath(new URL('./quotation-pdf-file.ts', import.meta.url)),
      'utf8',
    );
    expect(preview).toContain('authorizeWhatsAppPdfAttachment(revisionId)');
    expect(preview).toContain("status === 'draft' && !window.confirm(");
    expect(preview).toContain('fetchQuotationPdfFile(revisionId, number)');
    expect(preview).toContain('supportsPdfFileSharing(preparedPdf)');
    expect(preview).toContain('sharePdfFile(preparedPdf, number)');
    expect(preview).toContain('downloadQuotationPdfFile(preparedPdf)');
    expect(preview).not.toContain("'/q/' + result.token");
    expect(preview).not.toContain('window.location.assign');
    expect(share).not.toContain('export async function createWhatsAppPdfShare');
    expect(share).toContain(
      "commercialServices('quotation.share', 'quotation')",
    );
    expect(share).toContain('hasSavedStagePaymentPlan(revision.terms)');
    expect(share).toContain("s.allowed('quotation.issue', 'quotation')");
    expect(share).not.toContain("p_action: 'create'");
    expect(file).toContain(
      'new File([blob], quotationPdfFilename(quoteNumber,kind)',
    );
    expect(file).toContain("await blob.slice(0, 5).text() !== '%PDF-'");
    expect(file).toContain('navigator.share({');
    expect(file).toContain('files: [file]');
    expect(file).toContain("credentials: 'same-origin'");
  });

  it('shows the share action only to permitted users on desktop and mobile', () => {
    expect(leadsPage).toContain(
      "canShareQuote: s.allowed('quotation.share', 'quotation')",
    );
    expect(workspace).toContain('canShareQuote: boolean;');
    expect(workspace.match(/canShare=\{canShareQuote\}/g)?.length).toBe(2);
    expect(preview).toContain('canShare &&');
    expect(styles).toContain('.crm-quote-whatsapp');
    expect(styles).toContain('grid-template-columns:repeat(2,minmax(0,1fr))');
    expect(styles).toContain('grid-column:1/-1');
    expect(styles).toContain('.crm-quote-dialog[open]');
  });
});

describe('consistent premium quotation document across previews and PDF routes', () => {
  const leadsPreview = file('../crm/leads/lead-quote-preview.tsx');
  const quoteList = directorySource();
  const quoteStudio = file('./studio-editor.tsx');
  const privatePreview = file('./[id]/preview/route.ts');
  const privatePdf = file('./[id]/pdf/route.ts');
  const publicPdf = file('../../q/[token]/pdf/route.ts');
  const nodeRenderer = fileURLToPath(
    new URL(
      '../../../../../../packages/shared/src/pdf.node.ts',
      import.meta.url,
    ),
  );

  it('renders the same saved premium HTML in Leads, Quotations and Studio', () => {
    expect(leadsPreview).toContain("fetch(base + '/preview'");
    expect(quoteList).toContain(
      "preview: '/dashboard/quotations/' + row.id + '/preview'",
    );
    expect(quoteStudio).toContain('srcDoc={previewHtml}');
    expect(privatePreview).toContain('quotationDocument(id)');
    expect(privatePdf).toContain('quotationDocument(');
    expect(privatePdf).toContain('renderQuotationPdf(html, document,');
    expect(publicPdf).toContain('renderQuotationDocument(q.document)');
    expect(publicPdf).toContain('renderQuotationPdf(');
  });

  it('uses browser HTML printing when provisioned and keeps the real PDF file for sharing', () => {
    const renderer = readFileSync(nodeRenderer, 'utf8');
    const pdfEntry = readFileSync(
      fileURLToPath(
        new URL(
          '../../../../../../packages/shared/src/pdf.ts',
          import.meta.url,
        ),
      ),
      'utf8',
    );
    const pdfClient = file('./quotation-pdf-file.ts');
    expect(renderer).toContain('CHROMIUM_EXECUTABLE_PATH');
    expect(renderer).toContain('chromium.launch');
    expect(pdfEntry).toContain(
      'env.CF_BROWSER_ACCOUNT_ID && env.CF_BROWSER_API_TOKEN',
    );
    expect(pdfClient).toContain('fetchQuotationPdfFile(');
    expect(pdfClient).toContain('files: [file]');
  });
});

describe('minimal quotation studio navigation', () => {
  const studio = file('./studio-editor.tsx');
  const sft = file('./premium-sft-builder.tsx');
  const payments = file('./payment-schedule-editor.tsx');
  const interior = file('./interior-room-builder.tsx');
  const page = savedStudioSource();

  it('keeps only the three editing tabs and links directly to the saved premium preview', () => {
    expect(studio).not.toContain('qs-studio-compact-bar');
    expect(studio).not.toContain('qs-studio-hero');
    expect(studio).toContain('srcDoc={previewHtml}');
    expect(studio).toContain("url + '/preview?version=' + revisionVersion");
    expect(studio).not.toContain('View saved quotation');
    expect(studio).not.toContain("step === 'preview'");
    expect(studio).not.toContain("setStep('preview')");
    expect(studio).not.toContain('Preview &amp; Share');
    expect(sft).toContain('▣ Save quotation →');
    expect(studio).not.toContain('Save Draft');
    expect(studio).not.toContain('Issue & Share');
    expect(studio).not.toContain('qs-stepper" aria-label="Quotation steps"');
    expect(studio).not.toContain('qs-sector-tabs');
    expect(studio).not.toContain('qs-method-tabs');
  });

  it('keeps the saved state visible until the quotation is edited again', () => {
    expect(sft).toContain('useState(Boolean(initialSchedule))');
    expect(sft).toContain('const unsaved = dirty || changedPackage;');
    expect(sft).toContain('disabled={pending||(saved&&!unsaved)}');
    expect(sft).toContain("saved&&!unsaved?'✓ Saved':'▣ Save quotation →'");
    expect(sft).toContain(
      "className={'qs-work-summary-save'+(saved&&!unsaved?' is-saved':'')}",
    );
    expect(sft).toContain(
      "const touch=()=>{setSaved(false);setDirty(true);setMessage('');}",
    );
  });

  it('Save delegates to real persisted child actions, not a refresh fake', () => {
    expect(studio).not.toContain('saveButton.click()');
    expect(studio).not.toContain('router.refresh();');
    expect(sft).toContain('data-studio-save="quote"');
    expect(payments).toContain('<ConstructionProgramEditor');
    expect(file('./construction-program-editor.tsx')).toContain(
      'data-studio-save="payments"',
    );
    expect(interior).toContain(
      "data-studio-save={!selectedPackage ? 'quote' : undefined}",
    );
    expect(payments).toContain('<ConstructionProgramEditor');
    expect(file('./construction-program-editor.tsx')).toContain(
      'data-studio-save="payments"',
    );
    expect(file('./quotation-terms-editor.tsx')).toContain(
      'data-studio-save="files"',
    );
  });

  it('preserves independent revision workflow and redirects legacy studio preview links', () => {
    expect(studio).toContain('reviseEditor');
    expect(page).toContain('CreateRevisionControl');
    expect(page).toContain("query.step === 'preview'");
    expect(page).toContain(
      "redirect('/dashboard/quotations/' + encodeURIComponent(id) + '/preview')",
    );
    expect(page).not.toContain('Confirm & Enable Customer Sharing');
    expect(page).not.toContain('<SharingSection');
  });
});

describe('single package choice in the saved quotation editor', () => {
  const construction = file('./construction-selector.tsx');
  const sft = file('./premium-sft-builder.tsx');
  const interior = file('./interior-room-builder.tsx');

  it('shows one construction package selector and Custom Quote, not a second pricing-method selector', () => {
    expect(construction).toContain('Select construction quotation package');
    expect(construction).toContain(
      '<option value="custom">Custom Quote</option>',
    );
    expect(construction).not.toContain('Select quotation calculation method');
    expect(construction).not.toContain('2. Customized quotation');
    expect(construction).toContain(
      'chosen?.id ?? initialSchedule?.package?.id',
    );
    expect(construction).toContain('initialConstructionPackageSelection(');
    expect(sft).not.toContain('Manage packages ↗');
  });

  it('shows the interior custom item editor only for Custom Quote and no package manager link', () => {
    expect(interior).toContain('<option value="custom">Custom Quote</option>');
    expect(interior).toContain("packageId === 'custom'");
    expect(interior).not.toContain('Package Manager ↗');
    expect(interior).toContain('data-studio-save={!selectedPackage');
  });
});

describe('lead-driven quotation creation', () => {
  const form = file('./studio-start.tsx');
  const page = file('./new/page.tsx');
  const action = file('./studio-actions.ts');
  const css = file('./clean-create.css');

  it('shows one lead selector instead of construction, interior and custom cards', () => {
    expect(form).not.toContain('qs-create-types');
    expect(form).not.toContain('Custom / Others');
    expect(form).not.toContain('chooseStyle');
    expect(css).not.toContain('.qs-create-type');
    expect(form).toContain(
      'onChange={(event) => chooseLead(event.target.value)}',
    );
    expect(form).toContain('selectedLead?.industryKey &&');
    expect(form).toContain(
      '(existingCustomer || quoteWithoutLead) ? industryKey',
    );
    expect(form).toContain('Auto-detected from lead');
    expect(form).toContain(
      'disabled={pending || (!existingCustomer && !quoteWithoutLead && !leadId) || !industry}',
    );
    expect(form).toContain(
      "industry === 'construction' && !initialCustomizedQuote ? 'sft' : 'custom'",
    );
  });

  it('offers quote preparation without creating a CRM lead when none are available', () => {
    expect(form).toContain('No CRM leads yet? Prepare a quote now.');
    expect(form).toContain('canPrepareWithoutLead');
    expect(page).toContain(
      "canPrepareWithoutLead={s.allowed('customer.create', 'crm') || s.allowed('customer.create', 'quotation')}",
    );
    expect(form).toContain('Quotation service');
    expect(form).toContain(
      'quoteWithoutLead ? { industryKey: industry } : { leadId }',
    );
    expect(form).toContain('Prepare quotation →');
    expect(css).toContain('.qs-no-leads-callout');
    expect(action).toContain('select a service for a quote without a lead.');
    expect(action).toContain(
      'Choose an active service before preparing a quote without a lead.',
    );
    expect(action).toContain(
      "createProspect('quotation_prospect_project_create'",
    );
  });

  it('requires a quotation before project conversion and no longer opens blank projects', () => {
    const inlineProject = file('../crm/leads/lead-project-action.tsx');
    const linkAction = file('../crm/leads/lead-project-actions.ts');
    const convert = file('../crm/leads/[id]/convert/page.tsx');
    expect(form).toContain('Client &amp; Quotation Details');
    expect(form).not.toContain('Enter project name');
    expect(form).not.toContain('data.projectName');
    expect(action).not.toContain('projectName: z.string()');
    expect(action).toContain('leadQuotationProjectIds');
    expect(action).toContain("'is_sales_prospect', true");
    expect(action).toContain('p_name: prospectName');
    expect(inlineProject).toContain('Create a quotation to start the project');
    expect(inlineProject).not.toContain('projectName');
    expect(inlineProject).toContain('quotationProjectId');
    expect(linkAction).toContain('customer_id: null, project_id: null');
    expect(convert).toContain("redirect('/dashboard/crm/leads/'");
  });

  it('derives category from the tenant lead and rejects unknown classifications', () => {
    expect(file('./new/choices.ts')).toContain(
      'resolveLeadCategory(entry, enabledIndustries)',
    );
    expect(action).toContain('leadId: z.uuid().optional()');
    expect(action).toContain('customerId: z.uuid().optional()');
    expect(action).toContain(
      'industryKey: z.string().trim().min(2).max(80).optional()',
    );
    expect(action).toContain('entry.id === lead?.industry_id');
    expect(action).toContain('resolveLeadCategory(lead, industries)');
    expect(action).toContain('Classify this lead in CRM');
  });

  it('accepts realistic plot and floor configuration in the quote form and server action', () => {
    const configuration = '200 sq yards · G+2 (Ground, First, Second)';
    expect(configuration.length).toBeGreaterThan(40);
    expect(form).toContain('maxLength={200} placeholder={industry ===');
    expect(action).toContain('plotSize: z.string().trim().max(200)');
  });

  it('uses the entered site location when an existing customer has no billing city', () => {
    expect(action).toContain(
      "typeof address.city === 'string' && address.city.trim().length > 0",
    );
    expect(action).toContain('? address.city : values.location');
  });
});

describe('single premium package library and working Custom Quote entry', () => {
  const page = file('./packages/page.tsx');
  const library = file('./packages/package-library.tsx');
  const stylesheet = file('./packages/package-library.css');
  const creation = file('./studio-start.tsx');
  const createPage = file('./new/page.tsx');
  const studio = savedStudioSource();

  it('renders a single company package catalogue, not both old manager pages', () => {
    expect(page).toContain('<PackageLibrary');
    expect(page).not.toContain('<ConstructionPackagesManager');
    expect(page).not.toContain('<QuotationPackagesManager');
    expect(page).toContain('construction={construction}');
    expect(page).toContain('other={configurable}');
    expect(library).toContain('Construction Packages');
    expect(library).toContain('Interior &amp; Other Packages');
    expect(library).toContain('Custom Package Management');
    expect(library).not.toContain('renderCustom()');
    const customManager = file('./packages/custom-package-manager.tsx');
    expect(customManager).toContain('Create Custom Quote');
    expect(customManager).toContain('/dashboard/quotations/new?mode=custom');
    expect(stylesheet).toContain('.qpl-cards');
    expect(stylesheet).toContain(
      'grid-template-columns:repeat(2,minmax(0,1fr))',
    );
    expect(stylesheet).toContain('@media(max-width:600px)');
  });

  it('preserves editing, duplication, removal and company snapshot PDF previews', () => {
    expect(library).toContain('<PremiumPackageEditor');
    expect(library).toContain('<IndustryPackageEditor');
    expect(library).toContain('duplicateConstructionPackage');
    expect(library).toContain('deleteConstructionPackage');
    expect(library).toContain('duplicateQuotationPackage');
    expect(library).toContain('deleteQuotationPackage');
    expect(library).toContain('preview?format=pdf');
    expect(library).toContain("detail.item.status === 'active'");
    expect(library).toContain('construction.map(');
    expect(library).toContain('(other ?? []).map(');
  });

  it('routes through classified CRM leads then preselects tenant-owned package or custom mode', () => {
    expect(library).toContain('new URLSearchParams');
    expect(library).toContain('package: entry.item.id');
    expect(createPage).toContain('initialPackageId={initialPackageId');
    expect(creation).toContain('initialPackageIndustry === industry');
    expect(creation).toContain("route.set('package', 'custom')");
    expect(studio).toContain('initialPackageId={query.package ??');
    expect(file('./construction-package-selection.ts')).toContain(
      "requestedPackageId === 'custom'",
    );
    expect(file('./interior-room-builder.tsx')).toContain(
      "initialPackageId === 'custom'",
    );
  });
});

describe('uniform quotation creation inputs', () => {
  const form = file('./studio-start.tsx');
  const css = file('./clean-create.css');

  it('uses a single inline field label for required marks and consistent full-width groups', () => {
    expect(form).toContain('className="qs-field-label"');
    expect(form).toContain('className="qs-field-required"');
    expect(form).toContain('qs-clean-field qs-field-full');
    expect(form).not.toContain('Client Name <span>*</span>');
    expect(form).not.toContain('Phone Number <span>*</span>');
    expect(form).not.toContain('Enter project name');
    expect(css).toContain(
      '.qs-field-full, .qs-clean-notes { grid-column:1/-1; }',
    );
    expect(css).toContain('grid-template-columns:minmax(0,1fr)');
    expect(css).not.toContain(
      '.qs-create-field-grid .qs-clean-field:nth-child(',
    );
  });

  it('has one scoped focus ring instead of inherited teal shadow and orange outline', () => {
    expect(css).toContain(
      '.qs-clean-create .qs-clean-field :is(input,select,textarea):focus',
    );
    expect(css).toContain('outline:none !important;');
    expect(css).toContain(
      'box-shadow:0 0 0 3px rgba(249,115,22,.19) !important;',
    );
    expect(css).toContain('background:#fff !important;');
    expect(css).not.toContain('outline:2px solid #ffc4a3');
    expect(css).not.toContain('.qs-clean-field :is(input,select):read-only');
  });
});

describe('automatic CRN reuse from selected lead', () => {
  const form = file('./studio-start.tsx');
  const page = file('./new/page.tsx');
  const action = file('./studio-actions.ts');
  const css = file('./clean-create.css');

  it('does not show or load a manual customer / CRN selector', () => {
    expect(form).not.toContain('Existing client / CRN');
    expect(form).not.toContain('New customer');
    expect(form).not.toContain('existingCustomers');
    expect(form).not.toContain('chooseCustomer');
    expect(form).not.toContain('matchingCustomers');
    expect(page).not.toContain('existingCustomers=');
    expect(css).not.toContain('.qs-create-existing');
  });

  it('resolves existing CRN securely on the server, never by a browser-selected id', () => {
    expect(form).toContain(
      'quoteWithoutLead ? { industryKey: industry } : { leadId }',
    );
    expect(action).toContain('customerId: z.uuid().optional()');
    expect(action).toContain("await s.client.rpc('lead_quotation_list'");
    expect(action).toContain('contactMatches(candidate, quoteClient)');
    expect(action).toContain('phone: lead.phone');
    expect(action).toContain('(!lead || contactMatches(candidate, {');
    expect(action).toContain(
      'let customerId = existingCustomer?.id || convertedProject?.customer_id || leadCustomerId || matches[0]?.id ||',
    );
    expect(action).toContain('if (!customerId) {');
  });

  it('puts quotations for a won lead on its converted project, not a new prospect', () => {
    expect(action).toContain(
      "'id,lead_number,phone,email,industry_id,service_type,requirements,converted_project_id'",
    );
    expect(action).toContain(".eq('id', lead.converted_project_id)");
    expect(action).toContain('!converted.is_sales_prospect &&');
    expect(action).toContain('!converted.removed_from_workspace &&');
    expect(action).toContain('converted.industry_id === activeIndustry.id');
    expect(action).toContain(
      'convertedProject && convertedProject.customer_id === customerId ? convertedProject.id',
    );
    // A new sales-prospect container is only created without a project.
    expect(action).toContain(
      'if (!projectId && leadQuotationProjectIds.length) {',
    );
    expect(action).toContain('if (!projectId) {');
  });
});

describe('customer-grouped quotation list without Draft presentation', () => {
  const list = directorySource();
  const css = file('./quotations-list.css');

  it('removes draft tabs, filters, badges and metrics while retaining editing permissions', () => {
    expect(list).not.toContain("label: 'Draft'");
    expect(list).not.toContain("label: 'Drafts'");
    expect(list).not.toContain('<option value="draft">');
    expect(list).not.toContain('statusName(row.status)');
    expect(list).not.toContain('qs-state-draft');
    expect(list).toContain("row.status === 'draft' && canEdit");
    expect(list).toContain('Not shared');
    expect(list).toContain('Shared');
  });

  it('labels saved editable quotations Saved even when sharing metadata is unavailable', () => {
    const mobileStatus = list.slice(
      list.indexOf('qs-quotes-mobile-top'),
      list.indexOf('qs-quotes-mobile-meta'),
    );
    const tableStatus = list.slice(
      list.indexOf('renderTableRow'),
      list.indexOf('const pageCount'),
    );
    expect(
      mobileStatus.indexOf(
        'row.status === \'draft\' ? <span className="qs-quotes-state">Saved',
      ),
    ).toBeLessThan(mobileStatus.indexOf('!sharingAvailable'));
    expect(
      tableStatus.indexOf(
        'row.status === \'draft\' ? <span className="qs-quotes-unshared">Saved',
      ),
    ).toBeLessThan(tableStatus.indexOf('!sharingAvailable'));
  });

  it('shows one mobile customer card containing all quote options for their customer ID', () => {
    expect(list).toContain(
      ".select('id,organization_id,quotation_number,customer_id,created_at,status')",
    );
    expect(list).toContain('const groups = new Map<string');
    expect(list).toContain('groups.get(quote.customerId)');
    expect(list).toContain('group.quotes.push(quote)');
    expect(list).toContain('mobileCustomers.map(');
    expect(list).toContain('renderMobileQuote(group.quotes[0]!)');
    expect(list).toContain('renderTableRow(group.quotes[0]!)');
    expect(list).toContain('group.quotes.slice(1).map(');
    expect(list).toContain('qs-quotes-customer-card');
    expect(list).toContain('qs-quotes-mobile-quote');
    expect(list).toContain('<QuotationReviseButton');
    expect(css).toContain('.qs-quotes-customer-header');
  });
});

describe('latest quote per customer with expandable prior history', () => {
  const page = directorySource();
  const css = file('./quotations-list.css');

  it('orders by newly created quotation date rather than revised snapshot date', () => {
    expect(page).toContain("from('quotations')");
    expect(page).toContain(
      ".select('id,organization_id,quotation_number,customer_id,created_at,status')",
    );
    expect(page).toContain('createdAt: root.created_at');
    expect(page).toContain('b.createdAt.localeCompare(a.createdAt)');
    expect(page).toContain('b.row.quotation_number');
  });

  it('only renders the newest quote initially on desktop and mobile', () => {
    expect(page).toContain('renderTableRow(group.quotes[0]!)');
    expect(page).toContain('renderMobileQuote(group.quotes[0]!)');
    expect(page).toContain(
      '<QuotationMobileFooter count={group.quotes.length}',
    );
    expect(page).toContain('View all quotations ({group.quotes.length})');
    expect(page).toContain('group.quotes.slice(1).map(');
    expect(css).toContain('.qs-quotes-history[open]');
    expect(page).toContain('<QuotationMobileMore>');
    expect(page).toContain("pdfHref={'/dashboard/quotations/'");
    expect(css).toContain('.qs-quotes-mobile-card-footer');
    expect(css).toContain('.qs-quotes-mobile-more-panel');
  });

  it('keeps other quote options available with independent editing and PDF download', () => {
    expect(page).toContain("row.status === 'draft' && canEdit");
    expect(page).toContain('QuotationReviseButton');
    expect(page).not.toContain("editor + '?step=preview'");
    expect(page).toContain(
      "preview: '/dashboard/quotations/' + row.id + '/preview'",
    );
    expect(page).toContain('QuotationRemovalButton');
  });
});

describe('premium mobile quotation actions and matching workspace navigation', () => {
  const page = directorySource();
  const mobile = file('./quotation-mobile-disclosures.tsx');
  const css = file('./quotations-list.css');
  const frame = file('./studio-frame.tsx');

  it('has exactly one visible set of compact controls and a separate PDF footer', () => {
    expect(page).toContain('<QuotationMobileMore>');
    expect(page).toContain(
      '<QuotationMobileFooter count={group.quotes.length}',
    );
    expect(page).not.toContain('qs-quotes-mobile-more"');
    expect(page).not.toContain('<summary>••• More</summary>');
    expect(page).toContain("row.status === 'draft' && canEdit");
    expect(page).toContain('QuotationReviseButton');
    expect(page).toContain('QuotationRemovalButton');
    expect(mobile).toContain('aria-expanded={open}');
    expect(mobile).toContain('setOpen((value) => !value)');
    expect(mobile).toContain('qs-quotes-mobile-more-panel');
    expect(mobile).toContain('qs-quotes-mobile-expanded');
  });

  it('keeps More as a separate row without a Share tile or overlap', () => {
    expect(css).toContain('grid-template-columns:repeat(2,minmax(0,1fr))');
    expect(css).toContain(
      '.qs-quotes-mobile-actions > .qs-quotes-mobile-more-panel',
    );
    expect(css).toContain(
      '.qs-quotes-mobile-actions > .qs-quotes-more-trigger',
    );
    expect(page).not.toContain('qs-quotes-action-share');
    expect(page).not.toContain('Review and share in Quotation Studio');
    expect(css).toContain('grid-column:1/-1');
    expect(css).toContain('width:100%;height:49px;min-height:49px');
    expect(css).toContain('@keyframes qs-quote-expand');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('uses one company sidebar and header instead of a second studio drawer', () => {
    expect(frame).toContain('<OwnerShell');
    expect(frame).toContain('dashboardBrand');
    expect(frame).toContain('searchAction="/dashboard/quotations"');
    expect(frame).not.toContain('qs-sidebar-navigation');
    expect(frame).not.toContain('qs-mobile-menu-button');
    expect(css).toContain('position: sticky;');
  });
});

describe('compact single-screen construction quotation editor', () => {
  const selector = file('./construction-selector.tsx');
  const editor = file('./premium-sft-builder.tsx');
  const actions = file('./construction-actions.ts');
  const css = file('./studio.css');

  it('uses company orange hero and one package selector instead of a navy multi-step wizard', () => {
    expect(selector).not.toContain('qs-build-overview');
    expect(selector).not.toContain('Saved estimate');
    expect(selector).not.toContain('clientName');
    expect(selector).toContain('Select construction quotation package');
    expect(selector).toContain('qs-build-package-rate');
    expect(css).not.toContain('.qs-build-overview');
    expect(css).not.toContain('.qs-studio-compact-bar');
    expect(css).toContain('#f16a22');
    expect(editor).not.toContain('01 · Package & floor costing');
    expect(editor).not.toContain('02 · Package specifications');
    expect(editor).not.toContain('Build your quotation, floor by floor.');
  });

  it('offers floor count and optional shelves with direct area inputs', () => {
    expect(editor).toContain('setFloors(n)');
    expect(editor).toContain("'Ground Floor','First Floor','Second Floor'");
    expect(editor).toContain('Shelves & Sajjas');
    expect(editor).toContain("name:'Shelves & Sajjas'");
    expect(editor).toContain("'Compound Wall'");
    expect(editor).toContain("'wall_sqft'");
    expect(editor).toContain('Length (ft)');
    expect(editor).toContain('Height (ft)');
    expect(editor).toContain('Area / Qty');
    expect(editor).toContain('data-studio-save="quote"');
  });

  it('stores brand edits in a quotation specification snapshot, not a package template', () => {
    expect(editor).toContain('Edit all material specifications');
    expect(editor).toContain('Apply to this quotation');
    expect(editor).toContain('Quote-only editable');
    expect(editor).toContain('setDraftSections(curr=>curr.map(');
    expect(editor).toContain('setSections(draftSections.map(');
    expect(editor).toContain('cancelMaterials');
    expect(editor).toContain("'/dashboard/quotations/'+revisionId+'/sft-save'");
    expect(editor).toContain('if(validationMessage)');
    expect(editor).toContain('setSavedVersion(data.version??savedVersion+1)');
    expect(editor).toContain('propagateFloorChanges(current,index,patch)');
    expect(editor).not.toContain('construction_package_save');
    expect(actions).toContain('const calculated = calculateSftEstimate(');
    expect(actions).toContain(
      'const description = encodeSftEstimate(calculated)',
    );
  });
});

describe('unified construction quote page and reliable preview', () => {
  const detail = file('./[id]/page.tsx');
  const studio = file('./studio-editor.tsx');
  const page = savedStudioSource();
  const editor = file('./premium-sft-builder.tsx');

  it('redirects the old details route to Studio without a second editor', () => {
    expect(detail).toContain("redirect('/dashboard/quotations/'");
    expect(detail).not.toContain('LineForm');
    expect(studio).not.toContain(
      'Advanced item editing, discounts &amp; revisions',
    );
    expect(studio).toContain('!isConstruction && <section className="qs-card"');
  });
  it('passes authenticated PDF preview HTML instead of depending on a separate iframe request', () => {
    expect(page).toContain(
      'renderQuotationSnapshot(revision, root.quotation_number, items)',
    );
    expect(page).toContain('previewHtml={data.previewHtml ?? undefined}');
    expect(editor).not.toContain('srcDoc={previewHtml}');
    expect(editor).not.toContain('Hide inline preview');
    expect(editor).toContain('<QuotationPdfControls');
    expect(editor).not.toContain('Hide inline preview');
    expect(editor).toContain('<QuotationPdfControls');
  });
});

describe('PDF attachment sharing and reliable file operations', () => {
  const editor = file('./premium-sft-builder.tsx');
  const controls = file('./quotation-pdf-controls.tsx');
  const renderer = file('./pdf-renderer.ts');
  const secureRoute = file('./[id]/pdf/route.ts');
  const css = file('./studio.css');

  it('shows only view PDF, download PDF, and actual file share actions', () => {
    expect(editor).toContain('<QuotationPdfControls');
    expect(controls).toContain('◉ View PDF');
    expect(controls).toContain('↓ Download PDF');
    expect(controls).toContain('Share PDF to WhatsApp');
    expect(controls).not.toContain('wa.me/');
    expect(editor).not.toContain('Hide inline preview');
    expect(editor).not.toContain("url+'/studio?step=preview'");
    expect(css).toContain('.qs-work-pdf-actions');
    expect(css).not.toContain('.qs-work-preview-grid');
  });

  it('keeps editable draft quotations save/edit only without a share action', () => {
    const page = savedStudioSource();
    expect(page).toContain(
      "share: revision.status !== 'draft' && access.share",
    );
    expect(controls).toContain('{canShare && <button');
    expect(controls).toContain('<p className="qs-work-preview-note">');
  });

  it('opens the same premium HTML preview in Leads and the quotations list, keeping PDF output separate', () => {
    const list = directorySource();
    const studio = file('./studio-editor.tsx');
    expect(list).toContain(
      "preview: '/dashboard/quotations/' + row.id + '/preview'",
    );
    expect(studio).toContain('srcDoc={previewHtml}');
    expect(studio).toContain("url + '/preview?version=' + revisionVersion");
    expect(studio).not.toContain("'/pdf?view=1&version=' + revisionVersion");
    expect(studio).not.toContain('Print A4 design / Save as PDF');
    expect(studio).not.toContain('qs-studio-compact-bar');
  });

  it('shares the same checked PDF File through the Studio and Leads', () => {
    const common = file('./quotation-pdf-file.ts');
    expect(controls).toContain(
      'fetchQuotationPdfFile(revisionId, quoteNumber, signal, kind)',
    );
    expect(controls).toContain('supportsPdfFileSharing(pdf)');
    expect(controls).toContain('sharePdfFile(pdf, quoteNumber, kind)');
    expect(controls).toContain('downloadQuotationPdfFile(pdf)');
    expect(controls).toContain('choose WhatsApp');
    expect(controls).toContain('if (dirty)');
    expect(common).toContain(
      'new File([blob], quotationPdfFilename(quoteNumber,kind)',
    );
    expect(common).toContain("await blob.slice(0, 5).text() !== '%PDF-'");
    expect(common).toContain('navigator.share({');
    expect(common).toContain('files: [file]');
    expect(common).toContain("credentials: 'same-origin'");
  });

  it('uses one premium HTML PDF printer without switching to a second template', () => {
    const common = file('./quotation-pdf-file.ts');
    expect(common).toContain(
      "'/pdf?view=1' + (kind==='agreement' ? '&document=agreement' : '')",
    );
    expect(controls).toContain("'?view=1&version=' + version");
    expect(controls).toContain('downloadRoute');
    expect(renderer).not.toContain('renderQuotationFallbackPdf');
    expect(renderer).toContain('return renderPdf(safeQuotationPrintHtml(html)');
    expect(renderer).toContain('customerDocumentSchema.parse(document)');
    expect(secureRoute).toContain(
      'renderQuotationPdf(html, document, agreement ?',
    );
  });
});

describe('split-floor construction area editing and resilient PDF routes', () => {
  const pkg = file('../pricing/construction/premium-package-editor.tsx');
  const builder = file('./premium-sft-builder.tsx');
  const pdf = file('./[id]/pdf/route.ts');

  it('keeps parking and penthouse rate defaults in company package settings', () => {
    expect(pkg).toContain('Default parking area rate');
    expect(pkg).toContain('Same as construction package');
    expect(pkg).not.toContain('Default penthouse rate');
    expect(pkg).toContain('writeFloorRateDefaults(sections');
    expect(pkg).toContain(
      'name="specSections" value={JSON.stringify(savedSections)}',
    );
  });

  it('allows independently priced construction, parking and penthouse portions', () => {
    expect(builder).toContain(
      "type FloorZone = 'construction' | 'parking' | 'penthouse'",
    );
    expect(builder).toContain('floorZoneName(level,zone)');
    expect(builder).toContain("zone==='parking'");
    expect(builder).toContain('selectPenthouseFloor(current,level)');
    expect(builder).toContain('combinedArea');
    expect(builder).toContain('floorRateDefaults.parking');
    expect(builder).toContain('editableSftRows(initialSchedule)');
    expect(builder).not.toContain('floorRateDefaults.penthouse');
    expect(builder).toContain("zone==='parking'");
    expect(builder).toContain('rows.length>=18');
  });

  it('serves base PDF when optional annexure credentials are not set', () => {
    expect(pdf).toContain('privilegedStorageConfigured');
    expect(pdf).toContain(
      'const base = await renderQuotationPdf(html, document, agreement ?',
    );
    expect(pdf).toContain(
      'const bytes = await appendQuotationAnnexures(base, additional)',
    );
  });
});

describe('save resiliency and floor auto-inheritance', () => {
  const builder = file('./premium-sft-builder.tsx');
  const action = file('./construction-actions.ts');
  it('inherits package floor height into saved quotation rows', () => {
    const pkg = file('../pricing/construction/premium-package-editor.tsx');
    expect(pkg).toContain('Default floor-to-floor height');
    expect(builder).toContain(
      'readPackageFloorHeight(selectedPackage?.specSections',
    );
    expect(builder).toContain('heightFeet:packageFloorHeight');
    expect(builder).toContain('input:savePayload');
    expect(builder).not.toContain('aria-label="Floor Height Specifications"');
  });

  it('accepts Save taps and reports invalid row fields rather than disabling the button', () => {
    expect(builder).toContain('disabled={pending||(saved&&!unsaved)}');
    expect(builder).toContain('if(validationMessage)');
    expect(builder).toContain('setMessage(validationMessage)');
    expect(builder).toContain('setSavedVersion(data.version??savedVersion+1)');
    expect(builder).toContain('sftEstimateInputSchema.safeParse(savePayload)');
  });

  it('copies updates through linked upper floors while supporting individual exceptions', () => {
    expect(builder).toContain('propagateFloorChanges(current,index,patch)');
    expect(builder).toContain('restoreFloorFollowing(current,level)');
    expect(builder).toContain('Follow lower floor');
    expect(builder).toContain('inheritFromPrevious');
  });

  it('never checks private PDF tables with the authenticated browser client', () => {
    const floorSave = action.slice(
      action.indexOf('export async function saveFloorwiseSftEstimate('),
    );
    expect(floorSave).not.toContain(
      "s.client.from('quotation_studio_attachments')",
    );
    expect(floorSave).not.toContain(
      "s.client.from('construction_package_spec_attachments')",
    );
    expect(floorSave).toContain('privilegedStorageConfigured');
    expect(floorSave).toContain(
      'const id = await s.commercial.saveManualLine(',
    );
    expect(floorSave).toContain('attachmentWarning');
  });
});

describe('regression for Ground Floor Save and penthouse default rate', () => {
  const editor = file('./premium-sft-builder.tsx');
  const pkg = file('../pricing/construction/premium-package-editor.tsx');
  it('converts saved snapshot rows to strict editable inputs without deleting floor measurements', () => {
    expect(editor).toContain('editableSftRows(initialSchedule)');
    expect(editor).toContain('sftEstimateInputSchema.safeParse(savePayload)');
  });
  it('sets new penthouse to construction rate, not separate package rate', () => {
    expect(editor).not.toContain('floorRateDefaults.penthouse');
    expect(pkg).toContain('penthouse:');
    expect(pkg).toContain("penthouse: ''");
    expect(pkg).toContain('Same as construction package');
  });
});

describe('exclusive penthouse + actual HTTP save route', () => {
  const builder = file('./premium-sft-builder.tsx');
  const route = file('./[id]/sft-save/route.ts');
  it('replaces the top floor with penthouse and retains normal floor area only once', () => {
    expect(builder).toContain('normalizePenthouseFloors(initial.map(');
    expect(builder).toContain('selectPenthouseFloor(current,level)');
    expect(builder).toContain('selectNormalFloor(current,group.level)');
    expect(builder).toContain(
      "group.isPenthouse?'Penthouse ('+group.name+')':group.name",
    );
  });
  it('saves through authenticated tenant-aware HTTP rather than stale hosted action IDs', () => {
    expect(builder).toContain("method:'POST',credentials:'same-origin'");
    expect(builder).toContain(
      'body:JSON.stringify({version:savedVersion,input:savePayload})',
    );
    expect(route).toContain(
      'saveFloorwiseSftEstimate(id,data.data.version,data.data.input)',
    );
    expect(route).toContain('Cross-site quotation save denied.');
    expect(route).toContain("Cache-Control': 'private, no-store'");
    expect(builder).toContain('setMessage(detail');
  });
});

describe('streamlined quote, terms and payment Studio', () => {
  const studio = file('./studio-editor.tsx');
  const page = savedStudioSource();
  const terms = file('./quotation-terms-editor.tsx');
  const settings = file('../settings/page.tsx');
  const css = file('./studio.css');

  it('keeps only three editing tabs and removes duplicate client and branding panels', () => {
    expect(studio).toContain("{ id: 'quote', title: 'Scope' }");
    expect(studio).toContain("{ id: 'files', title: 'Terms & Inclusions' }");
    expect(studio).toContain("{ id: 'payments', title: 'Payments & Work' }");
    expect(studio).not.toContain("id: 'client'");
    expect(studio).not.toContain("step === 'client'");
    expect(studio).not.toContain('qs-client-strip');
    expect(studio).not.toContain('Client &amp; Project Details');
    expect(studio).not.toContain('View details');
    expect(studio).not.toContain('brandingEditor');
    expect(page).not.toContain('DraftBrandingControl');
    expect(page).toContain('<QuotationTermsEditor');
    expect(settings).toContain('branding.logo_data_uri');
    expect(settings).toContain('branding.cover_image_data_uri');
  });

  it('provides quote-specific cards and one working Save for terms', () => {
    expect(terms).toContain('Quotation validity');
    expect(terms).toContain('Inclusions');
    expect(terms).toContain('Exclusions');
    expect(terms).toContain('Warranty');
    expect(terms).toContain('Additional terms');
    expect(terms).toContain('Customer notes');
    expect(terms).toContain('Internal notes');
    expect(terms).toContain('data-studio-save="files"');
    expect(terms).toContain("kind:'terms'");
    expect(terms).toContain(
      "'/dashboard/quotations/'+initial.revision_id+'/conditions'",
    );
    expect(file('./[id]/conditions/route.ts')).toContain(
      'paymentPlan:saved.paymentPlan',
    );
    expect(studio).toContain("{step === 'files' && termsEditor}");
    expect(studio).not.toContain('qs-studio-compact-bar');
    expect(studio).not.toContain('<h1>{industryName} Quote</h1>');
    expect(studio).not.toContain('qs-studio-hero');
    expect(css).toContain('.qs-terms-grid');
    expect(css).toContain('grid-template-columns:repeat(3,minmax(0,1fr))');
  });

  it('shows only milestone payment details on the Payment Schedule tab', () => {
    const payments = file('./payment-schedule-editor.tsx');
    const program = file('./construction-program-editor.tsx');
    expect(studio).not.toContain("step !== 'preview' &&");
    expect(studio).toContain("step === 'payments' ? ' qs-studio-grid-full'");
    expect(studio).toContain("step !== 'payments' && <aside");
    expect(payments).toContain('Save payment schedule');
    expect(program).toContain('data-studio-save="payments"');
    expect(program).toContain('Project start date');
    expect(program).toContain('Estimated handover');
    expect(payments).toContain('qs-payment-summary');
    expect(payments).toContain('qs-payment-row');
    expect(payments).not.toContain('<table');
    expect(css).toContain('.qs-payment-panel');
    expect(css).toContain('grid-template-areas:"grip stage stage remove"');
  });

  it('uses company payment settings as the read-only construction schedule', () => {
    const payments = file('./payment-schedule-editor.tsx');
    const program = file('./construction-program-editor.tsx');
    const settingsCss = file('../settings/settings.css');
    expect(page).toContain('organization_industry_workflow_read');
    expect(page).toContain('companyDefaults={data.companyPayments}');
    expect(payments).toContain('companyDefaults={props.companyDefaults}');
    expect(program).toContain('Synced from Company Settings');
    expect(program).toContain('Work sequence is read only');
    expect(program).not.toContain('+ Add work');
    expect(program).not.toContain('Remove item');
    expect(css).toContain('.qs-program-synced-notice');
    expect(css).toContain('.qs-program-work-row');
    expect(css).not.toContain('.qs-program-columns');
    expect(settingsCss).toContain('.wf-stage');
    expect(settingsCss).not.toContain('.us-workflow-preview');
    expect(settingsCss).not.toContain('.us-payment-default-list');
  });
});

describe('tenant-priced calculated Custom Quote package', () => {
  const selector = file('./construction-selector.tsx');
  const actions = file('./construction-actions.ts');
  const library = file('./packages/package-library.tsx');
  const studio = savedStudioSource();
  const quotePage = file('./packages/page.tsx');

  it('keeps brand and consumption setup inside Packages and selects per category', () => {
    expect(library).toContain(
      '<CustomPackageManager rates={rates} canManage={canManage}',
    );
    expect(file('./packages/custom-package-manager.tsx')).toContain(
      'Manage brands',
    );
    expect(quotePage).toContain('createConstructionRatesRepository');
    expect(selector).toContain('Custom Quote · Choose customer brands');
    expect(selector).toContain('consumptionPerSqft');
    expect(selector).toContain('saveCustomBrandQuote');
  });

  it('saves price cards from PostgreSQL as one editable quotation line', () => {
    expect(actions).toContain(
      'const price = await createConstructionRatesRepository',
    );
    expect(actions).toContain('encodeCustomBrandQuote');
    expect(actions).toContain('...(existing[0] ? { id: existing[0].id } : {})');
    expect(actions).toContain('SFT_ESTIMATE_V2:%');
    expect(studio).toContain('initialCustomQuote={data.existingCustomQuote}');
  });
});

describe('screenshot-matched Package Library with real company pricing', () => {
  const library = file('./packages/package-library.tsx');
  const manager = file('./packages/custom-package-manager.tsx');
  const css = file('./packages/custom-package-manager.css');
  const action = file('../pricing/construction/actions.ts');
  const pdf = file('./packages/custom/preview/route.ts');

  it('shows exactly two industry tabs and only one Custom Package Management toolbar button', () => {
    expect(library).toContain(
      "type PackageView = {tab: 'construction' | 'other';",
    );
    expect(library).toContain(
      "useState<PackageView>(initialView ?? { tab:'construction', filter:'all', search:'' })",
    );
    expect(library.match(/role="tab"/g)).toHaveLength(2);
    expect(library.match(/Custom Package Management/g)).toHaveLength(1);
    expect(library).toContain("aria-selected={tab === 'construction'}");
    expect(library).toContain("aria-selected={tab === 'other'}");
    expect(library).toContain('Add Package');
    expect(library).toContain('Compare');
    expect(library).toContain('Custom Package Management');
    expect(library).toContain('showCustomManagement && <CustomPackageManager');
    expect(library).not.toContain("tab === 'custom'");
    expect(library).not.toContain('renderCustom()');
    expect(library).not.toContain('qpl-custom-cta');
    expect(library).not.toContain('Manage Custom Package');
    expect(library).not.toContain('<details className="qpl-brand-pricing">');
  });
  it('keeps functional edit duplicate and delete controls on each package card', () => {
    expect(library).toContain('qpl-card-top');
    expect(library).toContain('qpl-card-meta');
    expect(library).toContain('qpl-manage');
    expect(library).toContain('onClick={() => duplicate(entry)}');
    expect(library).toContain('onClick={() => setRemove(entry)}');
    expect(library).toContain('setEditing({kind:entry.kind,id:current.id})');
    expect(library).toContain('PremiumPackageEditor');
    expect(library).toContain('IndustryPackageEditor');
    expect(library).toContain('Confirm Delete');
  });
  it('edits company units and brand options through authorized atomic persistence', () => {
    expect(manager).toContain('cpm-table');
    expect(manager).toContain('Manage brands');
    expect(manager).toContain('Add Material');
    expect(manager).toContain('Save Changes');
    expect(manager).toContain('saveCustomPackageSettings');
    expect(action).toContain('saveCustomSettings');
    expect(
      file('../../../../../../packages/database/src/construction-rates.ts'),
    ).toContain('construction_custom_package_settings_save');
    expect(css).toContain('@media(max-width:670px)');
  });
  it('provides a real authenticated Custom Package PDF instead of an inert CTA', () => {
    expect(pdf).toContain('catalogPage(true)');
    expect(pdf).toContain('renderPdf(html');
    expect(pdf).toContain('renderConstructionPackageSamplePdf');
    expect(pdf).toContain("'Content-Type':'application/pdf'");
  });
});

describe('mobile package library visual layout', () => {
  const css = file('./packages/package-library.css');
  const library = file('./packages/package-library.tsx');
  it('keeps header actions compact and two tabs on small screens', () => {
    expect(css).toContain('grid-template-columns:1.1fr .87fr 1.35fr');
    expect(css).toContain('grid-template-columns:repeat(2,minmax(0,1fr))');
    expect(css).toContain('@media(max-width:600px)');
    expect(css).toContain('.qpl-card-top');
    expect(css).toContain('.qpl-manage button');
    expect(library).not.toContain('qpl-features');
  });
});

describe('customer final quotation selection', () => {
  const quotes = directorySource();
  const action = file('./final-quotation-actions.ts');
  const button = file('./quotation-final-button.tsx');
  const migration = file(
    '../../../../../../packages/database/supabase/migrations/20261017001100_quotation_final_selection.sql',
  );

  it('defaults to latest active quotation and displays a manual Final selection first', () => {
    expect(migration).toContain("q.status IN ('draft','issued')");
    expect(migration).toContain('ORDER BY q.created_at DESC,q.id DESC');
    expect(migration).toContain('sel.selected_at>=newest.created_at');
    expect(quotes).toContain("['quotation_final_choices', finalByCustomer]");
    expect(quotes).toContain('finalByCustomer.get(group.id)');
    expect(quotes).toContain('qs-final-label');
    expect(quotes).toContain('★ Final');
    expect(quotes).toContain('QuotationFinalButton');
    expect(quotes).toContain('quote.customerId');
    expect(quotes).toContain('quotation_final_marked');
    expect(quotes).toContain('Latest');
  });

  it('enforces assigned manager or owner only for created projects and keeps signed revisions fixed', () => {
    const permissions = file(
      '../../../../../../packages/database/supabase/migrations/20261022000800_project_final_quote_permissions.sql',
    );
    const manager = file(
      '../../../../../../packages/database/supabase/migrations/20261022001000_project_manager_final_quote_access.sql',
    );
    expect(permissions).toContain('private.site_owner(p_org)');
    expect(permissions).toContain(
      "r.role in ('project_manager','project_director')",
    );
    expect(permissions).toContain('coalesce(pinned.id,newest.id)');
    expect(manager).toContain("private.has_permission(p_org,'quotation.view')");
    expect(quotes).toContain('quotation_final_eligible');
    expect(quotes).toContain('manualByCustomer[customerId]');
    expect(action).toContain("revalidatePath('/dashboard/projects','layout')");
  });
  it('securely selects one customer quote without changing draft, issue or PDF', () => {
    expect(migration).toContain('PRIMARY KEY(organization_id,customer_id)');
    expect(migration).toContain(
      "private.has_permission(p_org,'quotation.edit')",
    );
    expect(migration).toContain('pinned.customer_id=c.id');
    expect(migration).toContain('FORCE ROW LEVEL SECURITY');
    expect(migration).toContain(
      'REVOKE ALL ON private.quotation_final_selections',
    );
    expect(migration).not.toContain('UPDATE public.quotation_revisions');
    expect(migration).not.toContain('UPDATE public.quotations');
    expect(action).toContain(
      "commercialServices('quotation.view','quotation')",
    );
    expect(action).toContain("s.client.rpc('quotation_mark_final'");
    expect(button).toContain('Mark as Final');
    expect(button).toContain('router.refresh()');
  });
});

describe('quotation stage requirements inline editing', () => {
  const editor = file('./stage-requirements-editor.tsx');
  const styles = file('./studio.css');
  const schedule = file('./payment-schedule-editor.tsx');

  it('provides inline Save item and Cancel without removing checklist toggles', () => {
    expect(editor).toContain('const saveEdit = () =>');
    expect(editor).toContain('setEditing(label)');
    expect(editor).toContain('Save item');
    expect(editor).toContain('Cancel');
    expect(editor).toContain('type="checkbox" checked');
    expect(editor).toContain('Add from standard items');
    expect(editor).toContain('locked && base.includes(label)');
    expect(styles).toContain('.qs-stage-item-inline-edit');
    expect(styles).toContain('.qs-stage-item-edit-button');
  });

  it('persists customized stage labels with the payment schedule', () => {
    const program = file('./construction-program-editor.tsx');
    expect(program).toContain(
      'savedQuotationConstructionProgram(initial.terms)',
    );
    expect(program).toContain('program: {');
    expect(program).toContain('skipSundays,');
    expect(program).toContain('Company Settings.');
    expect(schedule).toContain('<ConstructionProgramEditor');
  });
});

describe('Payment Settings keeps work-area entry textual and removes unrelated shortcuts', () => {
  const paymentSettings = file('../settings/page.tsx');
  const stageEditor = file('../settings/construction-payment-defaults.tsx');
  it('does not display extra bank-details, payment-method, or invoice navigation in Payment Settings', () => {
    const section =
      paymentSettings
        .split("{tab==='payments'&&")[1]
        ?.split("{tab==='team'&&")[0] ?? '';
    expect(section).not.toContain('Edit company bank details');
    expect(section).not.toContain("Payment methods',href:");
    expect(section).not.toContain('Invoices & stage collections');
  });
  it('edits industry-specific stage programmes with timed work and guides', () => {
    expect(paymentSettings).toContain('Project workflow settings');
    expect(stageEditor).toContain('{industryName} Workflow');
    expect(stageEditor).not.toContain('Workflow Settings</h1>');
    expect(stageEditor).toContain('Per floor');
    expect(stageEditor).toContain('One time');
    expect(stageEditor).toContain('Yes, repeat per floor');
    expect(stageEditor).toContain('role="switch"');
    expect(stageEditor).toContain('Stage description');
    expect(stageEditor).toContain('Stage duration');
    expect(stageEditor).toContain('working days');
    expect(stageEditor).toContain('Work sequence');
    expect(stageEditor).toContain('type="number"');
    expect(stageEditor).toContain('draggable={props.canEdit}');
    expect(stageEditor).toContain("event.key === 'ArrowUp'");
    expect(stageEditor).toContain('+ Add guide');
    expect(stageEditor).toContain('Guide video URL');
    expect(stageEditor).toContain('Preview Timeline');
    expect(stageEditor).not.toContain('Save Changes');
    expect(stageEditor).toContain('wf-toolbar');
    expect(stageEditor).toContain('autosave.flush(industryKey)');
    expect(stageEditor).toContain('Workflow stages overview');
    expect(stageEditor).toContain('Add stage');
    expect(stageEditor).toContain('Add industry');
    expect(stageEditor).not.toContain('Payment share');
  });
  it('does not number the work items; order comes from the sequence', () => {
    expect(stageEditor).not.toContain('aria-label="Item number"');
    expect(stageEditor).not.toContain('us-order-number');
    expect(stageEditor).toContain('<ol className="wf-items">');
  });
});

describe('Settings category dashboard keeps one canonical settings workspace', () => {
  const page =
    file('../settings/page.tsx') +
    file('../settings/sections.ts') +
    file('../settings/settings-detail.tsx');
  const cards = file('../settings/settings-home.tsx');
  const css = file('../settings/settings.css');
  it('opens the new card dashboard by default and preserves seven original detail tabs', () => {
    expect(page).toContain(
      'const tab=tabs.find(t=>t.id===params.tab)?.id??null;',
    );
    expect(page).toContain('tab===null?(<SettingsHome sections={sections}/>');
    for (const tab of [
      'company',
      'branding',
      'invoice',
      'documents',
      'payments',
      'team',
      'preferences',
    ])
      expect(page).toContain("id:'" + tab + "'");
    expect(page).not.toContain('<nav className="us-tabs"');
    expect(page).toContain('href="/dashboard/settings" className="ush-back"');
  });
  it('matches five grouped sections with 16 visual category cards, without new forms', () => {
    for (const label of [
      'Business & Company',
      'Project & Construction',
      'People & Access',
      'Documents & Templates',
      'System & Preferences',
    ])
      expect(page).toContain(label);
    const compactPage = page.replace(/\s/g, '');
    const home =
      compactPage.split('constsections:SettingSection[]=')[1]?.split('];')[0] ??
      '';
    // Five section headings plus the seventeen remaining category cards share this shape.
    expect((home.match(/\bid:'[^']+',title:/g) ?? []).length - 5).toBe(16);
    expect(page).toContain(
      "href:'/dashboard/settings?tab=payments#company-payment-stages'",
    );
    expect(page).toContain(
      "href:'/dashboard/settings?tab=branding#quotation-template-settings'",
    );
    expect(page).toContain("href:'/dashboard/settings?tab=invoice'");
    expect(page).toContain("href:'/dashboard/settings?tab=company'");
    expect(page).toContain("href:'/dashboard/settings?tab=documents'");
    expect(page).toContain("href:'/dashboard/settings?tab=preferences'");
    expect(page).not.toContain('create table');
  });
  it('supports live keyword search and only links to real destination pages', () => {
    expect(cards).toContain('useState');
    expect(cards).toContain('useMemo');
    expect(cards).toContain('onChange={event=>setSearch(event.target.value)}');
    expect(cards).toContain('aria-label="Search settings"');
    expect(cards).toContain('className="ush-grid"');
    expect(cards).toContain('card.href?');
    expect(cards).toContain('className="ush-tile is-planned"');
    expect(cards).toContain('No settings match');
  });
  it('keeps compact responsive card grid and retires the horizontal tab strip', () => {
    expect(css).toContain(
      '.ush-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))',
    );
    expect(css).toContain('.ush-tile{display:flex');
    expect(css).toContain('.ush-search');
    expect(css).toContain('@media(max-width:455px)');
    expect(css).not.toContain('.us-tabs{display:flex');
  });
});

describe('construction quotation schedule is managed from company settings', () => {
  const editor = file('./construction-program-editor.tsx');

  it('renders a settings-synced quote schedule with automatic floor dates and no work editing', () => {
    expect(editor).toContain('Synced from Company Settings');
    expect(editor).toContain('Project start date');
    expect(editor).toContain('Skip Sundays');
    expect(editor).toContain('Total planned duration');
    expect(editor).toContain('Estimated handover');
    expect(editor).toContain('Work sequence is read only');
    expect(editor).not.toContain('+ Add work');
    expect(editor).not.toContain('Share of quotation (%)');
    expect(editor).not.toContain('Existing construction work, materials');
  });
});

describe('construction quotation snapshots use the current company payment stages', () => {
  const editor = file('./construction-program-editor.tsx');

  it('copies configured stages, floors, start date and calendar rule into quotation terms', () => {
    expect(editor).toContain(
      'savedQuotationConstructionProgram(initial.terms)',
    );
    expect(editor).toContain('program: {');
    expect(editor).toContain('stages,');
    expect(editor).toContain('startDate,');
    expect(editor).toContain('skipSundays,');
    expect(editor).toContain('floors: floorNames');
    expect(editor).toContain('const stages = defaults;');
    expect(editor).toContain('paymentOverrides: Object.fromEntries(');
    expect(editor).toContain("'/dashboard/quotations/' + initial.revision_id");
  });
});

describe('saved studio shared view boundary', () => {
  it('wires the server wrapper through the authorized loader and same shared view', () => {
    const wrapper = file('./[id]/studio/page.tsx');
    const view = file('./[id]/studio/studio-view.tsx');
    const data = file('./[id]/studio/studio-data.ts');
    expect(wrapper).toContain('const result = await loadQuotationStudio(id)');
    expect(wrapper).toContain(
      '<QuotationStudioView data={result.data} query={query}',
    );
    expect(view).toContain('canSharePdf={data.permissions.share}');
    expect(view).toContain('companyDefaults={data.companyPayments}');
    expect(data).toContain('companyPayments: checked(companyPayments)');
    expect(view).not.toContain('commercialServices(');
    expect(data).toContain("import 'server-only'");
  });
});

describe('durable quotation section submission boundary', () => {
  it('uses the dedicated section session while preserving connected conditions endpoints', () => {
    for (const name of [
      'quotation-terms-editor.tsx',
      'payment-schedule-editor.tsx',
      'construction-program-editor.tsx',
    ]) {
      const source = file('./' + name);
      expect(source).toContain('useQuotationDraft(');
      expect(source).toContain('draft.submit()');
      expect(source).toContain('/conditions');
      expect(source).toContain("method: 'POST'");
      expect(source).not.toContain('queueOnPhone');
    }
    expect(file('./quotation-terms-editor.tsx')).toContain("section: 'terms'");
    expect(file('./payment-schedule-editor.tsx')).toContain(
      "section: 'payments'",
    );
    expect(file('./construction-program-editor.tsx')).toContain(
      "section: 'payments'",
    );
    expect(file('./construction-selector.tsx')).toContain('draft.persist()');
    expect(file('./construction-selector.tsx')).toContain('draft.submit()');
    expect(file('./interior-room-builder.tsx')).toContain('draft.persist()');
    expect(file('./interior-room-builder.tsx')).toContain('draft.submit()');
    expect(file('./[id]/studio/studio-view.tsx')).toContain(
      'data.quotationActions?.customBrand === true',
    );
    expect(file('./[id]/studio/studio-view.tsx')).toContain(
      'data.quotationActions?.interiorLine === true',
    );
    expect(file('./[id]/studio/studio-view.tsx')).toContain(
      'data.quotationActions?.interiorPackage === true',
    );
  });
});
