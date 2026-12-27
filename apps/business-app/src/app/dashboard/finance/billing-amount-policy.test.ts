import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8');

describe('GST and non-GST billing with full payments as default', () => {
  const invoice = read('../billing/premium-sales-invoice.tsx');
  const invoiceAction = read('../billing/actions.ts');
  const ledger = read('./customer-payments-panel.tsx');
  const form = read('./form.tsx');
  const action = read('./actions.ts');
  const due = read('./payment-due.ts');
  it('makes lawful GST and non-GST bill types explicit', () => {
    expect(invoice).toContain('GST bill — Tax invoice');
    expect(invoice).toContain('Non-GST — Bill of Supply');
    expect(invoice).toContain('Non-GST — Commercial invoice');
    expect(invoice).toContain('nonGstReason');
    expect(invoiceAction).toContain('profile?.gstin');
    expect(invoiceAction).toMatch(
      /\[\s*'exempt',\s*'nil_rated',\s*'composition',\s*'pure_labour_single_residential',?\s*\]\.includes\(reason\)/,
    );
    expect(invoiceAction).toContain(
      'qualifiesForPureLabourResidentialExemption',
    );
    expect(invoiceAction).toMatch(/reason\s*!==\s*'non_taxable'/);
  });
  it('refuses partial stage billing by default, except authorized owner', () => {
    expect(invoice).toContain('Owner exception: allow partial stage billing');
    expect(invoice).toContain('!allowPartialStage');
    expect(invoiceAction).toMatch(
      /form\.get\('allowPartialStage'\)\s*!==\s*'true'\s*\|\|\s*!owner/,
    );
    expect(invoiceAction).toMatch(
      /invoiceStageChoices\(\s*await gst\.stageOptions\(org\)/,
    );
  });
  it('derives full received amount from the active milestone', () => {
    expect(due).toContain("'payment_schedule_items'");
    expect(due).toContain("'payments'");
    expect(due).toContain("'recorded'");
    expect(ledger).toMatch(
      /nextMilestoneDue\(s\.client,\s*s\.org,\s*selected\)/,
    );
    expect(ledger).toContain('fullPaymentAmount={due?.amount');
    expect(form).toContain('Owner exception: allow a smaller partial payment');
    expect(form).toContain('readOnly={!partialEnabled}');
  });
  it('server authorizes owner-only partial receipts', () => {
    expect(action).toMatch(/command\.action\s*===\s*'record_payment'/);
    expect(action).toMatch(/command\.allow_partial\s*&&\s*!owner/);
    expect(action).toMatch(
      /paid\s*<\s*required\s*&&\s*!command\.allow_partial/,
    );
    expect(action).toMatch(/name\.toLowerCase\(\)\s*===\s*'owner'/);
  });
});
