import { reviewPaymentPlan } from './draft-payment-plan.ts';
import { projectQuotationId } from './project-source.ts';
import { WorkspaceDraftConflictError } from './workspace-projection.ts';
import type { ScopedWorkspaceStore } from './workspace-types.ts';

type Source = Pick<
  ScopedWorkspaceStore,
  'mode' | 'getDraft' | 'getDraftState' | 'createDraftEditor'
>;
type StageTarget = Readonly<{
  projectId: string;
  customerId: string;
  quotationRevision: number;
  index: number;
  name: string;
}>;

export async function openProjectPaymentDraft(
  store: Source,
  current: () => boolean,
  target: StageTarget,
) {
  const { projectId, customerId, quotationRevision, index, name } = target;
  const quoteId = projectQuotationId(projectId);
  if (
    !quoteId ||
    !Number.isSafeInteger(index) ||
    index < 0 ||
    !Number.isSafeInteger(quotationRevision) ||
    quotationRevision < 1 ||
    store.mode !== 'fixture' ||
    !current()
  )
    throw new Error('Select a saved payment stage.');
  const project = await store.getDraft('projects', projectId);
  const data = project?.data;
  if (
    !current() ||
    project?.id !== projectId ||
    project.module !== 'projects' ||
    !data ||
    data.quotationId !== quoteId ||
    data.quotationRevision !== quotationRevision ||
    data.customerId !== customerId ||
    typeof data.customer !== 'string' ||
    !data.customer.trim()
  )
    throw new Error('The saved project or customer changed.');
  const plan = reviewPaymentPlan(
    data.paymentPlan,
    String(data.estimateBeforeTax),
  );
  if (!name || plan.stages[index]?.name !== name)
    throw new Error('The saved payment stage changed.');
  const id = `financial-${projectId}-stage-${quotationRevision}-${index + 1}`;
  const source = {
    projectId,
    customerId,
    quotationRevision,
    paymentStage: name,
  };
  const verifyDraft = (draft: Awaited<ReturnType<Source['getDraft']>>) => {
    if (
      !current() ||
      draft?.id !== id ||
      draft.module !== 'payments' ||
      Object.entries(source).some(([key, value]) => draft.data[key] !== value)
    )
      throw new Error('The linked payment draft is unavailable.');
    return id;
  };
  const existing = await store.getDraftState('payments', id);
  if (!current()) throw new Error('Workspace access changed.');
  if (existing.draft) return verifyDraft(existing.draft);
  const editor = store.createDraftEditor('payments', id, existing.revision);
  try {
    return verifyDraft(
      await editor.save({
        ...source,
        document_number: name,
        partyName: data.customer,
        description: `Project payment for ${name}`,
        direction: 'Incoming',
      }),
    );
  } catch (error) {
    // These initial values came from the saved project. The editor has no new input to recover.
    if (current()) await editor.discard();
    if (!(error instanceof WorkspaceDraftConflictError) || !current())
      throw error;
    return verifyDraft(await store.getDraft('payments', id));
  } finally {
    editor.close();
  }
}
