import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8');
const panel = read('./customer-payments-panel.tsx');
const finance = read('./page.tsx');
const overview = read('./overview.tsx');
const receipts = read('./receipt-view.tsx');
const form = read('./form.tsx');
const legacyNew = read('./[entity]/new/page.tsx');
const legacyList = read('./[entity]/page.tsx');
const legacyDetail = read('./[entity]/[id]/page.tsx');
const project = read('../projects/project-workspace-view.tsx');

describe('Single Finance customer payments workspace', () => {
  it('shows one Finance Payments tab and uses the canonical ledger', () => {
    expect(finance).toContain('<FinanceOverview');
    expect(overview).toContain("id: 'payments', label: 'Payments'");
    expect(overview).toMatch(/tab === 'payments' &&\s*\(canPayments/);
    expect(finance).toContain('<CustomerPaymentsPanel');
    expect(panel).toMatch(/s\.finance\.search\(\s*'payments'/);
    expect(panel).toContain("s.finance.search('payment_methods'");
    expect(panel).toContain('<ReceiptView');
    expect(panel).toContain("from './receipt-view'");
    expect(receipts).toContain('payment_number');
  });
  it('records actual receipts via existing financeCommand not new project records', () => {
    expect(panel).toMatch(/action:\s*'record_payment'/);
    expect(panel).toMatch(/idempotency_key:\s*randomUUID\(\)/);
    expect(panel).toContain('Save received payment');
    expect(panel).toContain('successHref={url}');
    expect(form).toContain('successHref ??');
    expect(panel).not.toContain('saveProjectSite');
    expect(panel).not.toContain('INSERT INTO');
  });
  it('supports first-time payment method creation without a separate flow', () => {
    expect(panel).toMatch(/action:\s*'payment_method'/);
    expect(panel).toContain('No active receipt method is configured');
    expect(panel).toContain('Set up payment method');
    expect(panel).toContain('canManageMethods');
  });
  it('avoids duplicate routes while preserving restricted staff access', () => {
    expect(legacyNew).toMatch(
      /entity === 'payments' &&\s*s\.allowed\('payment.view'\) &&\s*s\.allowed\('invoice.view'\)/,
    );
    expect(legacyList).toMatch(
      /legacyReceiptListHref\(\s*entity,\s*s\.allowed\('invoice.view'\),\s*query,?\s*\)/,
    );
    expect(legacyList).toContain('if (receiptHref) redirect(receiptHref)');
    expect(legacyList.indexOf('await financeServices')).toBeLessThan(
      legacyList.indexOf('const receiptHref'),
    );
    expect(legacyDetail).toContain(
      "entity === 'payments' && s.allowed('invoice.view')",
    );
    expect(legacyNew).toMatch(
      /redirect\(\s*'\/dashboard\/finance\?tab=payments'/,
    );
    expect(project).toContain("'/dashboard/finance?tab=payments&contract_id='");
    expect(project).not.toContain(
      "'/dashboard/finance/payments/new?contract_id='",
    );
  });
  it('never conflates payment plans, proformas or payment promises with receipts', () => {
    expect(receipts).toMatch(/row\.status\s*===\s*'recorded'/);
    expect(receipts).toMatch(
      /Quotation milestones and\s+proforma invoices are not receipts/,
    );
    expect(panel).toMatch(/Advance proformas are\s+requests, not tax invoices/);
  });
});
