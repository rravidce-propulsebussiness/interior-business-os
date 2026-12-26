import { z } from 'zod';
import {
  projectMaterialTransitionAccessSchema,
  projectMaterialTransitionSourceSchema,
  projectMaterialTransitionTargetSchema,
  projectMaterialTransitionPolicySchema,
  projectMaterialTransitionFormSchema,
  projectMaterialTransitionOriginalSchema,
  validateProjectMaterialTransitionSubmission,
} from './project-material-transition-schema';
import {
  PROJECT_MATERIAL_TRANSITION_FIELDS,
  PROJECT_MATERIAL_TRANSITION_MAX_SOURCES,
  type ProjectMaterialTransitionAccess,
  type ProjectMaterialTransitionAction,
  type ProjectMaterialTransitionCommand,
  type ProjectMaterialTransitionForm,
  type ProjectMaterialTransitionPolicy,
  type ProjectMaterialTransitionReceipt,
  type ProjectMaterialTransitionSource,
  type ProjectMaterialTransitionTarget,
} from './project-material-transition-types';
export type ProjectMaterialTransitionIndex = {
  projectId: string;
  organizationId: string;
  access: ProjectMaterialTransitionAccess | null;
  sources: ReadonlyMap<string, ProjectMaterialTransitionSource>;
  policy: ProjectMaterialTransitionPolicy | null;
  message: string;
};
export type ProjectMaterialTransitionSelection = {
  projectId: string;
  materialId: string;
  target: ProjectMaterialTransitionTarget;
  actions: ProjectMaterialTransitionAction[];
  blockers: string[];
  currentValues: ProjectMaterialTransitionForm;
  policy: ProjectMaterialTransitionPolicy;
  submit: boolean;
  scope: string;
};
export type ProjectMaterialTransitionView = {
  supported: true;
  projectId: string;
  materialId: string;
  target: ProjectMaterialTransitionTarget;
  currentTarget: ProjectMaterialTransitionTarget | null;
  policy: ProjectMaterialTransitionPolicy | null;
  token: string;
  values: ProjectMaterialTransitionForm | null;
  currentValues: ProjectMaterialTransitionForm;
  actions: ProjectMaterialTransitionAction[];
  status: 'draft' | 'pending' | 'sending' | 'review' | 'done';
  conflict: boolean;
  message: string;
  canSave: boolean;
  canSubmit: boolean;
  canStartCurrent: boolean;
  canStartFresh: boolean;
  submissionId: string | null;
  receipt: ProjectMaterialTransitionReceipt | null;
};
export function projectMaterialTransitionIndex({
  projectId,
  organizationId,
  access,
  sources,
  policy,
  reason,
}: {
  projectId: string;
  organizationId: string;
  access?: ProjectMaterialTransitionAccess | undefined;
  sources?: readonly ProjectMaterialTransitionSource[] | undefined;
  policy?: ProjectMaterialTransitionPolicy | null | undefined;
  reason?: string | null | undefined;
}): ProjectMaterialTransitionIndex {
  const unavailable = (message: string): ProjectMaterialTransitionIndex => ({
    projectId,
    organizationId,
    access: null,
    sources: new Map(),
    policy: null,
    message,
  });
  if (
    !z.uuid().safeParse(projectId).success ||
    !z.uuid().safeParse(organizationId).success
  )
    return unavailable(
      'Reopen this exact project before reviewing material commands.',
    );
  const grant = projectMaterialTransitionAccessSchema.safeParse(access),
    items = z
      .array(projectMaterialTransitionSourceSchema)
      .max(PROJECT_MATERIAL_TRANSITION_MAX_SOURCES)
      .safeParse(sources),
    dates = projectMaterialTransitionPolicySchema.safeParse(policy);
  if (
    !grant.success ||
    !grant.data.complete ||
    !items.success ||
    !dates.success ||
    new Set(items.data.map((m) => m.materialId)).size !== items.data.length ||
    (!grant.data.submit && items.data.length > 0) ||
    (reason !== undefined && reason !== null)
  )
    return unavailable(
      typeof reason === 'string' && reason.length > 0 && reason.length <= 1000
        ? reason
        : 'Sync the complete current material register and delivery policy before reviewing a command.',
    );
  return {
    projectId,
    organizationId,
    access: grant.data,
    sources: new Map(items.data.map((m) => [m.materialId, m])),
    policy: dates.data,
    message: '',
  };
}
export function sameProjectMaterialTransitionTarget(
  a: ProjectMaterialTransitionTarget,
  b: ProjectMaterialTransitionTarget,
): boolean {
  const x = projectMaterialTransitionTargetSchema.safeParse(a),
    y = projectMaterialTransitionTargetSchema.safeParse(b);
  return (
    x.success && y.success && JSON.stringify(x.data) === JSON.stringify(y.data)
  );
}
export function sameProjectMaterialTransitionForm(
  a: ProjectMaterialTransitionForm,
  b: ProjectMaterialTransitionForm,
): boolean {
  return PROJECT_MATERIAL_TRANSITION_FIELDS.every((k) => a[k] === b[k]);
}
export function sameProjectMaterialTransitionPolicy(
  a: ProjectMaterialTransitionPolicy | null,
  b: ProjectMaterialTransitionPolicy | null,
): boolean {
  return a === null || b === null
    ? a === b
    : a.today === b.today && a.minDate === b.minDate && a.maxDate === b.maxDate;
}
export function selectProjectMaterialTransition(
  index: ProjectMaterialTransitionIndex | null,
  projectId: string,
  materialId: string,
): ProjectMaterialTransitionSelection | null {
  if (
    index?.projectId !== projectId ||
    !index.access?.complete ||
    !index.policy
  )
    return null;
  const source = index.sources.get(materialId);
  if (!source) return null;
  const { actions, blockers, currentValues, ...target } = source;
  return {
    projectId,
    materialId,
    target,
    actions,
    blockers,
    currentValues,
    policy: index.policy,
    submit: index.access.submit && actions.length > 0,
    scope: JSON.stringify([
      index.organizationId,
      projectId,
      target,
      actions,
      currentValues,
      index.access.submit,
    ]),
  };
}
export function canEditProjectMaterialTransition(
  view: ProjectMaterialTransitionView | null,
  selection: ProjectMaterialTransitionSelection | null,
): boolean {
  return !!(
    view &&
    selection?.submit &&
    view.canSave &&
    !view.conflict &&
    view.status === 'draft' &&
    view.projectId === selection.projectId &&
    view.materialId === selection.materialId &&
    view.currentTarget &&
    sameProjectMaterialTransitionTarget(view.target, selection.target) &&
    sameProjectMaterialTransitionTarget(view.currentTarget, selection.target) &&
    sameProjectMaterialTransitionForm(
      view.currentValues,
      selection.currentValues,
    )
  );
}
export function projectMaterialTransitionOriginal(
  projectId: string,
  target: ProjectMaterialTransitionTarget,
  values: ProjectMaterialTransitionForm,
): ProjectMaterialTransitionCommand | null {
  const parsed = projectMaterialTransitionOriginalSchema.safeParse({
    operation: 'material_transition',
    projectId,
    target,
    values,
  });
  return parsed.success ? parsed.data : null;
}
export function projectMaterialTransitionCommand(
  projectId: string,
  target: ProjectMaterialTransitionTarget,
  values: ProjectMaterialTransitionForm,
  policy?: ProjectMaterialTransitionPolicy | null,
): ProjectMaterialTransitionCommand | null {
  try {
    return validateProjectMaterialTransitionSubmission(
      projectId,
      target,
      projectMaterialTransitionFormSchema.parse(values),
      policy,
    );
  } catch {
    return null;
  }
}
export function canSubmitProjectMaterialTransition(
  view: ProjectMaterialTransitionView | null,
  selection: ProjectMaterialTransitionSelection | null,
  form: ProjectMaterialTransitionForm,
): boolean {
  return !!(
    view?.canSubmit &&
    selection &&
    canEditProjectMaterialTransition(view, selection) &&
    view.values &&
    sameProjectMaterialTransitionForm(view.values, form) &&
    form.action &&
    view.actions.includes(form.action) &&
    selection.actions.includes(form.action) &&
    sameProjectMaterialTransitionPolicy(view.policy, selection.policy) &&
    projectMaterialTransitionCommand(
      view.projectId,
      view.target,
      form,
      selection.policy,
    )
  );
}
