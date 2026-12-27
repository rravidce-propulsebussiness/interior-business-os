import { z } from 'zod';
import { retainedRawString } from '../../../lib/retained-raw-text';
import {
  PROJECT_GATE_KINDS,
  projectGateDescriptionLength,
  projectGateInputFits,
  type ProjectGateAccess,
  type ProjectGateForm,
} from './project-gate-types';

const formSchema = z
  .object({
    kind: z.union([z.enum(PROJECT_GATE_KINDS), z.literal('')]),
    description: retainedRawString(16000),
    notes: retainedRawString(16000),
  })
  .strict();
export const projectGateAccessSchema = z
  .object({
    schemaVersion: z.literal(1),
    complete: z.boolean(),
    submit: z.boolean(),
  })
  .strict();

export const newProjectGateForm = (): ProjectGateForm => ({
  kind: 'labour',
  description: '',
  notes: '',
});

/** Raw-save acknowledgements can narrow delivery admission. Only an explicit
 * reviewed open or next-entry acknowledgement may establish it anew. */
export const retainProjectGateSubmitHold = (
  previous: boolean,
  admitted: boolean,
) => previous === true && admitted === true;

export function decodeProjectGateForm(value: unknown): ProjectGateForm {
  const parsed = formSchema.safeParse(value);
  if (!parsed.success)
    throw Error(
      'These saved entry values need review. Their original copy remains on this phone.',
    );
  return parsed.data;
}

/** Validation never normalizes the separately retained raw values. */
export function validateProjectGateSubmission(value: unknown): ProjectGateForm {
  const form = decodeProjectGateForm(value);
  if (
    !PROJECT_GATE_KINDS.some((kind) => kind === form.kind) ||
    projectGateDescriptionLength(form.description) < 3
  )
    throw Error(
      'Choose an entry type and enter at least 3 characters of description.',
    );
  if (
    projectGateDescriptionLength(form.description) > 1500 ||
    Array.from(form.notes).length > 3000
  )
    throw Error(
      'Use at most 1,500 characters for the description and 3,000 for notes. The saved draft stays on this phone.',
    );
  if (!projectGateInputFits(form))
    throw Error(
      'This entry is too large or contains unsupported text. Review its description or notes; the saved draft stays on this phone.',
    );
  return form;
}

export type ProjectGateSelection = {
  projectId: string;
  organizationId: string;
  submit: boolean;
  scope: string;
};
export type ProjectGateActivation = ProjectGateSelection & {
  seed: ProjectGateForm;
};

/** A generic project grant cannot authorize a new gate entry. */
export function projectGateSelection({
  projectId,
  organizationId,
  access,
}: {
  projectId: string;
  organizationId: string;
  access?: ProjectGateAccess | null | undefined;
}): ProjectGateSelection | null {
  const grant = projectGateAccessSchema.safeParse(access);
  if (
    !z.uuid().safeParse(projectId).success ||
    !z.uuid().safeParse(organizationId).success ||
    !grant.success ||
    !grant.data.complete
  )
    return null;
  return {
    projectId,
    organizationId,
    submit: grant.data.submit,
    scope: JSON.stringify([organizationId, projectId, grant.data]),
  };
}

export type ProjectGateReview = {
  draftId: string | null;
  scope: string;
  projectId: string;
  organizationId: string;
  acknowledged: string | null;
  pristine: string | null;
  failed: boolean;
  busy: boolean;
  pendingWrites: number;
  held: boolean;
  view: {
    projectId: string;
    draftId: string | null;
    status: 'draft' | 'pending' | 'sending' | 'review' | 'done';
    conflict: boolean;
    canStartAnother: boolean;
    canSaveDraft: boolean;
    canSubmit: boolean;
    canWriteNext: boolean;
  };
};

function durableGateCopy(
  entry: ProjectGateReview | null,
  selection: ProjectGateSelection | null,
  formKey: string,
): entry is ProjectGateReview {
  return Boolean(
    entry &&
    selection &&
    entry.projectId === selection.projectId &&
    entry.organizationId === selection.organizationId &&
    entry.view.projectId === selection.projectId &&
    !entry.failed &&
    !entry.busy &&
    entry.pendingWrites === 0 &&
    (entry.acknowledged === formKey ||
      (entry.acknowledged === null &&
        entry.pristine === formKey &&
        entry.view.status === 'draft')),
  );
}

export function canReviewProjectGate(
  entry: ProjectGateReview | null,
  selection: ProjectGateSelection | null,
  formKey: string,
): boolean {
  return (
    durableGateCopy(entry, selection, formKey) &&
    (entry.scope !== selection?.scope ||
      entry.held ||
      entry.view.conflict ||
      !entry.view.canSubmit ||
      entry.view.status !== 'draft')
  );
}

/** A descriptor can overtake the first locked read without losing a pristine
 * form's explicit review path. Failed or edited forms cannot use this path. */
export function canReviewUnopenedProjectGate(
  activation: ProjectGateActivation | null,
  selection: ProjectGateSelection | null,
  formKey: string,
): boolean {
  return Boolean(
    activation &&
    selection &&
    activation.scope !== selection.scope &&
    activation.projectId === selection.projectId &&
    activation.organizationId === selection.organizationId &&
    JSON.stringify(activation.seed) === formKey,
  );
}

export function canStartAnotherProjectGate(
  entry: ProjectGateReview | null,
  selection: ProjectGateSelection | null,
  formKey: string,
): boolean {
  return Boolean(
    durableGateCopy(entry, selection, formKey) &&
    selection?.submit &&
    entry.scope === selection.scope &&
    entry.acknowledged === formKey &&
    z.uuid().safeParse(entry.draftId).success &&
    entry.draftId === entry.view.draftId &&
    entry.view.status === 'done' &&
    !entry.view.conflict &&
    entry.view.canStartAnother === true,
  );
}

/** A new entry is a separate capture. It never acknowledges or replays the
 * immutable submitted copy that remains available in the saved-entry list. */
export function canWriteNextProjectGate(
  entry: ProjectGateReview | null,
  selection: ProjectGateSelection | null,
  formKey: string,
): boolean {
  return Boolean(
    durableGateCopy(entry, selection, formKey) &&
    selection?.submit &&
    entry.scope === selection.scope &&
    entry.acknowledged === formKey &&
    z.uuid().safeParse(entry.draftId).success &&
    entry.draftId === entry.view.draftId &&
    ['pending', 'sending', 'review', 'done'].includes(entry.view.status) &&
    !entry.view.conflict &&
    entry.view.canWriteNext === true,
  );
}
