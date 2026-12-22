import { describe, it } from 'vitest';
import { expectSource as expect } from '../source-test-expect';
import { readFileSync } from 'node:fs';
const page = [
  './page.tsx',
  './workspace-data.ts',
  './quotation-directory-projector.ts',
  './directory.tsx',
]
  .map((f) => readFileSync(new URL(f, import.meta.url), 'utf8'))
  .join('\n');

describe('Quotations list gracefully handles optional metadata errors', () => {
  it('keeps complete tenant-scoped authenticated search mandatory', () => {
    expect(page).toContain(
      "commercialServices('quotation.view', 'quotation', true)",
    );
    expect(page).toContain("s.commercial.search(s.org, 'quotations'");
    expect(page).toContain('commercialSearchResultSchema.parse(raw)');
    expect(page).toContain("throw new DomainError('VALIDATION_FAILED')");
    expect(page).toContain('rows.length !== first.total');
    expect(page).toContain('JSON.stringify(fresh) !== JSON.stringify(allowed)');
  });
  it('does not crash if the Final-selection metadata RPC fails', () => {
    expect(page).toContain("['quotation_final_choices', finalByCustomer]");
    expect(page).toContain("['quotation_final_marked', manualByCustomer]");
    expect(page).toContain("rpc('quotation_final_eligible'");
    expect(page).toContain('.catch(() => null)');
    expect(page).toContain('finalStatusAvailable = false');
    expect(page).toContain('finalStatusAvailable && revision');
    expect(page).not.toContain(
      "throw new Error('Could not load final quotation selections')",
    );
    expect(page).not.toContain(
      "throw new Error('Could not read manual final quotations')",
    );
    expect(page).not.toContain(
      "throw new Error('Could not read final quotation permissions')",
    );
  });
  it('never presents unknown sharing or final state as confirmed', () => {
    expect(page).toContain('Sharing unavailable');
    expect(page).toContain('!data.sharingAvailable || record.issuedShared');
    expect(page).toContain('value: data.sharingAvailable ? shared.length');
    expect(page).toContain(
      'Some sharing or Final-selection details are unavailable',
    );
    expect(page).toContain('finalStatusAvailable && revision?.quotation_id');
  });
});
