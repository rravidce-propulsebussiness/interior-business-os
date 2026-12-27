import { z } from 'zod';
import {
  projectMaterialOrderPermissionAccessSchema,
  projectMaterialOrderPermissionTargetSchema,
  projectMaterialOrderPermissionFormSchema,
  projectMaterialOrderPermissionMemberSchema,
  projectMaterialOrderPermissionSourceSchema,
  validateProjectMaterialOrderPermissionSubmission,
  newProjectMaterialOrderPermissionForm,
  projectMaterialOrderPermissionReceiptMatches,
} from './project-material-order-permission-schema';
import {
  projectMaterialCashAccessSchema,
  projectMaterialCashTargetSchema,
  projectMaterialCashFormSchema,
  projectMaterialCashOriginalSchema,
  projectMaterialCashSourceSchema,
  projectMaterialCashPolicySchema,
  validateProjectMaterialCashSubmission,
  newProjectMaterialCashForm,
  projectMaterialCashReceiptMatches,
} from './project-material-cash-schema';
import type {
  ProjectMaterialOrderPermissionAccess,
  ProjectMaterialOrderPermissionTarget,
  ProjectMaterialOrderPermissionForm,
  ProjectMaterialOrderPermissionSource,
  ProjectMaterialOrderPermissionMember,
  ProjectMaterialOrderPermissionReceipt,
} from './project-material-order-permission-types';
import type {
  ProjectMaterialCashAccess,
  ProjectMaterialCashTarget,
  ProjectMaterialCashForm,
  ProjectMaterialCashSource,
  ProjectMaterialCashPolicy,
  ProjectMaterialCashReceipt,
} from './project-material-cash-types';
export type ProjectProcurementOperation =
  'material_order_permission' | 'material_homeowner_cash';
export type ProjectProcurementTarget =
  ProjectMaterialOrderPermissionTarget | ProjectMaterialCashTarget;
export type ProjectProcurementForm =
  ProjectMaterialOrderPermissionForm | ProjectMaterialCashForm;
export type ProjectProcurementReceipt =
  ProjectMaterialOrderPermissionReceipt | ProjectMaterialCashReceipt;
