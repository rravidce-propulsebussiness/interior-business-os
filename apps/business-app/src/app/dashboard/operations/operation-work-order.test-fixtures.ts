import type {
  OperationWorkOrderAction,
  OperationWorkOrderChoices,
  OperationWorkOrderCommand,
  OperationWorkOrderForm,
  OperationWorkOrderRecord,
  OperationWorkOrderMeasurement,
  OperationWorkOrderSource,
  OperationWorkOrderReceipt,
} from './operation-work-order-types';
import { newOperationWorkOrderForm } from './operation-work-order-schema';
import type { OperationWorkOrderView } from './operation-work-order-native';
export const woId = (n: number) =>
  `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
export const woOrg = woId(1),
  woActor = woId(2),
  woProject = woId(3),
  woPlan = woId(4),
  woVendor = woId(5),
  woOrder = woId(6),
  woMeasurement = woId(7),
  woLocal = woId(8),
  woSubmission = woId(9),
  woContext = woId(10) + ':' + 'a'.repeat(32);
export const woChoices = (): OperationWorkOrderChoices => ({
  plans: [
    {
      id: woPlan,
      label: 'Plan one',
      version: 1,
      currency: 'INR',
      precision: 2,
    },
  ],
  vendors: [{ id: woVendor, label: 'Subcontractor one', version: 1 }],
  areas: [],
});
export const woOrderRecord = (): OperationWorkOrderRecord => ({
  id: woOrder,
  organization_id: woOrg,
  project_id: woProject,
  plan_id: woPlan,
  vendor_id: woVendor,
  area_id: null,
  number: 'WO-1',
  title: ' First scope ',
  scope: '  Retain exact scope  ',
  unit: 'm²',
  quantity: '3',
  status: 'issued',
  completed_percentage: '0',
  accepted_percentage: '0',
  planned_start: null,
  planned_end: null,
  actual_start: null,
  actual_end: null,
  notes: '',
  document_snapshot: { number: 'WO-1' },
  version: 2,
  created_by: woActor,
  created_at: '2026-12-24T00:00:00+00:00',
  updated_at: '2026-12-24T00:00:00+00:00',
});
export function woSource(
  operation: OperationWorkOrderAction,
): OperationWorkOrderSource {
  if (operation === 'work_order_create')
    return {
      target: { targetId: null, version: 0, context: woContext },
      entity: 'subcontractor_work_orders',
      label: 'New work order',
      status: 'new',
      record: null,
      workOrder: null,
      cost: null,
      actions: [operation],
      blockers: [],
    };
  const order = woOrderRecord();
  if (operation === 'work_order_issue') {
    order.status = 'draft';
    order.document_snapshot = null;
    order.version = 1;
  }
  if (operation.startsWith('measurement_')) {
    const record: OperationWorkOrderMeasurement = {
      id: woMeasurement,
      organization_id: woOrg,
      project_id: woProject,
      work_order_id: woOrder,
      area_id: null,
      quantity: '1',
      unit: order.unit,
      measurement_date: '2026-12-24',
      note: ' Original measurement ',
      status: operation === 'measurement_certify' ? 'verified' : 'measured',
      decision_reason: '',
      certified_by: null,
      certified_at: null,
      version: 1,
      created_by: woActor,
      created_at: order.created_at,
      updated_at: order.updated_at,
    };
    return {
      target: {
        targetId: record.id,
        version: record.version,
        context: woContext,
      },
      entity: 'work_measurements',
      label: 'WO-1 measurement',
      status: record.status,
      record,
      workOrder: order,
      cost: null,
      actions: [operation],
      blockers: [],
    };
  }
  return {
    target: { targetId: order.id, version: order.version, context: woContext },
    entity: 'subcontractor_work_orders',
    label: order.number,
    status: order.status,
    record: order,
    workOrder: structuredClone(order),
    cost: null,
    actions: [operation],
    blockers: [],
  };
}
export function woValues(
  operation: OperationWorkOrderAction,
): OperationWorkOrderForm {
  const values = newOperationWorkOrderForm(operation, woSource(operation));
  if (operation === 'work_order_create')
    Object.assign(values, {
      plan_id: woPlan,
      vendor_id: woVendor,
      title: ' First scope ',
      scope: '  Retain exact scope  ',
      unit: 'm²',
      quantity: '3.000000',
      agreed_amount: '1.00',
    });
  else if (operation === 'work_order_measure')
    Object.assign(values, {
      quantity: '1.000000',
      measurement_date: '2026-12-24',
      note: ' Original measurement ',
    });
  else if (operation === 'work_order_progress')
    Object.assign(values, {
      completed_percentage: '75.000000',
      accepted_percentage: '50',
    });
  else if (operation !== 'work_order_issue')
    values.reason = '  Original decision  ';
  return values;
}
export const woCommand = (
  operation: OperationWorkOrderAction = 'work_order_create',
): OperationWorkOrderCommand => ({
  operation,
  projectId: woProject,
  target: woSource(operation).target,
  values: woValues(operation),
});
export function woReceipt(
  command = woCommand(),
  source = woSource(command.operation),
): OperationWorkOrderReceipt {
  const operation = command.operation,
    v = command.values;
  const parent = structuredClone(source.workOrder ?? woOrderRecord());
  let row: OperationWorkOrderRecord | OperationWorkOrderMeasurement = parent;
  if (operation === 'work_order_create') {
    Object.assign(parent, {
      id: woId(20),
      version: 1,
      status: 'draft',
      document_snapshot: null,
    });
    for (const key of ['title', 'scope', 'unit', 'quantity', 'notes'] as const)
      parent[key] = v[key]!;
    parent.plan_id = v.plan_id!;
    parent.vendor_id = v.vendor_id!;
    parent.area_id = v.area_id || null;
    parent.planned_start = v.planned_start || null;
    parent.planned_end = v.planned_end || null;
  } else if (operation === 'work_order_measure') {
    parent.version++;
    row = {
      ...woSource('measurement_verify').record,
      id: woId(21),
      quantity: v.quantity!,
      area_id: v.area_id || null,
      measurement_date: v.measurement_date || '2026-12-24',
      note: v.note!,
    } as OperationWorkOrderMeasurement;
  } else if (operation.startsWith('measurement_')) {
    row = structuredClone(source.record) as OperationWorkOrderMeasurement;
    row.status =
      operation === 'measurement_verify'
        ? 'verified'
        : operation === 'measurement_reject'
          ? 'rejected'
          : 'certified';
    row.version++;
    row.decision_reason = v.reason!;
    if (operation === 'measurement_certify') {
      row.certified_by = woActor;
      row.certified_at = '2026-12-24T00:00:00+00:00';
    }
  } else {
    parent.version++;
    if (operation === 'work_order_issue') {
      parent.status = 'issued';
      parent.document_snapshot = { number: parent.number };
    } else if (operation === 'work_order_cancel') parent.status = 'cancelled';
    else {
      parent.completed_percentage = v.completed_percentage!;
      parent.accepted_percentage = v.accepted_percentage!;
      parent.status =
        Number(v.completed_percentage) === 100 &&
        Number(v.accepted_percentage) === 100
          ? 'completed'
          : Number(v.completed_percentage) > 0
            ? 'partially_completed'
            : 'in_progress';
      parent.actual_start = '2026-12-24';
      parent.actual_end = parent.status === 'completed' ? '2026-12-24' : null;
    }
  }
  return {
    ...structuredClone(command),
    ok: true,
    submissionId: woSubmission,
    result: {
      id: row.id,
      version: row.version,
      status: row.status,
      entity:
        operation === 'work_order_measure' ||
        operation.startsWith('measurement_')
          ? 'work_measurements'
          : 'subcontractor_work_orders',
      record: row,
      workOrder: parent,
    },
  };
}
export function woView(
  operation: OperationWorkOrderAction = 'work_order_create',
): OperationWorkOrderView {
  const source = woSource(operation);
  return {
    supported: true,
    operation,
    projectId: woProject,
    recordId: source.target.targetId ?? woLocal,
    token: 'a'.repeat(64),
    target: source.target,
    currentTarget: structuredClone(source.target),
    source,
    currentSource: structuredClone(source),
    choices: woChoices(),
    currentChoices: woChoices(),
    values: null,
    currentValues: newOperationWorkOrderForm(operation, source),
    status: 'draft',
    conflict: false,
    message: '',
    canSave: true,
    canSubmit: false,
    canStartCurrent: false,
    canStartFresh: false,
    submissionId: null,
    receipt: null,
  };
}
export const woDatabaseReceipt = (command = woCommand()) => {
  const r = woReceipt(command);
  return {
    organization_id: woOrg,
    actor_id: woActor,
    project_id: woProject,
    submission_id: r.submissionId,
    operation: r.operation,
    target: r.target,
    values: r.values,
    result: r.result,
  };
};
