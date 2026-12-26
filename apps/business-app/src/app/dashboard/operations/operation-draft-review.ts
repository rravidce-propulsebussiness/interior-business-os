import type { OperationDraftView } from '../phone-editor';

export type OperationReviewBinding = {
  scope: string;
  version: number;
  acknowledged: string | null;
  failed: boolean;
  submitting: boolean;
  pendingWrites: number;
  session: { readonly view: OperationDraftView };
};

type ReviewContext = {
  local: boolean;
  editable: boolean;
  scope: string | null;
  originalScope: string | null;
  version: number;
  formKey: string;
  binding: OperationReviewBinding | null;
};

function durableCopy(context: ReviewContext): OperationReviewBinding | null {
  const entry = context.binding;
  return context.local &&
    context.editable &&
    entry &&
    !entry.failed &&
    !entry.submitting &&
    entry.pendingWrites === 0 &&
    entry.acknowledged !== null &&
    entry.acknowledged === context.formKey
    ? entry
    : null;
}

/** Reopening must not discard a visible value that storage has not confirmed. */
export function canReviewCurrentOperation(context: ReviewContext): boolean {
  const entry = durableCopy(context);
  return Boolean(
    entry &&
    context.scope !== null &&
    context.originalScope !== null &&
    context.scope !== context.originalScope &&
    entry.scope === context.originalScope &&
    context.version >= entry.version &&
    entry.session.view.status === 'draft',
  );
}

/** A freshly opened current form may archive only the native-reviewed copy. */
export function canStartFreshOperation(context: ReviewContext): boolean {
  const entry = durableCopy(context);
  return Boolean(
    entry &&
    context.scope !== null &&
    context.scope === context.originalScope &&
    entry.scope === context.scope &&
    entry.version === context.version &&
    entry.session.view.canStartFresh === true &&
    entry.session.view.status === 'draft' &&
    entry.session.view.values !== null &&
    entry.session.view.version < context.version &&
    entry.session.view.currentVersion === context.version,
  );
}
