import {
  settingsTarget,
  settingsForms,
  settingsOrg,
  settingsSubmission,
  settingsCommand,
  settingsDatabaseReceipt,
} from './settings/company-settings.test-fixtures';
import {
  target as materialTarget,
  form as materialForm,
  projectId,
  materialId,
  submissionId,
  receipt as materialReceipt,
} from './projects/project-material-transition.test-fixtures';
import {
  input,
  cashInput,
  receipt as permissionReceipt,
  cashReceipt,
} from './projects/project-procurement.test-fixtures';
import type {
  ProtectedOriginalView,
  ProtectedOriginalHistoryItem,
} from './protected-original-model';
export const originalMenu = 'a'.repeat(64);
export const originalToken = 'b'.repeat(64);
export const archiveId = 'c'.repeat(64);
export const fixtureKinds = [
  'company',
  'branding',
  'material',
  'permission',
  'cash',
] as const;
export type FixtureKind = (typeof fixtureKinds)[number];
export const attachment = () => ({
  key: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  name: '  Original image.png',
  mime: 'image/png' as const,
  byteSize: 128,
  sha256: 'e'.repeat(64),
  bytes: 64,
  complete: false,
  preparedHash: null,
});
export function originalView(
  kind: FixtureKind = 'company',
): ProtectedOriginalView {
  const base = {
    supported: true as const,
    token: originalToken,
    status: 'draft' as const,
    readOnly: true as const,
    canSave: false as const,
    canSubmit: false as const,
    canCancel: false as const,
    canCheckReceipt: false,
    hasHistory: true,
    message: 'Saved under an earlier workspace.',
    submissionId: null,
    receipt: null,
  };
  if (kind === 'company' || kind === 'branding')
    return {
      ...base,
      ref: {
        family: 'company_settings',
        sourceMenu: originalMenu,
        organizationId: settingsOrg,
        key: kind,
      },
      target: settingsTarget(kind),
      values: structuredClone(settingsForms[kind]),
      attachments: kind === 'branding' ? { logoDataUri: attachment() } : {},
    };
  if (kind === 'material')
    return {
      ...base,
      ref: {
        family: 'material_transition',
        sourceMenu: originalMenu,
        projectId,
        materialId,
      },
      target: structuredClone(materialTarget),
      values: materialForm(),
      attachments: null,
    };
  const command = kind === 'permission' ? input : cashInput;
  return {
    ...base,
    ref: {
      family: 'project_procurement',
      sourceMenu: originalMenu,
      operation: command.operation,
      projectId: command.projectId,
      recordId:
        kind === 'permission' ? command.projectId : cashReceipt.materialId,
    },
    target: structuredClone(command.target),
    values: structuredClone(command.values),
    attachments: null,
  };
}
export function originalDone(
  kind: FixtureKind = 'company',
): ProtectedOriginalView {
  const value = originalView(kind);
  value.status = 'done';
  if (kind === 'company' || kind === 'branding') {
    value.submissionId = settingsSubmission;
    value.attachments = {};
    value.receipt = {
      ...settingsCommand(kind),
      ok: true,
      submissionId: settingsSubmission,
      result: settingsDatabaseReceipt(kind).result,
    };
  } else {
    value.submissionId =
      kind === 'material' ? submissionId : cashReceipt.submissionId;
    value.receipt = structuredClone(
      kind === 'material'
        ? materialReceipt()
        : kind === 'permission'
          ? permissionReceipt
          : cashReceipt,
    );
  }
  return value;
}
export function originalReview(
  kind: FixtureKind = 'company',
): ProtectedOriginalView {
  return {
    ...originalDone(kind),
    status: 'review',
    receipt: null,
    canCheckReceipt: true,
  };
}
export function archive(value = originalDone()): ProtectedOriginalHistoryItem {
  if (!value.target || !value.values)
    throw Error('A history fixture needs its original');
  return {
    id: archiveId,
    status: value.status === 'done' ? 'done' : 'draft',
    target: value.target,
    values: value.values,
    attachments: value.attachments,
    submissionId: value.submissionId,
    receipt: value.receipt,
  };
}
export function listReply(
  view = originalView(),
  nextCursor: string | null = null,
) {
  return {
    supported: true,
    saved: {
      items: [
        {
          ref: view.ref,
          title: 'Protected ' + view.ref.family,
          status: view.status,
          hasHistory: view.hasHistory,
        },
      ],
      nextCursor,
    },
  };
}
export function historyReply(
  view = originalView(),
  items = [archive(originalDone())],
  nextCursor: string | null = null,
) {
  return { supported: true, ref: view.ref, history: { items, nextCursor } };
}