export type ProjectProcurementIdentity = {
  operation: ProjectProcurementOperation;
  projectId: string;
  recordId: string;
};
export type ProjectProcurementView = ProjectProcurementIdentity & {
  supported: true;
  token: string;
  target: ProjectProcurementTarget;
  currentTarget: ProjectProcurementTarget | null;
  values: ProjectProcurementForm | null;
  currentValues: ProjectProcurementForm;
  members: ProjectMaterialOrderPermissionMember[];
  policy: ProjectMaterialCashPolicy | null;
  status: 'draft' | 'pending' | 'sending' | 'review' | 'done';
  conflict: boolean;
  message: string;
  canSave: boolean;
  canSubmit: boolean;
  canStartCurrent: boolean;
  canStartFresh: boolean;
  submissionId: string | null;
  receipt: ProjectProcurementReceipt | null;
};
export type ProjectProcurementProviderProps = {
  projectId: string;
  organizationId: string;
  materialOrderPermissionAccess?:
    ProjectMaterialOrderPermissionAccess | undefined;
  materialOrderPermissionSource?:
    ProjectMaterialOrderPermissionSource | null | undefined;
  materialOrderPermissionMembers?:
    readonly ProjectMaterialOrderPermissionMember[] | undefined;
  materialOrderPermissionReason?: string | null | undefined;
  materialCashAccess?: ProjectMaterialCashAccess | undefined;
  materialCashSources?: readonly ProjectMaterialCashSource[] | undefined;
  materialCashPolicy?: ProjectMaterialCashPolicy | null | undefined;
  materialCashReason?: string | null | undefined;
};
export type ProjectProcurementSelection = ProjectProcurementIdentity & {
  target: ProjectProcurementTarget;
  currentValues: ProjectProcurementForm;
  members: ProjectMaterialOrderPermissionMember[];
  policy: ProjectMaterialCashPolicy | null;
  blockers: string[];
  submit: boolean;
  scope: string;
};
export type ProjectProcurementIndex = {
  projectId: string;
  organizationId: string;
  selections: ReadonlyMap<string, ProjectProcurementSelection>;
  messages: Record<ProjectProcurementOperation, string>;
};
export function projectProcurementKey(identity: ProjectProcurementIdentity) {
  return [identity.operation, identity.projectId, identity.recordId].join(':');
}
export function projectProcurementTitle(
  operation: ProjectProcurementOperation,
) {
  return operation === 'material_order_permission'
    ? 'Material ordering permission'
    : 'Homeowner cash paid to supplier';
}
export function parseProjectProcurementTarget(
  operation: ProjectProcurementOperation,
  target: unknown,
): ProjectProcurementTarget {
  return operation === 'material_order_permission'
    ? projectMaterialOrderPermissionTargetSchema.parse(target)
    : projectMaterialCashTargetSchema.parse(target);
}
export function parseProjectProcurementForm(
  operation: ProjectProcurementOperation,
  values: unknown,
): ProjectProcurementForm {
  return operation === 'material_order_permission'
    ? projectMaterialOrderPermissionFormSchema.parse(values)
    : projectMaterialCashFormSchema.parse(values);
}
export function newProjectProcurementForm(
  operation: ProjectProcurementOperation,
): ProjectProcurementForm {
  return operation === 'material_order_permission'
    ? newProjectMaterialOrderPermissionForm()
    : newProjectMaterialCashForm();
}
export function sameProjectProcurementTarget(
  operation: ProjectProcurementOperation,
  a: ProjectProcurementTarget,
  b: ProjectProcurementTarget,
): boolean {
  try {
    return (
      JSON.stringify(parseProjectProcurementTarget(operation, a)) ===
      JSON.stringify(parseProjectProcurementTarget(operation, b))
    );
  } catch {
    return false;
  }
}
export function sameProjectProcurementForm(
  operation: ProjectProcurementOperation,
  a: ProjectProcurementForm,
  b: ProjectProcurementForm,
): boolean {
  try {
    return (
      JSON.stringify(parseProjectProcurementForm(operation, a)) ===
      JSON.stringify(parseProjectProcurementForm(operation, b))
    );
  } catch {
    return false;
  }
}
export function sameProjectProcurementMembers(
  a: readonly ProjectMaterialOrderPermissionMember[],
  b: readonly ProjectMaterialOrderPermissionMember[],
): boolean {
  const sorted = (members: readonly ProjectMaterialOrderPermissionMember[]) =>
    [...members]
      .sort((x, y) => x.userId.localeCompare(y.userId))
      .map(({ userId, label, role, canOrder }) => ({
        userId,
        label,
        role,
        canOrder,
      }));
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}
export function sameProjectProcurementPolicy(
  a: ProjectMaterialCashPolicy | null,
  b: ProjectMaterialCashPolicy | null,
): boolean {
  return a === null || b === null
    ? a === b
    : a.today === b.today && a.maxDate === b.maxDate;
}
export function projectProcurementOriginal(
  identity: ProjectProcurementIdentity,
  target: ProjectProcurementTarget,
  values: ProjectProcurementForm,
) {
  if (identity.operation === 'material_order_permission')
    return projectProcurementCommand(identity, target, values);
  const parsed = projectMaterialCashOriginalSchema.safeParse({
    operation: identity.operation,
    projectId: identity.projectId,
    target,
    values,
  });
  return parsed.success && parsed.data.target.materialId === identity.recordId
    ? parsed.data
    : null;
}
export function projectProcurementCommand(
  identity: ProjectProcurementIdentity,
  target: ProjectProcurementTarget,
  values: ProjectProcurementForm,
  authority?: {
    members: readonly ProjectMaterialOrderPermissionMember[];
    policy: ProjectMaterialCashPolicy | null;
  },
) {
  try {
    if (identity.operation === 'material_order_permission') {
      if (identity.recordId !== identity.projectId) return null;
      return validateProjectMaterialOrderPermissionSubmission(
        identity.projectId,
        projectMaterialOrderPermissionTargetSchema.parse(target),
        projectMaterialOrderPermissionFormSchema.parse(values),
        authority?.members,
      );
    }
    const cashTarget = projectMaterialCashTargetSchema.parse(target);
    if (cashTarget.materialId !== identity.recordId) return null;
    return validateProjectMaterialCashSubmission(
      identity.projectId,
      cashTarget,
      projectMaterialCashFormSchema.parse(values),
      authority?.policy,
    );
  } catch {
    return null;
  }
}
/** Receipt recovery deliberately validates exact immutable values without today's policy. */
export function projectProcurementReceiptMatches(
  receipt: unknown,
  identity: ProjectProcurementIdentity,
  target: ProjectProcurementTarget,
  values: ProjectProcurementForm,
  submissionId: string,
): boolean {
  const command = projectProcurementOriginal(identity, target, values);
  return (
    !!command &&
    (command.operation === 'material_order_permission'
      ? projectMaterialOrderPermissionReceiptMatches(
          receipt,
          command,
          submissionId,
        )
      : projectMaterialCashReceiptMatches(receipt, command, submissionId))
  );
}
export function projectProcurementIndex(
  props: ProjectProcurementProviderProps,
): ProjectProcurementIndex {
  const { projectId, organizationId } = props;
  const selections = new Map<string, ProjectProcurementSelection>();
  const messages = {
    material_order_permission:
      'Sync current ordering permission and the complete eligible project team before editing.',
    material_homeowner_cash:
      'Sync current unpaid materials, supplier confirmation and cash date policy before editing.',
  };
  const index = { projectId, organizationId, selections, messages };
  if (
    !z.uuid().safeParse(projectId).success ||
    !z.uuid().safeParse(organizationId).success
  )
    return index;
  const add = (
    operation: ProjectProcurementOperation,
    recordId: string,
    target: ProjectProcurementTarget,
    currentValues: ProjectProcurementForm,
    members: ProjectMaterialOrderPermissionMember[],
    policy: ProjectMaterialCashPolicy | null,
    submit: boolean,
    blockers: string[],
  ) => {
    const identity = { operation, projectId, recordId };
    selections.set(projectProcurementKey(identity), {
      ...identity,
      target,
      currentValues,
      members,
      policy,
      submit,
      blockers,
      scope: JSON.stringify([
        organizationId,
        identity,
        target,
        currentValues,
        members,
        submit,
      ]),
    });
  };
  const access = projectMaterialOrderPermissionAccessSchema.safeParse(
      props.materialOrderPermissionAccess,
    ),
    source = projectMaterialOrderPermissionSourceSchema
      .nullable()
      .safeParse(props.materialOrderPermissionSource),
    members = z
      .array(projectMaterialOrderPermissionMemberSchema)
      .max(250)
      .safeParse(props.materialOrderPermissionMembers);
  if (
    access.success &&
    access.data.complete &&
    source.success &&
    members.success &&
    new Set(members.data.map((m) => m.userId)).size === members.data.length &&
    (props.materialOrderPermissionReason === undefined ||
      props.materialOrderPermissionReason === null) &&
    (access.data.submit
      ? source.data !== null
      : source.data === null && members.data.length === 0) &&
    (!source.data?.submit || members.data.length > 0)
  ) {
    messages.material_order_permission = '';
    if (source.data) {
      const { submit, blockers, currentValues, ...target } = source.data;
      add(
        'material_order_permission',
        projectId,
        target,
        currentValues,
        members.data.sort((a, b) => a.userId.localeCompare(b.userId)),
        null,
        access.data.submit && submit,
        blockers,
      );
    }
  } else if (
    typeof props.materialOrderPermissionReason === 'string' &&
    props.materialOrderPermissionReason.length <= 1000
  )
    messages.material_order_permission = props.materialOrderPermissionReason;
  const cashAccess = projectMaterialCashAccessSchema.safeParse(
      props.materialCashAccess,
    ),
    cash = z
      .array(projectMaterialCashSourceSchema)
      .max(250)
      .safeParse(props.materialCashSources),
    policy = projectMaterialCashPolicySchema.safeParse(
      props.materialCashPolicy,
    );
  if (
    cashAccess.success &&
    cashAccess.data.complete &&
    cash.success &&
    policy.success &&
    new Set(cash.data.map((s) => s.materialId)).size === cash.data.length &&
    (cashAccess.data.submit || cash.data.length === 0) &&
    (props.materialCashReason === undefined ||
      props.materialCashReason === null)
  ) {
    messages.material_homeowner_cash = '';
    for (const source of cash.data) {
      const { submit, blockers, currentValues, ...target } = source;
      add(
        'material_homeowner_cash',
        target.materialId,
        target,
        currentValues,
        [],
        policy.data,
        cashAccess.data.submit && submit,
        blockers,
      );
    }
  } else if (
    typeof props.materialCashReason === 'string' &&
    props.materialCashReason.length <= 1000
  )
    messages.material_homeowner_cash = props.materialCashReason;
  return index;
}
export function selectProjectProcurement(
  index: ProjectProcurementIndex | null,
  identity: ProjectProcurementIdentity,
): ProjectProcurementSelection | null {
  if (index?.projectId !== identity.projectId) return null;
  return index.selections.get(projectProcurementKey(identity)) ?? null;
}
export function sameProjectProcurementCurrent(
  view: ProjectProcurementView,
  selection: ProjectProcurementSelection,
): boolean {
  return (
    !!view.currentTarget &&
    sameProjectProcurementTarget(
      view.operation,
      view.currentTarget,
      selection.target,
    ) &&
    sameProjectProcurementForm(
      view.operation,
      view.currentValues,
      selection.currentValues,
    ) &&
    sameProjectProcurementMembers(view.members, selection.members)
  );
}
export function canEditProjectProcurement(
  view: ProjectProcurementView | null,
  selection: ProjectProcurementSelection | null,
): boolean {
  return !!(
    view &&
    selection?.submit &&
    view.canSave &&
    !view.conflict &&
    view.status === 'draft' &&
    projectProcurementKey(view) === projectProcurementKey(selection) &&
    sameProjectProcurementTarget(
      view.operation,
      view.target,
      selection.target,
    ) &&
    sameProjectProcurementCurrent(view, selection)
  );
}
export function canSubmitProjectProcurement(
  view: ProjectProcurementView | null,
  selection: ProjectProcurementSelection | null,
  form: ProjectProcurementForm,
): boolean {
  return !!(
    view?.canSubmit &&
    selection &&
    canEditProjectProcurement(view, selection) &&
    view.values &&
    sameProjectProcurementForm(view.operation, view.values, form) &&
    sameProjectProcurementPolicy(view.policy, selection.policy) &&
    projectProcurementCommand(view, view.target, form, selection)
  );
}
