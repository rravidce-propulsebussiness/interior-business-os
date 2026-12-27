import { contactIssues } from './contact-review.ts';
import { WorkspaceDraftConflictError } from './workspace-projection.ts';
import type { ScopedWorkspaceStore } from './workspace-types.ts';

export async function prepareCustomerDraft(
  store: ScopedWorkspaceStore,
  leadId: string,
  assertCurrent: () => void,
) {
  const target = { id: leadId };
  if (
    store.mode !== 'fixture' ||
    !store.can('draft:read', 'customers', target) ||
    !store.can('draft:write', 'customers', target)
  )
    throw new Error('Customer drafts are unavailable in this workspace');

  // The module is part of the storage key. Reuse the lead ID in the
  // customer namespace to give each lead one stable draft destination.
  assertCurrent();
  const [customer, existing] = await Promise.all([
    store.getDraftState('customers', leadId),
    store.get('customers', leadId),
  ]);
  assertCurrent();
  if (existing) throw new Error('A customer already uses this record ID');
  if (customer.draft) {
    if (customer.draft.data.source_lead_id === leadId) return leadId;
    throw new Error('An unrelated draft already uses this record ID');
  }

  const lead =
    (await store.getDraft('leads', leadId)) ??
    (await store.get('leads', leadId));
  assertCurrent();
  const { name, phone } = lead?.data ?? {};
  const fields = { display_name: name, phone };
  if (Object.keys(contactIssues('customers', fields)).length)
    throw new Error('Save a lead name and check its phone number first');
  const editor = store.createDraftEditor(
    'customers',
    leadId,
    customer.revision,
  );
  try {
    await editor.save({
      display_name: typeof name === 'string' ? name : '',
      phone: typeof phone === 'string' ? phone : '',
      source_lead_id: leadId,
    });
  } catch (error) {
    // This attempt derives its input from a persisted lead. Discard its
    // unsaved editor state without deleting a draft saved by another tab.
    await editor.discard();
    if (!(error instanceof WorkspaceDraftConflictError)) throw error;
    assertCurrent();
    const winner = await store.getDraft('customers', leadId);
    if (winner?.data.source_lead_id !== leadId) throw error;
  } finally {
    editor.close();
  }
  assertCurrent();
  return leadId;
}
