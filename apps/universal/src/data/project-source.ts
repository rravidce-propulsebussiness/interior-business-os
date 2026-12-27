import { reviewPaymentPlan } from './draft-payment-plan.ts';
import { isEstimateDraft } from './estimate-drafts.ts';
import type { ScopedWorkspaceStore, WorkspaceData } from './workspace-types.ts';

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
  const paymentPlan = reviewPaymentPlan(
    quote.data.mode === 'construction' ? quote.data.paymentPlan : undefined,
    amount,
  );
  if (paymentPlan.issue) throw new Error(paymentPlan.issue);
  return {
    ...link,
    name: quote.data.title.trim(),
    project_type: quote.data.mode,
    quotationId: quote.id,
    quotationRevision: quote.revision,
    quotationTitle: quote.data.title,
    estimateBeforeTax: amount,
    ...(paymentPlan.stages.length
      ? {
          paymentPlan: paymentPlan.stages.map(({ name, percent }) => ({
            name,
            percent,
          })),
        }
      : {}),
    site_address: '',
    notes: '',
  };
}

type SourceReader = Pick<ScopedWorkspaceStore, 'get' | 'getDraft'>;

export async function readProjectSource(store: SourceReader, quoteId: string) {
  const quote = await store.getDraft('quotations', quoteId);
  const id = quote?.data.customerId;
  if (!quote || quote.id !== quoteId || typeof id !== 'string' || !id)
    throw new Error('Select a saved customer.');
  // The customer register gives a local edit precedence over the base record.
  // Do not silently fall back to a base row hidden by a more recent edit.
  const customer =
    (await store.getDraft('customers', id)) ??
    (await store.get('customers', id));
  if (!customer || customer.id !== id) throw new Error('Customer unavailable.');
  const latest = await store.getDraft('quotations', quoteId);
  if (
    latest?.id !== quoteId ||
    latest.revision !== quote.revision ||
    latest.data.customerId !== id
  )
    throw new Error('The quotation changed during selection.');
  return { quote, customer };
}

// A later price revision may still open the pinned project. Reassigning the
// quotation to another customer or changing the work type breaks that link.
export async function checkProjectLink(
  store: Pick<ScopedWorkspaceStore, 'getDraft'>,
  quoteId: string,
  customerId: unknown,
  mode: unknown,
  requireProject: boolean,
) {
  if (
    !projectQuotationId('project-' + quoteId) ||
    typeof customerId !== 'string' ||
    !customerId.trim() ||
    (mode !== 'construction' && mode !== 'interior')
  )
    return false;
  const [quote, project] = await Promise.all([
    store.getDraft('quotations', quoteId),
    store.getDraft('projects', 'project-' + quoteId),
  ]);
  if (
    !quote ||
    quote.id !== quoteId ||
    quote.data.customerId !== customerId ||
    quote.data.mode !== mode
  )
    return false;
  if (!project) return !requireProject;
  return (
    project.id === 'project-' + quoteId &&
    project.data.quotationId === quoteId &&
    project.data.customerId === customerId &&
    project.data.project_type === mode
  );
}

export async function selectedCustomer(
  store: SourceReader,
  listed: Customer,
  current: () => boolean,
) {
  const before = customerLink(listed);
  if (!current()) throw Error('Customer selection expired.');
  const draft = await store.getDraft('customers', listed.id);
  if (!current()) throw Error('Customer selection expired.');
  const latest = draft ?? (await store.get('customers', listed.id));
  if (!current() || !latest) throw Error('Customer unavailable.');
  const link = customerLink(latest);
  if (
    latest.module !== 'customers' ||
    latest.data.phone !== listed.data.phone ||
    Object.keys(link).some((key) => link[key] !== before[key])
  )
    throw Error('Customer changed during selection.');
  return link;
}
