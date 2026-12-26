import { isEstimateDraft } from './estimate-drafts.ts';
import type { WorkspaceData } from './workspace-types.ts';

type Customer = {
  id: string;
  data: WorkspaceData;
  revision: number | null;
  confirmation: 'local-draft' | 'server';
};

export function customerLink(row: Customer): WorkspaceData {
  const name = row.data.display_name;
  if (typeof name !== 'string' || !name.trim() || !row.id)
    throw new Error('Save a customer name before linking the quotation.');
  return {
    customer: name.trim(),
    customerId: row.id,
    customerSource: row.confirmation,
    customerRevision: row.revision,
  };
}

export function projectQuotationId(projectId: string) {
  if (!projectId.startsWith('project-')) return null;
  const id = projectId.slice('project-'.length);
  return id === 'working-quotation' || isEstimateDraft(id) ? id : null;
}

export function projectSource(
  quote: { id: string; revision: number; data: WorkspaceData },
  customer: Customer,
  amount: string,
): WorkspaceData {
  const link = customerLink(customer);
  if (
    !projectQuotationId('project-' + quote.id) ||
    !Number.isSafeInteger(quote.revision) ||
    quote.revision < 1 ||
    typeof quote.data.title !== 'string' ||
    !quote.data.title.trim() ||
    (quote.data.mode !== 'construction' && quote.data.mode !== 'interior') ||
    !/^\d+(?:\.\d+)?$/.test(amount) ||
    !(Number(amount) > 0 && Number.isFinite(Number(amount)))
  )
    throw new Error('Complete a valid quotation before starting a project.');
  if (Object.keys(link).some((key) => quote.data[key] !== link[key]))
    throw new Error('The customer changed. Link the customer again.');
  return {
    ...link,
    name: quote.data.title.trim(),
    project_type: quote.data.mode,
    quotationId: quote.id,
    quotationRevision: quote.revision,
    quotationTitle: quote.data.title,
    estimateBeforeTax: amount,
    site_address: '',
    notes: '',
  };
}
