import { newOperationStockForm } from './operation-stock-form';
import {
  operationStockContextSchema,
  operationStockDecimal,
  operationStockReceiptSchema,
  operationStockSourceQuantity,
  operationStockSubmission,
  operationStockScaled,
  reviewOperationStock,
} from './operation-stock-model';
import {
  OPERATION_STOCK_ACTIONS,
  OPERATION_STOCK_COMPANY_ACTIONS,
  OPERATION_STOCK_FIELD_POLICY,
  type OperationStockAction,
  type OperationStockCommand,
  type OperationStockContext,
  type OperationStockDocumentInputs,
  type OperationStockForm,
  type OperationStockIdentity,
  type OperationStockKind,
  type OperationStockLocation,
  type OperationStockLot,
  type OperationStockMovement,
  type OperationStockReceipt,
  type OperationStockRecord,
  type OperationStockSource,
} from './operation-stock-types';

const id = (n: number): string =>
  '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0');
export const stockIds = {
  organization: id(1),
  actor: id(2),
  project: id(3),
  preparation: id(4),
  submission: id(5),
  created: id(6),
  createdLot: id(7),
  receipt: id(8),
  receiptItem: id(9),
  po: id(10),
  poItem: id(11),
  variant: id(12),
  lot: id(13),
  warehouse: id(14),
  destination: id(15),
  site: id(16),
  emptyLocation: id(17),
  request: id(18),
  requestItem: id(19),
  issue: id(20),
  original: id(21),
  area: id(22),
  task: id(23),
  package: id(24),
  estimateLine: id(25),
  oldReceiptItem: id(26),
};
export const stockToken = (part: string) =>
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb:' + part.repeat(32);
const createdAt = '2026-12-24T08:00:00+00:00';
const audit = {
  version: 1,
  created_by: stockIds.actor,
  created_at: createdAt,
  updated_at: createdAt,
};
export function stockDocumentInputs(
  projectId: string | null = stockIds.project,
): OperationStockDocumentInputs {
  return {
    header:
      projectId === null
        ? { business: { name: 'Fixture Company' } }
        : {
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
    issuedBy: 'Fixture actor',
  };
}
export function stockDocumentWitness(
  projectId: string | null = stockIds.project,
) {
  return {
    nonce: 'a'.repeat(64),
    inputsText: JSON.stringify(stockDocumentInputs(projectId)),
  };
}
/** Precomputed standard SHA-256, checked by the Web Crypto and native parity suites. */
export function stockDocumentCommitment(
  projectId: string | null = stockIds.project,
) {
  return {
    version: 1 as const,
    sha256:
      projectId === null
        ? '8ea8aaba448bf2463ec2d1ccdfe068061a4da75778cfec38e2e6c3ebb93864c0'
        : '9e9b40ca48da5a0e6333145285a2439cec74ecf4312d99b3a3f7ff53d348f450',
  };
}
export function stockLocation(
  locationId = stockIds.warehouse,
  projectId: string | null = stockIds.project,
): OperationStockLocation {
  const site = locationId === stockIds.site;
  return {
    ...audit,
    id: locationId,
    organization_id: stockIds.organization,
    name: site
      ? 'Fixture site'
      : locationId === stockIds.warehouse
        ? 'Central warehouse'
        : 'Destination warehouse',
    kind: site ? 'project_site' : 'warehouse',
    site_project_id: site ? projectId : null,
    active: true,
    notes: '',
  };
}
export function stockLot(): OperationStockLot {
  return {
    ...audit,
    id: stockIds.lot,
    organization_id: stockIds.organization,
    receipt_item_id: stockIds.oldReceiptItem,
    variant_id: stockIds.variant,
    unit: 'm2',
    received_quantity: '100.000000',
    label: 'Fixture material',
  };
}
export function stockRecord(
  projectId: string | null = stockIds.project,
  overrides: Partial<OperationStockRecord> = {},
): OperationStockRecord {
  const inputs = stockDocumentInputs(projectId);
  return {
    ...audit,
    id: stockIds.original,
    organization_id: stockIds.organization,
    project_id: projectId,
    number: 'MOV-2026-000001',
    kind: 'adjustment',
    source_location_id: stockIds.warehouse,
    destination_location_id: null,
    request_item_id: null,
    original_transaction_id: null,
    area_id: null,
    task_id: null,
    work_package_id: null,
    estimate_line_id: null,
    movement_date: '2026-12-24',
    reason: 'Opening fixture stock',
    received_by: '',
    idempotency_key: id(90),
    request_hash: 'a'.repeat(32),
    document_snapshot: {
      ...inputs.header,
      number: 'MOV-2026-000001',
      kind: 'adjustment',
      date: '2026-12-24',
      material: 'Fixture material',
      quantity: '5',
      unit: 'm2',
      source: 'Central warehouse',
      destination: null,
      reason: 'Opening fixture stock',
      issued_by: inputs.issuedBy,
      received_by: '',
    },
    ...overrides,
  };
}
function movement(
  transactionId: string,
  locationId: string,
  quantity: string,
  n: number,
  projectId: string | null = stockIds.project,
): OperationStockMovement {
  return {
    ...audit,
    id: id(n),
    organization_id: stockIds.organization,
    project_id: projectId,
    transaction_id: transactionId,
    lot_id: stockIds.lot,
    location_id: locationId,
    quantity,
  };
}
export function stockContext(
  projectId: string | null = stockIds.project,
): OperationStockContext {
  const baseContext = stockToken('1'),
    proof = <K extends string>(
      kind: K,
      key: string,
      version: number | null = 1,
    ) => ({ kind, id: key, version, context: stockToken('2') });
  const location = (key: string) => ({
    baseContext,
    eligible: true as const,
    proof: { ...proof('location', key), version: 1 },
    body: { record: stockLocation(key, projectId) },
  });
  const balance = (key: string, quantity: string, n: number) => ({
    baseContext,
    eligible: true as const,
    proof: {
      ...proof('balance', id(n), null),
      version: null,
      lotId: stockIds.lot,
      locationId: key,
    },
    body: { lotId: stockIds.lot, locationId: key, quantity },
  });
  const balances = [
    balance(stockIds.warehouse, '50', 40),
    balance(stockIds.destination, '30', 41),
    ...(projectId ? [balance(stockIds.site, '10', 42)] : []),
  ];
  const original = stockRecord(projectId);
  const originalMovements = [
    movement(original.id, stockIds.warehouse, '5', 50, projectId),
  ];
  const issue = stockRecord(projectId, {
    id: stockIds.issue,
    number: 'MOV-2026-000002',
    kind: 'issue_to_site',
    source_location_id: stockIds.warehouse,
    destination_location_id: stockIds.site,
    request_item_id: stockIds.requestItem,
    document_snapshot: {
      ...stockRecord(projectId).document_snapshot,
      number: 'MOV-2026-000002',
      kind: 'issue_to_site',
      quantity: '10',
      destination: 'Fixture site',
    },
  });
  return operationStockContextSchema.parse({
    organizationId: stockIds.organization,
    actorId: stockIds.actor,
    projectId,
    scope:
      projectId === null
        ? { kind: 'company', projectId: null }
        : { kind: 'project', projectId },
    access: { schemaVersion: 1, complete: true, view: true, submit: true },
    fieldPolicy: OPERATION_STOCK_FIELD_POLICY,
    authorityContext: baseContext,
    bases: (projectId === null
      ? OPERATION_STOCK_COMPANY_ACTIONS
      : OPERATION_STOCK_ACTIONS
    ).map((operation, i) => ({
      operation,
      context: stockToken((i + 3).toString(16)),
      fragmentContext: baseContext,
      canCreate: true,
      blockers: [],
      documentCommitment:
        operation === 'stock_reversal'
          ? null
          : stockDocumentCommitment(projectId),
    })),
    choices: {
      receipts:
        projectId === null
          ? null
          : [
              {
                baseContext,
                eligible: true,
                proof: proof('receipt', stockIds.receiptItem, null),
                body: {
                  receiptId: stockIds.receipt,
                  receiptNumber: 'GRN-2026-000001',
                  projectId,
                  poId: stockIds.po,
                  poItemId: stockIds.poItem,
                  variantId: stockIds.variant,
                  unit: 'm2',
                  label: 'Fixture material',
                  acceptedQuantity: '25.000000',
                  unposted: true,
                },
              },
            ],
      lots: [
        {
          baseContext,
          eligible: true,
          proof: proof('lot', stockIds.lot),
          body: { record: stockLot() },
        },
      ],
      locations: [
        location(stockIds.warehouse),
        location(stockIds.destination),
        location(stockIds.emptyLocation),
        ...(projectId ? [location(stockIds.site)] : []),
      ],
      requestItems:
        projectId === null
          ? null
          : [
              {
                baseContext,
                eligible: true,
                proof: proof('request_item', stockIds.requestItem),
                body: {
                  requestId: stockIds.request,
                  requestNumber: 'REQ-2026-000001',
                  requestVersion: 2,
                  status: 'approved',
                  projectId,
                  sourceLocationId: stockIds.warehouse,
                  destinationLocationId: stockIds.site,
                  variantId: stockIds.variant,
                  unit: 'm2',
                  quantity: '30',
                  approvedQuantity: '20',
                  issuedQuantity: '0',
                  remainingQuantity: '20',
                },
              },
            ],
      issues:
        projectId === null
          ? null
          : [
              {
                baseContext,
                eligible: true,
                proof: proof('original_issue', stockIds.issue),
                body: {
                  record: issue,
                  movements: [
                    movement(
                      issue.id,
                      stockIds.warehouse,
                      '-10',
                      51,
                      projectId,
                    ),
                    movement(issue.id, stockIds.site, '10', 52, projectId),
                  ],
                  unreversed: true,
                  returns: [],
                },
              },
            ],
      reversals: [
        {
          baseContext,
          eligible: true,
          proof: proof('reversal', stockIds.original),
          body: {
            record: original,
            movements: originalMovements,
            unreversed: true,
            noUnreversedReturns: true,
            locations: [location(stockIds.warehouse)],
            withdrawals: [balances[0]],
          },
        },
      ],
      areas:
        projectId === null
          ? null
          : [
              {
                baseContext,
                eligible: true,
                proof: proof('area', stockIds.area),
                body: { name: 'Fixture room' },
              },
            ],
      tasks:
        projectId === null
          ? null
          : [
              {
                baseContext,
                eligible: true,
                proof: proof('task', stockIds.task),
                body: { title: 'Fixture task' },
              },
            ],
      packages:
        projectId === null
          ? null
          : [
              {
                baseContext,
                eligible: true,
                proof: proof('package', stockIds.package),
                body: { name: 'Fixture package' },
              },
            ],
      estimateLines:
        projectId === null
          ? null
          : [
              {
                baseContext,
                eligible: true,
                proof: proof('estimate_line', stockIds.estimateLine, null),
                body: {
                  description: 'Fixture estimate material',
                  projectId,
                  variantId: stockIds.variant,
                  purchaseUnit: 'm2',
                },
              },
            ],
      balances,
      balanceInventories: [
        {
          baseContext,
          eligible: true,
          proof: proof('balance_inventory', stockIds.lot, null),
          body: {
            lotId: stockIds.lot,
            complete: true,
            knownLocationIds: balances.map((x) => x.proof.locationId).sort(),
          },
        },
      ],
    },
    reason: null,
  });
}
export function stockPreparation(
  operation: OperationStockAction,
  contextOrProject: OperationStockContext | string | null = stockIds.project,
  overrides: Partial<OperationStockForm> = {},
) {
  const context =
    typeof contextOrProject === 'object' && contextOrProject !== null
      ? contextOrProject
      : stockContext(contextOrProject);
  const identity: OperationStockIdentity = {
    operation,
    projectId: context.projectId,
    mode: 'creation',
    recordId: stockIds.preparation,
  };
  const values = newOperationStockForm(operation, context.projectId);
  values.reason = 'Fixture stock reason';
  if ('receipt_item_id' in values) {
    values.receipt_item_id = stockIds.receiptItem;
    values.destination_location_id = stockIds.warehouse;
  }
  if ('lot_id' in values) values.lot_id = stockIds.lot;
  if ('source_location_id' in values)
    values.source_location_id = [
      'stock_consumption',
      'stock_scrap',
      'stock_damage',
      'stock_return_from_site',
    ].includes(operation)
      ? stockIds.site
      : stockIds.warehouse;
  if (
    'destination_location_id' in values &&
    operation !== 'stock_purchase_receipt'
  )
    values.destination_location_id =
      operation === 'stock_issue_to_site'
        ? stockIds.site
        : operation === 'stock_return_from_site'
          ? stockIds.warehouse
          : stockIds.destination;
  if ('quantity' in values) values.quantity = '2.000000';
  if ('physical_quantity' in values) values.physical_quantity = '50';
  if ('request_item_id' in values) {
    values.request_item_id = stockIds.requestItem;
    values.received_by = 'Fixture receiver';
  }
  if ('original_transaction_id' in values)
    values.original_transaction_id =
      operation === 'stock_reversal' ? stockIds.original : stockIds.issue;
  Object.assign(values, overrides);
  const review = reviewOperationStock(context, identity, values),
    ready = operationStockSubmission(identity, values, review);
  return { context, identity, values, review, ...ready };
}
export function stockReceiptFor(
  command: OperationStockCommand,
  source: OperationStockSource,
  submissionId = stockIds.submission,
): OperationStockReceipt {
  const kind = command.operation.slice(6) as OperationStockKind,
    f = source.fragments,
    raw = command.values as unknown as Record<string, string>,
    now = '2026-12-24T10:00:00+00:00',
    reason = raw.reason!.replace(/^ +| +$/g, ''),
    date = raw.movement_date || '2026-12-24',
    lotId = kind === 'purchase_receipt' ? stockIds.createdLot : f.lot?.proof.id;
  const row = stockRecord(command.projectId, {
    id: stockIds.created,
    kind,
    number: 'MOV-2026-000003',
    created_by: source.actorId,
    created_at: now,
    updated_at: now,
    source_location_id: f.source?.proof.id ?? null,
    destination_location_id: f.destination?.proof.id ?? null,
    request_item_id: f.requestItem?.proof.id ?? null,
    original_transaction_id: f.originalIssue?.proof.id ?? null,
    area_id: f.area?.proof.id ?? null,
    task_id: f.task?.proof.id ?? null,
    work_package_id: f.package?.proof.id ?? null,
    estimate_line_id: f.estimateLine?.proof.id ?? null,
    reason,
    received_by: raw.received_by ?? '',
    movement_date: date,
    idempotency_key: submissionId,
  });
  const movements: OperationStockMovement[] = [];
  const add = (lot: string, location: string, quantity: bigint) => {
    if (quantity === 0n) return;
    movements.push({
      ...movement(
        row.id,
        location,
        operationStockDecimal(quantity),
        60 + movements.length,
        command.projectId,
      ),
      lot_id: lot,
      created_at: now,
      updated_at: now,
      created_by: source.actorId,
    });
  };
  if (kind === 'reversal') {
    const prior = f.original!.body;
    row.source_location_id = prior.record.destination_location_id;
    row.destination_location_id = prior.record.source_location_id;
    row.original_transaction_id = prior.record.id;
    row.document_snapshot = {
      ...prior.record.document_snapshot,
      number: row.number,
      kind,
      reason,
      date,
    };
    for (const old of prior.movements)
      add(old.lot_id, old.location_id, -operationStockScaled(old.quantity));
  } else {
    const q = operationStockSourceQuantity(source, command.values),
      inputs = stockDocumentInputs(command.projectId);
    row.document_snapshot = {
      ...inputs.header,
      number: row.number,
      kind,
      date,
      reason,
      material: f.lot?.body.record.label ?? f.receipt!.body.label,
      quantity: operationStockDecimal(q < 0n ? -q : q),
      unit: f.lot?.body.record.unit ?? f.receipt!.body.unit,
      source: f.source?.body.record.name ?? null,
      destination: f.destination?.body.record.name ?? null,
      issued_by: inputs.issuedBy,
      received_by: row.received_by,
    };
    if (row.source_location_id)
      add(
        lotId!,
        row.source_location_id,
        kind === 'adjustment' || kind === 'count' ? q : -q,
      );
    if (row.destination_location_id)
      add(lotId!, row.destination_location_id, q);
  }
  return operationStockReceiptSchema.parse({
    ...command,
    ok: true,
    submissionId,
    result: {
      entity: 'inventory_transactions',
      id: row.id,
      kind,
      record: row,
      movements,
      effects: {
        lotCreated: kind === 'purchase_receipt',
        privateCostCreated: kind === 'purchase_receipt',
        countRecorded: kind === 'count',
        requestRefreshed:
          kind === 'issue_to_site' ||
          (kind === 'reversal' &&
            f.original!.body.record.request_item_id !== null),
      },
      documentCommitment:
        kind === 'reversal' ? null : stockDocumentCommitment(command.projectId),
      documentWitness:
        kind === 'reversal' ? null : stockDocumentWitness(command.projectId),
    },
  });
}
