import 'server-only';
import {
  customerDocumentSchema,
  renderQuotationDocument,
  type QuotationDocumentKind,
} from '@business-os/core/quotation-document';
import { lineSnapshotSchema } from '@business-os/quotation-engine';
import { DomainError, idSchema } from '@business-os/shared';
import { commercialServices } from '../commercial/service';
import type { Database } from '@business-os/database';
import { inlinePremiumConceptImages } from './inline-premium-concepts';
export async function quotationDocument(
  id: string,
  kind: QuotationDocumentKind = 'quotation',
) {
  const s = await commercialServices('quotation.view', 'quotation');
  idSchema.parse(id);
  const { data: r, error } = await s.client
    .from('quotation_revisions')
    .select('*')
    .eq('organization_id', s.org)
    .eq('id', id)
    .maybeSingle();
  if (error || !r) throw new DomainError('NOT_FOUND');
  const [{ data: q }, { data: lines, error: lineError }] = await Promise.all([
    s.client
      .from('quotations')
      .select('quotation_number')
      .eq('organization_id', s.org)
      .eq('id', r.quotation_id)
      .single(),
    s.client
      .from('quotation_items')
      .select('snapshot,description,area_snapshot,optional')
      .eq('organization_id', s.org)
      .eq('revision_id', id)
      .order('sort_order')
      .order('id'),
  ]);
  if (!q || lineError || !lines) throw new DomainError('NOT_FOUND');
  return renderQuotationSnapshot(r, q.quotation_number, lines, kind);
}

type Revision = Database['public']['Tables']['quotation_revisions']['Row'];
type Item = Database['public']['Tables']['quotation_items']['Row'];
/** The saved editor and official document use this same renderer and snapshot.
 * Callers must authorize and scope the revision/items before invoking it. */
export async function renderQuotationSnapshot(
  r: Pick<
    Revision,
    | 'revision_number'
    | 'status'
    | 'currency'
    | 'valid_until'
    | 'document_snapshot'
    | 'terms'
    | 'customer_notes'
    | 'totals'
  >,
  quotationNumber: string,
  items: Array<
    Pick<Item, 'snapshot' | 'description' | 'area_snapshot' | 'optional'>
  >,
  kind: QuotationDocumentKind = 'quotation',
) {
  const lines = [...items];
  const areaOrder = (value: (typeof lines)[number]['area_snapshot']) =>
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof value.sort_order === 'number'
      ? value.sort_order
      : 0;
  lines.sort((a, b) => areaOrder(a.area_snapshot) - areaOrder(b.area_snapshot));
  const document = customerDocumentSchema.parse({
    number: quotationNumber,
    revision: r.revision_number,
    status: r.status,
    currency: r.currency,
    valid_until: r.valid_until,
    header: r.document_snapshot,
    terms: r.terms,
    notes: r.customer_notes,
    totals: r.totals,
    lines: lines.map((line) => {
      const snapshot = lineSnapshotSchema.parse(line.snapshot),
        area = line.area_snapshot;
      return {
        name: snapshot.name,
        description: line.description,
        area:
          area &&
          typeof area === 'object' &&
          !Array.isArray(area) &&
          typeof area.name === 'string'
            ? area.name
            : '',
        optional: line.optional,
        quantity: snapshot.quantity,
        unit: snapshot.unit.label,
        rate: snapshot.display_rate,
        amount: snapshot.final_amount,
        discount: snapshot.discount_amount,
        specifications: snapshot.customer_specifications,
      };
    }),
  });
  const html = await inlinePremiumConceptImages(
    renderQuotationDocument(document, { kind }),
  );
  return { document, html };
}
