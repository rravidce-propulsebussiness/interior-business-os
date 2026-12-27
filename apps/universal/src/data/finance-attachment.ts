import { documentFile } from './document-file.ts';
import { financeKind } from './finance-draft.ts';
import type { AttachmentOwner } from '../platform/attachment-metadata.ts';
import type { ScopedWorkspaceStore, WorkspaceData } from './workspace-types.ts';

export type FinanceAttachmentTarget = Readonly<{
  financeModule: string;
  financeDraftId: string;
}>;

export function financeAttachmentTarget(
  financeModule: string,
  financeDraftId: string,
): FinanceAttachmentTarget | null {
  return financeKind(financeModule) &&
    /^financial-[a-zA-Z0-9_-]{1,100}$/.test(financeDraftId)
    ? { financeModule, financeDraftId }
    : null;
}

export async function financeAttachmentFields(
  store: Pick<ScopedWorkspaceStore, 'mode' | 'getDraft'>,
  target: FinanceAttachmentTarget,
) {
  const { financeModule, financeDraftId } = target;
  if (
    store.mode !== 'fixture' ||
    !financeAttachmentTarget(financeModule, financeDraftId)
  )
    throw new Error('Select a local finance draft.');
  const draft = await store.getDraft(financeModule, financeDraftId);
  if (draft?.id !== financeDraftId || draft.module !== financeModule)
    throw new Error('Save the finance draft before attaching files.');
  return { financeModule, financeDraftId };
}

export function financeAttachment(
  row: { id: string; data: WorkspaceData },
  target: FinanceAttachmentTarget,
  owner: AttachmentOwner,
) {
  if (
    owner.mode !== 'fixture' ||
    row.data.financeModule !== target.financeModule ||
    row.data.financeDraftId !== target.financeDraftId
  )
    return null;
  return documentFile(row.data.attachment, row.id, owner);
}
