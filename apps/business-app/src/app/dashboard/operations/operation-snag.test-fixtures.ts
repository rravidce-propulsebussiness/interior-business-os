import { newOperationSnagForm } from './operation-snag-form';
import {
  operationSnagActionAllowed,
  operationSnagContextSchema,
  operationSnagSubmission,
  reviewOperationSnag,
} from './operation-snag-model';
import {
  OPERATION_SNAG_ACTIONS,
  OPERATION_SNAG_FIELD_POLICY,
  type OperationSnagAction,
  type OperationSnagContext,
  type OperationSnagForm,
  type OperationSnagIdentity,
  type OperationSnagReceipt,
  type OperationSnagRecord,
  type OperationSnagReferenceFragment,
  type OperationSnagStatus,
} from './operation-snag-types';
export const snagIds = {
  organization: '11111111-1111-4111-8111-111111111111',
  actor: '22222222-2222-4222-8222-222222222222',
  project: '33333333-3333-4333-8333-333333333333',
  record: '44444444-4444-4444-8444-444444444444',
  creation: '55555555-5555-4555-8555-555555555555',
  created: 'abababab-abab-4bab-8bab-abababababab',
  vendor: '66666666-6666-4666-8666-666666666666',
  peer: '77777777-7777-4777-8777-777777777777',
  submission: '88888888-8888-4888-8888-888888888888',
  area: '99999999-9999-4999-8999-999999999999',
} as const;
export const snagToken = (value: number = 1) =>
  `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:${value.toString(16).padStart(32, '0')}`;
