import {
  newOperationInspectionForm,
  operationInspectionEffectiveNotes,
} from './operation-inspection-form';
import {
  operationInspectionChecklist,
  operationInspectionReceiptSchema,
  operationInspectionSubmission,
  reviewOperationInspection,
} from './operation-inspection-model';
import {
  OPERATION_INSPECTION_FIELD_POLICY,
  type OperationInspectionAction,
  type OperationInspectionCommand,
  type OperationInspectionContext,
  type OperationInspectionDocumentInputs,
  type OperationInspectionIdentity,
  type OperationInspectionReceipt,
  type OperationInspectionRecord,
  type OperationInspectionSource,
  type OperationInspectionTemplateSnapshot,
} from './operation-inspection-types';

export const inspectionIds = {
  organization: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  project: '22222222-2222-4222-8222-222222222222',
  actor: '11111111-1111-4111-8111-111111111111',
  inspection: '33333333-3333-4333-8333-333333333333',
  predecessor: '44444444-4444-4444-8444-444444444444',
  template: '55555555-5555-4555-8555-555555555555',
  area: '66666666-6666-4666-8666-666666666666',
  package: '77777777-7777-4777-8777-777777777777',
  preparation: '88888888-8888-4888-8888-888888888888',
  submission: '99999999-9999-4999-8999-999999999999',
  created: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
} as const;
export const inspectionToken = (part: string) =>
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb:' + part.repeat(32);
export const inspectionDocumentInputs: OperationInspectionDocumentInputs = {
  header: {
    business: {
      name: 'Fixture Company',
      legal_name: 'Fixture Company Ltd',
      address: {},
      phone: '',
      email: '',
      tax_identifier: '',
      logo_data_uri: null,
    },
    project: { name: 'Fixture Project', code: 'P-1', site_address: {} },
  },
  area: null,
  inspector: 'Current inspector',
};
export const inspectionDocumentWitness = {
  nonce: 'a'.repeat(64),
  inputsText: JSON.stringify(inspectionDocumentInputs),
};
/** Precomputed with the standard Node SHA-256 API; shared tests verify Web Crypto parity. */
export const inspectionDocumentCommitment = {
  version: 1 as const,
  sha256: '4277db64d8c885752b4c7415f42c1c1c9c4c3d13a70fdb5276cfd5a6fe017739',
};
export function inspectionTemplate(): OperationInspectionTemplateSnapshot {
  return {
    id: inspectionIds.template,
    name: 'Final inspection',
    kind: 'quality',
    is_final: true,
    mandatory: true,
    active: true,
    checklist: [
      { key: 'finish', label: 'Finish checked', required: true },
      { key: 'optional', label: 'Optional finish', required: false },
    ],
    version: 1,
    created_at: '2026-12-24T08:00:00+00:00',
    updated_at: '2026-12-24T08:00:00+00:00',
  };
}
export function inspectionRecord(
  overrides: Partial<OperationInspectionRecord> = {},
): OperationInspectionRecord {
  const snapshot = inspectionTemplate();
  return {
    id: inspectionIds.inspection,
    organization_id: inspectionIds.organization,
    project_id: inspectionIds.project,
    template_id: inspectionIds.template,
    area_id: null,
    work_package_id: null,
    predecessor_id: null,
    number: 'INSP-2026-000001',
    inspector_id: inspectionIds.actor,
    status: 'draft',
    inspection_date: '2026-12-24',
    is_final: snapshot.is_final,
    mandatory: snapshot.mandatory,
    template_snapshot: snapshot,
    checklist: snapshot.checklist.map((item) => ({
      ...item,
      result: 'not_checked',
      note: '',
    })),
    notes: 'Saved inspection notes',
    approved_at: null,
    approved_by: null,
    document_snapshot: null,
    version: 1,
    created_by: inspectionIds.actor,
    created_at: '2026-12-24T09:00:00+00:00',
    updated_at: '2026-12-24T09:00:00+00:00',
    ...overrides,
  };
}
export function inspectionPredecessorRecord(): OperationInspectionRecord {
  const row = inspectionRecord({
    id: inspectionIds.predecessor,
    number: 'INSP-2026-000002',
    status: 'failed',
    version: 2,
    approved_at: '2026-12-24T09:30:00+00:00',
    approved_by: inspectionIds.actor,
    updated_at: '2026-12-24T09:30:00+00:00',
  });
  row.checklist = row.checklist.map((item) => ({
    ...item,
    result: item.required ? 'fail' : 'not_checked',
  }));
  row.document_snapshot = {
    ...inspectionDocumentInputs.header,
    kind: 'inspection',
    number: row.number,
    date: row.inspection_date,
    type: row.template_snapshot.name,
    area: null,
    inspector: inspectionDocumentInputs.inspector,
    checklist: row.checklist,
    result: 'failed',
    notes: row.notes,
  };
  return row;
}
export function inspectionContext(): OperationInspectionContext {
  const row = inspectionRecord(),
    predecessor = inspectionPredecessorRecord(),
    baseContext = inspectionToken('1');
  return {
    organizationId: inspectionIds.organization,
    projectId: inspectionIds.project,
    actorId: inspectionIds.actor,
    access: { schemaVersion: 1, complete: true, view: true, submit: true },
    fieldPolicy: OPERATION_INSPECTION_FIELD_POLICY,
    creation: { context: baseContext, canCreate: true, blockers: [] },
    records: [
      {
        record: row,
        save: {
          operation: 'inspection_save',
          target: {
            inspectionId: row.id,
            version: row.version,
            context: inspectionToken('2'),
            selection: null,
          },
        },
        approve: {
          operation: 'inspection_approve',
          target: {
            inspectionId: row.id,
            version: row.version,
            context: inspectionToken('3'),
            selection: null,
          },
          documentCommitment: inspectionDocumentCommitment,
        },
        blockers: [],
      },
      {
        record: predecessor,
        save: null,
        approve: null,
        blockers: ['This inspection is final.'],
      },
    ],
    choices: {
      templates: [
        {
          baseContext,
          eligible: true,
          proof: {
            kind: 'template',
            id: inspectionIds.template,
            version: 1,
            context: inspectionToken('4'),
          },
          body: { snapshot: inspectionTemplate() },
        },
      ],
      predecessors: [
        {
          baseContext,
          eligible: true,
          proof: {
            kind: 'predecessor',
            id: predecessor.id,
            version: predecessor.version,
            context: inspectionToken('5'),
          },
          body: {
            number: predecessor.number,
            status: 'failed',
            templateId: predecessor.template_id,
            templateSnapshot: predecessor.template_snapshot,
            isFinal: predecessor.is_final,
            mandatory: predecessor.mandatory,
            leaf: true,
          },
        },
      ],
      areas: [
        {
          baseContext,
          eligible: true,
          proof: {
            kind: 'area',
            id: inspectionIds.area,
            version: 1,
            context: inspectionToken('6'),
          },
          body: { name: 'Fixture room' },
        },
      ],
      packages: [
        {
          baseContext,
          eligible: true,
          proof: {
            kind: 'package',
            id: inspectionIds.package,
            version: 1,
            context: inspectionToken('7'),
          },
          body: { name: 'Fixture package' },
        },
      ],
      inspectors: [
        {
          baseContext,
          eligible: true,
          proof: {
            kind: 'inspector',
            id: inspectionIds.actor,
            version: null,
            context: inspectionToken('8'),
          },
          body: { label: 'Current inspector' },
        },
      ],
    },
    reason: null,
  };
}
export function inspectionPreparation(
  operation: OperationInspectionAction,
  context = inspectionContext(),
) {
  const identity: OperationInspectionIdentity =
    operation === 'inspection_create'
      ? {
          operation,
          projectId: context.projectId,
          mode: 'creation',
          recordId: inspectionIds.preparation,
        }
      : {
          operation,
          projectId: context.projectId,
          mode: 'record',
          recordId: inspectionIds.inspection,
        };
  const values = newOperationInspectionForm(
    operation,
    context.projectId,
    operation === 'inspection_create' ? null : context.records[0]!.record,
  );
  if ('template_id' in values) {
    values.template_id = inspectionIds.template;
    values.inspector_id = inspectionIds.actor;
  }
  if ('status' in values) {
    values.status = 'passed';
    values.results = values.results.map((row) => ({
      ...row,
      result: row.key === 'finish' ? 'pass' : 'na',
    }));
  }
  const review = reviewOperationInspection(context, identity, values);
  const ready = operationInspectionSubmission(identity, values, review);
  return { identity, values, review, ...ready };
}
export function inspectionReceiptFor(
  command: OperationInspectionCommand,
  source: OperationInspectionSource,
): OperationInspectionReceipt {
  const now = '2026-12-24T10:00:00+00:00';
  let row: OperationInspectionRecord;
  if (
    command.operation === 'inspection_create' &&
    source.operation === 'inspection_create'
  ) {
    const prior = source.fragments.predecessor?.body,
      snapshot =
        prior?.templateSnapshot ?? source.fragments.template.body.snapshot;
    row = inspectionRecord({
      id: inspectionIds.created,
      number: 'INSP-2026-000003',
      template_id: command.target.selection.template.id,
      inspector_id: command.target.selection.inspector.id,
      area_id: command.target.selection.area?.id ?? null,
      work_package_id: command.target.selection.package?.id ?? null,
      predecessor_id: command.target.selection.predecessor?.id ?? null,
      inspection_date: command.values.inspection_date || '2026-12-24',
      notes: command.values.notes,
      is_final: prior?.isFinal ?? snapshot.is_final,
      mandatory: prior?.mandatory ?? snapshot.mandatory,
      template_snapshot: snapshot,
      checklist: snapshot.checklist.map((item) => ({
        ...item,
        result: 'not_checked',
        note: '',
      })),
      created_at: now,
      updated_at: now,
    });
  } else if (
    command.operation !== 'inspection_create' &&
    source.operation !== 'inspection_create'
  ) {
    const checklist = operationInspectionChecklist(
      source.record.template_snapshot.checklist,
      command,
    );
    const notes = operationInspectionEffectiveNotes(
      command.values.notes,
      source.record.notes,
    );
    row = {
      ...source.record,
      version: command.target.version + 1,
      status:
        command.operation === 'inspection_save'
          ? 'in_progress'
          : (command.values.status as OperationInspectionRecord['status']),
      checklist,
      notes,
      updated_at: now,
    };
    if (command.operation === 'inspection_approve') {
      row.approved_at = now;
      row.approved_by = inspectionIds.actor;
      row.document_snapshot = {
        ...inspectionDocumentInputs.header,
        kind: 'inspection',
        number: row.number,
        date: row.inspection_date,
        type: row.template_snapshot.name,
        area: inspectionDocumentInputs.area,
        inspector: inspectionDocumentInputs.inspector,
        checklist,
        result: command.values.status as
          'passed' | 'failed' | 'requires_rework',
        notes,
      };
    }
  } else throw Error('Fixture source does not match the action.');
  return operationInspectionReceiptSchema.parse({
    ...command,
    ok: true,
    submissionId: inspectionIds.submission,
    result: {
      entity: 'project_inspections',
      id: row.id,
      version: row.version,
      status: row.status,
      record: row,
      documentCommitment:
        command.operation === 'inspection_approve'
          ? inspectionDocumentCommitment
          : null,
      documentWitness:
        command.operation === 'inspection_approve'
          ? inspectionDocumentWitness
          : null,
    },
  });
}