export const snagWitness = (flag = false) => ({
  nonce: 'a'.repeat(64),
  inputsText: JSON.stringify({ post_handover: flag }),
});
export const snagCommitment = (flag = false) => ({
  version: 1 as const,
  sha256: flag
    ? '47743b709acd3cc4cf3090825a9bc9c04cfa649cb98187595be36441162a7c01'
    : 'e385a5c59379f2dbd06c955b4c4a5cad0147c7fd865ff9335cead556effc9fa3',
});
export function snagRecord(
  overrides: Partial<OperationSnagRecord> = {},
): OperationSnagRecord {
  return {
    id: snagIds.record,
    organization_id: snagIds.organization,
    project_id: snagIds.project,
    area_id: null,
    task_id: null,
    inspection_id: null,
    number: 'SNAG-0001',
    title: 'Door gap',
    description: 'Original detail',
    priority: 'medium',
    assigned_to: null,
    vendor_id: null,
    due_date: null,
    status: 'open',
    resolution: 'Original resolution',
    verification: 'Original verification',
    post_handover: false,
    version: 1,
    created_by: snagIds.actor,
    created_at: '2026-12-24T01:00:00+00:00',
    updated_at: '2026-12-24T01:00:00+00:00',
    ...overrides,
  };
}
export function snagFragment(
  kind: 'member' | 'vendor',
  record?: OperationSnagRecord,
): OperationSnagReferenceFragment {
  const id =
    kind === 'member'
      ? (record?.assigned_to ?? snagIds.actor)
      : (record?.vendor_id ?? snagIds.vendor);
  return {
    baseContext: snagToken(2),
    proof: {
      kind,
      id,
      version: kind === 'member' ? null : 1,
      context: snagToken(kind === 'member' ? 3 : 4),
      ...(record
        ? {
            origin: 'kept' as const,
            recordId: record.id,
            recordVersion: record.version,
          }
        : {
            origin: 'directory' as const,
            recordId: null,
            recordVersion: null,
          }),
    },
    eligible: true,
    body: {
      label: record
        ? null
        : kind === 'member'
          ? 'Current member'
          : 'Active vendor',
    },
  };
}
export function snagContext(
  overrides: Partial<OperationSnagRecord> = {},
  postHandover = false,
): OperationSnagContext {
  const record = snagRecord(overrides);
  const actions = OPERATION_SNAG_ACTIONS.filter((operation) =>
    operationSnagActionAllowed(record.status, operation),
  ).map((operation) => {
    const target = {
      snagId: record.id,
      version: record.version,
      context: snagToken(10 + OPERATION_SNAG_ACTIONS.indexOf(operation)),
      selection: null,
    };
    return operation === 'snag_assign'
      ? {
          operation,
          target,
          baseContext: snagToken(2),
          keptReferences: {
            member: record.assigned_to ? snagFragment('member', record) : null,
            vendor: record.vendor_id ? snagFragment('vendor', record) : null,
          },
        }
      : { operation, target };
  });
  return operationSnagContextSchema.parse({
    organizationId: snagIds.organization,
    actorId: snagIds.actor,
    projectId: snagIds.project,
    access: { schemaVersion: 1, view: true, complete: true, submit: true },
    fieldPolicy: OPERATION_SNAG_FIELD_POLICY,
    creation: {
      context: snagToken(1),
      canCreate: true,
      blockers: [],
      postHandoverCommitment: snagCommitment(postHandover),
    },
    assignmentContext: snagToken(2),
    records: [{ record, actions, blockers: [] }],
    choices: {
      members: [snagFragment('member')],
      vendors: [snagFragment('vendor')],
    },
    reason: null,
  });
}
export function snagIdentity(
  operation: OperationSnagAction,
): OperationSnagIdentity {
  return operation === 'snag_create'
    ? {
        operation,
        projectId: snagIds.project,
        mode: 'creation',
        recordId: snagIds.creation,
      }
    : {
        operation,
        projectId: snagIds.project,
        mode: 'record',
        recordId: snagIds.record,
      };
}
const actionStatus: Record<OperationSnagAction, OperationSnagStatus> = {
  snag_create: 'open',
  snag_assign: 'open',
  snag_in_progress: 'assigned',
  snag_ready_for_review: 'in_progress',
  snag_verified: 'ready_for_review',
  snag_closed: 'verified',
  snag_reopened: 'closed',
};
export function snagPreparation(
  operation: OperationSnagAction = 'snag_create',
  options: {
    context?: OperationSnagContext;
    values?: OperationSnagForm;
    postHandover?: boolean;
  } = {},
) {
  const context =
      options.context ??
      snagContext({ status: actionStatus[operation] }, options.postHandover),
    identity = snagIdentity(operation);
  let values =
    options.values ??
    newOperationSnagForm(
      operation,
      snagIds.project,
      context.records[0]?.record ?? null,
    );
  if (!options.values && operation === 'snag_create')
    values = {
      project_id: snagIds.project,
      title: ' \tDoor gap\n ',
      description: 'Photo pending',
      priority: 'low',
    };
  if (!options.values && operation === 'snag_assign')
    values = { assigned_to: snagIds.actor, vendor_id: snagIds.vendor };
  const review = reviewOperationSnag(context, identity, values);
  return {
    context,
    identity,
    values,
    review,
    ...operationSnagSubmission(identity, values, review),
  };
}
export function snagReceiptFor(
  preparation: ReturnType<typeof snagPreparation>,
  submissionId: string = snagIds.submission,
): OperationSnagReceipt {
  const { command, source } = preparation;
  let record: OperationSnagRecord;
  if (command.operation === 'snag_create')
    record = snagRecord({
      id: snagIds.created,
      number: 'SNAG-0002',
      title: command.values.title.trim(),
      description: command.values.description,
      priority: command.values.priority as OperationSnagRecord['priority'],
      resolution: '',
      verification: '',
      post_handover:
        source.operation === 'snag_create' &&
        source.base.postHandoverCommitment.sha256 ===
          snagCommitment(true).sha256,
    });
  else {
    if (source.operation === 'snag_create')
      throw Error('Record source required');
    const changed =
      command.operation === 'snag_assign'
        ? {
            assigned_to: command.values.assigned_to.toLowerCase() || null,
            vendor_id: command.values.vendor_id.toLowerCase() || null,
          }
        : {
            resolution: command.values.resolution || source.record.resolution,
            verification:
              command.values.verification || source.record.verification,
          };
    record = {
      ...source.record,
      ...changed,
      status: (command.operation === 'snag_assign'
        ? 'assigned'
        : command.values.status) as OperationSnagStatus,
      version: source.record.version + 1,
      updated_at: '2026-12-24T02:00:00+00:00',
    };
  }
  return {
    ...command,
    ok: true,
    submissionId,
    result: {
      entity: 'project_snags',
      id: record.id,
      version: record.version,
      status: record.status,
      record,
      postHandoverCommitment:
        command.operation === 'snag_create'
          ? snagCommitment(record.post_handover)
          : null,
      postHandoverWitness:
        command.operation === 'snag_create'
          ? snagWitness(record.post_handover)
          : null,
    },
  };
}
