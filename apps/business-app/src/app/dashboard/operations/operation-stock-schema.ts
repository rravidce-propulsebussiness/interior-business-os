import { z } from 'zod';
import {
  OPERATION_STOCK_ACTIONS,
  OPERATION_STOCK_KINDS,
  OPERATION_STOCK_COMPANY_ACTIONS,
  OPERATION_STOCK_MAX_CHOICES,
  OPERATION_STOCK_MAX_CONTEXT_BYTES,
  OPERATION_STOCK_MAX_INDEX_ENTRIES,
  OPERATION_STOCK_MAX_MOVEMENTS,
  OPERATION_STOCK_MAX_RETAINED_BYTES,
  type OperationStockChoices,
  type OperationStockChoiceIndex,
  type OperationStockContext,
  type OperationStockFragments,
  type OperationStockFragment,
  type OperationStockReview,
  type OperationStockSource,
  type OperationStockTarget,
  type OperationStockAction,
  type OperationStockSelection,
  type OperationStockJson,
} from './operation-stock-types';
import {
  operationInspectionBytes,
  operationInspectionDateValid,
  operationInspectionScalar,
  operationInspectionStable,
} from './operation-inspection-schema';

export const operationStockBytes = operationInspectionBytes;
export const operationStockStable = operationInspectionStable;
export const operationStockScalar = operationInspectionScalar;
export const operationStockDateValid = operationInspectionDateValid;
export const operationStockUuidSchema = z
  .uuid()
  .refine((x) => x === x.toLowerCase());
export const operationStockVersionSchema = z
  .number()
  .int()
  .positive()
  .max(2147483647);
export const operationStockActionSchema = z.enum(OPERATION_STOCK_ACTIONS);
export const operationStockKindSchema = z.enum(OPERATION_STOCK_KINDS);
export const operationStockContextTokenSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$/,
  );
export const operationStockHashSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const operationStockDateSchema = z
  .string()
  .refine(operationStockDateValid);
export const operationStockTimestampSchema = z.iso.datetime({ offset: true });
const uuid = operationStockUuidSchema,
  version = operationStockVersionSchema;
const token = operationStockContextTokenSchema;
const text = z
  .string()
  .max(OPERATION_STOCK_MAX_CONTEXT_BYTES)
  .refine(operationStockScalar);
const nullableUuid = uuid.nullable();
const exact = (a: unknown, b: unknown) =>
  operationStockStable(a) === operationStockStable(b);
const unique = <T>(a: readonly T[], key: (x: T) => string) =>
  new Set(a.map(key)).size === a.length;
const asciiTrim = (x: string) => x.replace(/^ +| +$/g, '');
export const operationStockFinanceDecimalSchema = z
  .string()
  .max(40)
  .regex(/^-?(0|[1-9][0-9]{0,17})(\.[0-9]{1,6})?$/);
/** Aggregate balances need not fit the per-movement finance input range. */
export const operationStockAggregateDecimalSchema = z
  .string()
  .max(136)
  .regex(/^-?(0|[1-9][0-9]{0,127})(\.[0-9]{1,6})?$/);
export function operationStockScaled(value: string): bigint {
  if (!operationStockAggregateDecimalSchema.safeParse(value).success)
    throw Error('Invalid exact stock quantity.');
  const negative = value.startsWith('-'),
    raw = negative ? value.slice(1) : value;
  const [whole, fraction = ''] = raw.split('.');
  const result =
    BigInt(whole!) * 1000000n + BigInt((fraction + '000000').slice(0, 6));
  return negative ? -result : result;
}
export function operationStockDecimal(value: bigint): string {
  const negative = value < 0n,
    magnitude = negative ? -value : value;
  const fraction = (magnitude % 1000000n)
    .toString()
    .padStart(6, '0')
    .replace(/0+$/, '');
  return (
    (negative ? '-' : '') +
    (magnitude / 1000000n).toString() +
    (fraction ? '.' + fraction : '')
  );
}
const nonnegative = operationStockAggregateDecimalSchema.refine(
  (x) => operationStockScaled(x) >= 0n,
);
const canonicalNonnegative = nonnegative.refine(
  (x) => operationStockDecimal(operationStockScaled(x)) === x,
);
const positive = operationStockFinanceDecimalSchema.refine(
  (x) => operationStockScaled(x) > 0n,
);
const nonzero = operationStockFinanceDecimalSchema.refine(
  (x) => operationStockScaled(x) !== 0n,
);
const reason = text.refine(
  (x) =>
    x === asciiTrim(x) &&
    Array.from(x).length >= 3 &&
    Array.from(x).length <= 3000,
);
const title = text.refine(
  (x) =>
    Array.from(asciiTrim(x)).length >= 1 &&
    Array.from(asciiTrim(x)).length <= 200,
);
export const operationStockScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('project'), projectId: uuid }).strict(),
  z.object({ kind: z.literal('company'), projectId: z.null() }).strict(),
]);
export const operationStockOwnerSchema = z
  .object({ organizationId: uuid, actorId: uuid, projectId: nullableUuid })
  .strict();
export const operationStockIdentitySchema = z
  .object({
    operation: operationStockActionSchema,
    projectId: nullableUuid,
    mode: z.literal('creation'),
    recordId: uuid,
  })
  .strict()
  .refine(
    (x) =>
      x.projectId !== null ||
      (OPERATION_STOCK_COMPANY_ACTIONS as readonly string[]).includes(
        x.operation,
      ),
  );
export const operationStockFieldPolicySchema = z
  .object({
    blankMovementDate: z.literal('server_current_date'),
    futureMovementDate: z.literal(false),
    reason: z.literal('trim_ascii_spaces'),
    blankReceivedBy: z.literal('empty'),
    issueReceivedByRequiredInForm: z.literal(true),
    canonicalIssueReceivedByRequired: z.literal(false),
    countZeroDelta: z.literal('record_without_movements'),
    existingTransactions: z.literal('immutable'),
  })
  .strict();
export const operationStockDocumentCommitmentSchema = z
  .object({ version: z.literal(1), sha256: operationStockHashSchema })
  .strict();
const json: z.ZodType<OperationStockJson> = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.number().finite(),
    text,
    z.array(json),
    z.record(z.string(), json),
  ]),
);
const business = z
  .object({
    name: text,
    legal_name: text,
    address: json,
    phone: text,
    email: text,
    tax_identifier: text,
    logo_data_uri: text.nullable(),
  })
  .strict();
export const operationStockDocumentHeaderSchema = z.union([
  z
    .object({
      business,
      project: z
        .object({ name: text, code: text, site_address: json })
        .strict(),
    })
    .strict(),
  z.object({ business: z.object({ name: text }).strict() }).strict(),
]);
export const operationStockDocumentInputsSchema = z
  .object({
    header: operationStockDocumentHeaderSchema,
    issuedBy: text.nullable(),
  })
  .strict()
  .refine((x) => operationStockBytes(x) <= OPERATION_STOCK_MAX_RETAINED_BYTES);
const docFields = {
  number: text,
  kind: operationStockKindSchema,
  date: operationStockDateSchema,
  material: text,
  quantity: nonnegative,
  unit: text,
  source: text.nullable(),
  destination: text.nullable(),
  reason,
  issued_by: text.nullable(),
  received_by: text,
};
export const operationStockDocumentSchema = z.union([
  z
    .object({
      ...docFields,
      business,
      project: z
        .object({ name: text, code: text, site_address: json })
        .strict(),
    })
    .strict(),
  z
    .object({ ...docFields, business: z.object({ name: text }).strict() })
    .strict(),
]);
export const operationStockDocumentWitnessSchema = z
  .object({
    nonce: operationStockHashSchema,
    inputsText: z
      .string()
      .max(OPERATION_STOCK_MAX_RETAINED_BYTES)
      .refine(operationStockScalar),
  })
  .strict()
  .refine((x) => {
    try {
      return (
        operationStockDocumentInputsSchema.safeParse(JSON.parse(x.inputsText))
          .success &&
        new TextEncoder().encode(x.inputsText).length <=
          OPERATION_STOCK_MAX_RETAINED_BYTES
      );
    } catch {
      return false;
    }
  });
const audit = {
  version,
  created_by: nullableUuid,
  created_at: operationStockTimestampSchema,
  updated_at: operationStockTimestampSchema,
};
export const operationStockRecordSchema = z
  .object({
    ...audit,
    id: uuid,
    organization_id: uuid,
    project_id: nullableUuid,
    number: text,
    kind: operationStockKindSchema,
    source_location_id: nullableUuid,
    destination_location_id: nullableUuid,
    request_item_id: nullableUuid,
    original_transaction_id: nullableUuid,
    area_id: nullableUuid,
    task_id: nullableUuid,
    work_package_id: nullableUuid,
    estimate_line_id: nullableUuid,
    movement_date: operationStockDateSchema,
    reason,
    received_by: text,
    idempotency_key: uuid,
    request_hash: z.string().regex(/^[0-9a-f]{32}$/),
    document_snapshot: operationStockDocumentSchema,
  })
  .strict()
  .refine(
    (x) =>
      x.document_snapshot.number === x.number &&
      x.document_snapshot.kind === x.kind &&
      x.document_snapshot.date === x.movement_date &&
      x.document_snapshot.reason === x.reason &&
      (x.project_id === null
        ? !('project' in x.document_snapshot)
        : 'project' in x.document_snapshot) &&
      (x.project_id !== null ||
        ['transfer', 'adjustment', 'count', 'reversal'].includes(x.kind)),
  );
export const operationStockMovementSchema = z
  .object({
    ...audit,
    id: uuid,
    organization_id: uuid,
    project_id: nullableUuid,
    transaction_id: uuid,
    lot_id: uuid,
    location_id: uuid,
    quantity: nonzero,
  })
  .strict();
export const operationStockLotSchema = z
  .object({
    ...audit,
    id: uuid,
    organization_id: uuid,
    receipt_item_id: uuid,
    variant_id: uuid,
    unit: text,
    received_quantity: positive,
    label: text,
  })
  .strict();
export const operationStockLocationSchema = z
  .object({
    ...audit,
    id: uuid,
    organization_id: uuid,
    name: title,
    kind: z.enum([
      'central_store',
      'warehouse',
      'workshop',
      'project_site',
      'other',
    ]),
    site_project_id: nullableUuid,
    active: z.boolean(),
    notes: text,
  })
  .strict()
  .refine((x) => (x.kind === 'project_site') === (x.site_project_id !== null));
function proof<K extends string>(kind: K) {
  return z
    .object({ kind: z.literal(kind), id: uuid, version, context: token })
    .strict();
}
function opaqueProof<K extends string>(kind: K) {
  return z
    .object({
      kind: z.literal(kind),
      id: uuid,
      version: z.null(),
      context: token,
    })
    .strict();
}
export const operationStockReceiptProofSchema = opaqueProof('receipt');
export const operationStockLotProofSchema = proof('lot');
export const operationStockLocationProofSchema = proof('location');
export const operationStockRequestItemProofSchema = proof('request_item');
export const operationStockIssueProofSchema = proof('original_issue');
export const operationStockReversalProofSchema = proof('reversal');
export const operationStockAreaProofSchema = proof('area');
export const operationStockTaskProofSchema = proof('task');
export const operationStockPackageProofSchema = proof('package');
export const operationStockEstimateLineProofSchema =
  opaqueProof('estimate_line');
export const operationStockBalanceProofSchema = z
  .object({
    kind: z.literal('balance'),
    id: uuid,
    version: z.null(),
    context: token,
    lotId: uuid,
    locationId: uuid,
  })
  .strict();
export const operationStockBalanceInventoryProofSchema =
  opaqueProof('balance_inventory');
export const operationStockBalanceSelectionSchema = z.discriminatedUnion(
  'kind',
  [
    z
      .object({
        kind: z.literal('known'),
        proof: operationStockBalanceProofSchema,
      })
      .strict(),
    z
      .object({
        kind: z.literal('absent'),
        lotId: uuid,
        locationId: uuid,
        inventory: operationStockBalanceInventoryProofSchema,
      })
      .strict()
      .refine((x) => x.inventory.id === x.lotId),
  ],
);
const optionals = {
  area: operationStockAreaProofSchema.nullable(),
  task: operationStockTaskProofSchema.nullable(),
  package: operationStockPackageProofSchema.nullable(),
  estimateLine: operationStockEstimateLineProofSchema.nullable(),
};
const out = {
  ...optionals,
  lot: operationStockLotProofSchema,
  source: operationStockLocationProofSchema,
  sourceBalance: operationStockBalanceSelectionSchema,
};
const pair = { ...out, destination: operationStockLocationProofSchema };
export const operationStockSelectionSchema = z
  .discriminatedUnion('operation', [
    z
      .object({
        operation: z.literal('stock_purchase_receipt'),
        ...optionals,
        receipt: operationStockReceiptProofSchema,
        destination: operationStockLocationProofSchema,
      })
      .strict(),
    z.object({ operation: z.literal('stock_transfer'), ...pair }).strict(),
    z
      .object({
        operation: z.literal('stock_issue_to_site'),
        ...pair,
        requestItem: operationStockRequestItemProofSchema,
      })
      .strict(),
    z
      .object({
        operation: z.literal('stock_return_from_site'),
        ...pair,
        originalIssue: operationStockIssueProofSchema,
      })
      .strict(),
    z.object({ operation: z.literal('stock_consumption'), ...out }).strict(),
    z.object({ operation: z.literal('stock_scrap'), ...out }).strict(),
    z.object({ operation: z.literal('stock_damage'), ...out }).strict(),
    z.object({ operation: z.literal('stock_adjustment'), ...out }).strict(),
    z.object({ operation: z.literal('stock_count'), ...out }).strict(),
    z
      .object({
        operation: z.literal('stock_reversal'),
        original: operationStockReversalProofSchema,
      })
      .strict(),
  ])
  .refine((x) => {
    if (!('sourceBalance' in x)) return true;
    const b = x.sourceBalance;
    return (
      (b.kind === 'known' ? b.proof.lotId : b.lotId) === x.lot.id &&
      (b.kind === 'known' ? b.proof.locationId : b.locationId) === x.source.id
    );
  });
export const operationStockTargetSchema = z
  .object({
    transactionId: z.null(),
    context: token,
    selection: operationStockSelectionSchema,
  })
  .strict() as z.ZodType<OperationStockTarget>;
function fragment<P extends z.ZodType, B extends z.ZodType>(p: P, b: B) {
  return z
    .object({
      baseContext: token,
      proof: p,
      eligible: z.literal(true),
      body: b,
    })
    .strict();
}
export const operationStockReceiptFragmentSchema = fragment(
  operationStockReceiptProofSchema,
  z
    .object({
      receiptId: uuid,
      receiptNumber: text,
      projectId: uuid,
      poId: uuid,
      poItemId: uuid,
      variantId: uuid,
      unit: text,
      label: text,
      acceptedQuantity: positive,
      unposted: z.literal(true),
    })
    .strict(),
);
export const operationStockLotFragmentSchema = fragment(
  operationStockLotProofSchema,
  z.object({ record: operationStockLotSchema }).strict(),
).refine(
  (x) =>
    x.proof.id === x.body.record.id &&
    x.proof.version === x.body.record.version,
);
export const operationStockLocationFragmentSchema = fragment(
  operationStockLocationProofSchema,
  z.object({ record: operationStockLocationSchema }).strict(),
).refine(
  (x) =>
    x.proof.id === x.body.record.id &&
    x.proof.version === x.body.record.version &&
    x.body.record.active,
);
export const operationStockRequestItemFragmentSchema = fragment(
  operationStockRequestItemProofSchema,
  z
    .object({
      requestId: uuid,
      requestNumber: text,
      requestVersion: version,
      status: z.enum(['approved', 'partially_issued']),
      projectId: uuid,
      sourceLocationId: uuid,
      destinationLocationId: uuid,
      variantId: uuid,
      unit: text,
      quantity: positive,
      approvedQuantity: nonnegative,
      issuedQuantity: canonicalNonnegative,
      remainingQuantity: canonicalNonnegative,
    })
    .strict(),
).refine(
  (x) =>
    operationStockScaled(x.body.approvedQuantity) <=
      operationStockScaled(x.body.quantity) &&
    operationStockScaled(x.body.remainingQuantity) ===
      operationStockScaled(x.body.approvedQuantity) -
        operationStockScaled(x.body.issuedQuantity),
);
const movements = z
  .array(operationStockMovementSchema)
  .max(OPERATION_STOCK_MAX_MOVEMENTS)
  .refine(
    (x) =>
      unique(x, (y) => y.id) &&
      unique(x, (y) => y.lot_id + ':' + y.location_id),
  );
const movementOwner = (
  record: z.infer<typeof operationStockRecordSchema>,
  rows: z.infer<typeof movements>,
) =>
  rows.every(
    (x) =>
      x.transaction_id === record.id &&
      x.organization_id === record.organization_id &&
      x.project_id === record.project_id,
  );
export const operationStockIssueFragmentSchema = fragment(
  operationStockIssueProofSchema,
  z
    .object({
      record: operationStockRecordSchema,
      movements,
      unreversed: z.literal(true),
      returns: z
        .array(
          z.object({ lotId: uuid, quantity: canonicalNonnegative }).strict(),
        )
        .max(OPERATION_STOCK_MAX_MOVEMENTS),
    })
    .strict(),
).refine(
  (x) =>
    x.body.record.kind === 'issue_to_site' &&
    x.proof.id === x.body.record.id &&
    x.proof.version === x.body.record.version &&
    movementOwner(x.body.record, x.body.movements) &&
    unique(x.body.returns, (y) => y.lotId),
);
export const operationStockBalanceFragmentSchema = fragment(
  operationStockBalanceProofSchema,
  z
    .object({
      lotId: uuid,
      locationId: uuid,
      quantity: canonicalNonnegative,
    })
    .strict(),
).refine(
  (x) =>
    x.proof.lotId === x.body.lotId && x.proof.locationId === x.body.locationId,
);
export const operationStockBalanceInventoryFragmentSchema = fragment(
  operationStockBalanceInventoryProofSchema,
  z
    .object({
      lotId: uuid,
      complete: z.literal(true),
      knownLocationIds: z
        .array(uuid)
        .max(OPERATION_STOCK_MAX_CHOICES)
        .refine(
          (x) =>
            unique(x, (y) => y) && x.every((v, i) => i === 0 || x[i - 1]! < v),
        ),
    })
    .strict(),
).refine((x) => x.proof.id === x.body.lotId);
export const operationStockBalanceEvidenceSchema = z.discriminatedUnion(
  'kind',
  [
    z
      .object({
        kind: z.literal('known'),
        fragment: operationStockBalanceFragmentSchema,
      })
      .strict(),
    z
      .object({
        kind: z.literal('absent'),
        lotId: uuid,
        locationId: uuid,
        inventory: operationStockBalanceInventoryFragmentSchema,
      })
      .strict()
      .refine(
        (x) =>
          x.lotId === x.inventory.proof.id &&
          !x.inventory.body.knownLocationIds.includes(x.locationId),
      ),
  ],
);
export const operationStockReversalFragmentSchema = fragment(
  operationStockReversalProofSchema,
  z
    .object({
      record: operationStockRecordSchema,
      movements,
      unreversed: z.literal(true),
      noUnreversedReturns: z.literal(true),
      locations: z
        .array(operationStockLocationFragmentSchema)
        .max(OPERATION_STOCK_MAX_MOVEMENTS),
      withdrawals: z
        .array(operationStockBalanceFragmentSchema)
        .max(OPERATION_STOCK_MAX_MOVEMENTS),
    })
    .strict(),
).refine((x) => {
  const b = x.body;
  if (
    b.record.kind === 'reversal' ||
    x.proof.id !== b.record.id ||
    x.proof.version !== b.record.version ||
    !movementOwner(b.record, b.movements) ||
    !unique(b.locations, (y) => y.proof.id) ||
    !unique(b.withdrawals, (y) => y.proof.lotId + ':' + y.proof.locationId)
  )
    return false;
  const locations = [...new Set(b.movements.map((y) => y.location_id))].sort();
  if (
    !exact(locations, b.locations.map((y) => y.proof.id).sort()) ||
    b.locations.some(
      (y) =>
        y.baseContext !== x.baseContext ||
        y.body.record.organization_id !== b.record.organization_id ||
        (y.body.record.site_project_id !== null &&
          y.body.record.site_project_id !== b.record.project_id),
    )
  )
    return false;
  const withdrawals = b.movements.filter(
    (y) => operationStockScaled(y.quantity) > 0n,
  );
  return (
    withdrawals.length === b.withdrawals.length &&
    withdrawals.every((y) =>
      b.withdrawals.some(
        (v) =>
          v.baseContext === x.baseContext &&
          v.proof.lotId === y.lot_id &&
          v.proof.locationId === y.location_id &&
          operationStockScaled(v.body.quantity) >=
            operationStockScaled(y.quantity),
      ),
    )
  );
});
export const operationStockAreaFragmentSchema = fragment(
  operationStockAreaProofSchema,
  z.object({ name: text }).strict(),
);
export const operationStockTaskFragmentSchema = fragment(
  operationStockTaskProofSchema,
  z.object({ title: text }).strict(),
);
export const operationStockPackageFragmentSchema = fragment(
  operationStockPackageProofSchema,
  z.object({ name: text }).strict(),
);
export const operationStockEstimateLineFragmentSchema = fragment(
  operationStockEstimateLineProofSchema,
  z
    .object({
      description: text,
      projectId: uuid,
      variantId: nullableUuid,
      purchaseUnit: text,
    })
    .strict(),
);
export const operationStockChoiceSchemas = {
  receipts: operationStockReceiptFragmentSchema,
  lots: operationStockLotFragmentSchema,
  locations: operationStockLocationFragmentSchema,
  requestItems: operationStockRequestItemFragmentSchema,
  issues: operationStockIssueFragmentSchema,
  reversals: operationStockReversalFragmentSchema,
  areas: operationStockAreaFragmentSchema,
  tasks: operationStockTaskFragmentSchema,
  packages: operationStockPackageFragmentSchema,
  estimateLines: operationStockEstimateLineFragmentSchema,
  balances: operationStockBalanceFragmentSchema,
  balanceInventories: operationStockBalanceInventoryFragmentSchema,
} as const;
const choiceShape = Object.fromEntries(
  Object.entries(operationStockChoiceSchemas).map(([key, schema]) => [
    key,
    z
      .array(schema)
      .max(OPERATION_STOCK_MAX_CHOICES)
      .refine((x) => unique(x, (y) => y.proof.id))
      .nullable(),
  ]),
);
export const operationStockChoicesSchema = z
  .object(choiceShape)
  .strict() as unknown as z.ZodType<OperationStockChoices>;
export const operationStockBaseSchema = z
  .object({
    operation: operationStockActionSchema,
    context: token,
    fragmentContext: token,
    canCreate: z.boolean(),
    blockers: z.array(z.string().max(2000)).max(30),
    documentCommitment: operationStockDocumentCommitmentSchema.nullable(),
  })
  .strict()
  .refine(
    (x) =>
      (x.operation === 'stock_reversal') === (x.documentCommitment === null) &&
      (!x.canCreate || x.blockers.length === 0),
  );
export const operationStockFragmentsSchema = z
  .object({
    receipt: operationStockReceiptFragmentSchema.nullable(),
    lot: operationStockLotFragmentSchema.nullable(),
    source: operationStockLocationFragmentSchema.nullable(),
    destination: operationStockLocationFragmentSchema.nullable(),
    requestItem: operationStockRequestItemFragmentSchema.nullable(),
    originalIssue: operationStockIssueFragmentSchema.nullable(),
    original: operationStockReversalFragmentSchema.nullable(),
    area: operationStockAreaFragmentSchema.nullable(),
    task: operationStockTaskFragmentSchema.nullable(),
    package: operationStockPackageFragmentSchema.nullable(),
    estimateLine: operationStockEstimateLineFragmentSchema.nullable(),
    sourceBalance: operationStockBalanceEvidenceSchema.nullable(),
  })
  .strict() as z.ZodType<OperationStockFragments>;
const reviewShape = {
  organizationId: uuid,
  actorId: uuid,
  projectId: nullableUuid,
  operation: operationStockActionSchema,
  fieldPolicy: operationStockFieldPolicySchema,
  base: operationStockBaseSchema,
  fragments: operationStockFragmentsSchema,
};
function reviewValid(x: OperationStockReview): boolean {
  if (
    x.operation !== x.base.operation ||
    (x.projectId === null &&
      !(OPERATION_STOCK_COMPANY_ACTIONS as readonly string[]).includes(
        x.operation,
      ))
  )
    return false;
  const f = x.fragments;
  const allowed =
    x.operation === 'stock_reversal'
      ? ['original']
      : [
          'area',
          'task',
          'package',
          'estimateLine',
          ...(x.operation === 'stock_purchase_receipt'
            ? ['receipt', 'destination']
            : [
                'lot',
                'source',
                'sourceBalance',
                ...([
                  'stock_transfer',
                  'stock_issue_to_site',
                  'stock_return_from_site',
                ].includes(x.operation)
                  ? ['destination']
                  : []),
                ...(x.operation === 'stock_issue_to_site'
                  ? ['requestItem']
                  : []),
                ...(x.operation === 'stock_return_from_site'
                  ? ['originalIssue']
                  : []),
              ]),
        ];
  if (
    Object.entries(f).some(
      ([key, entry]) => entry !== null && !allowed.includes(key),
    )
  )
    return false;
  for (const [key, entry] of Object.entries(f)) {
    if (!entry) continue;
    const fragment =
      key === 'sourceBalance'
        ? f.sourceBalance?.kind === 'known'
          ? f.sourceBalance.fragment
          : f.sourceBalance?.inventory
        : entry;
    if (
      !fragment ||
      !('baseContext' in fragment) ||
      fragment.baseContext !== x.base.fragmentContext
    )
      return false;
  }
  for (const entry of [
    f.lot?.body.record,
    f.source?.body.record,
    f.destination?.body.record,
  ]) {
    if (entry && entry.organization_id !== x.organizationId) return false;
  }
  for (const entry of [f.original?.body.record, f.originalIssue?.body.record]) {
    if (
      entry &&
      (entry.organization_id !== x.organizationId ||
        entry.project_id !== x.projectId)
    )
      return false;
  }
  return (
    (!f.source ||
      f.source.body.record.site_project_id === null ||
      f.source.body.record.site_project_id === x.projectId) &&
    (!f.destination ||
      f.destination.body.record.site_project_id === null ||
      f.destination.body.record.site_project_id === x.projectId) &&
    (x.projectId !== null ||
      (!f.area && !f.task && !f.package && !f.estimateLine)) &&
    (!f.receipt || f.receipt.body.projectId === x.projectId) &&
    (!f.requestItem || f.requestItem.body.projectId === x.projectId) &&
    (!f.estimateLine || f.estimateLine.body.projectId === x.projectId)
  );
}
export function operationStockSelectionFromFragments(
  operation: OperationStockAction,
  f: OperationStockFragments,
): OperationStockSelection | null {
  let value: unknown;
  const optional = {
    area: f.area?.proof ?? null,
    task: f.task?.proof ?? null,
    package: f.package?.proof ?? null,
    estimateLine: f.estimateLine?.proof ?? null,
  };
  const balance =
    f.sourceBalance?.kind === 'known'
      ? { kind: 'known', proof: f.sourceBalance.fragment.proof }
      : f.sourceBalance?.kind === 'absent'
        ? {
            kind: 'absent',
            lotId: f.sourceBalance.lotId,
            locationId: f.sourceBalance.locationId,
            inventory: f.sourceBalance.inventory.proof,
          }
        : null;
  const outgoing = {
    ...optional,
    lot: f.lot?.proof,
    source: f.source?.proof,
    sourceBalance: balance,
  };
  if (operation === 'stock_reversal')
    value = { operation, original: f.original?.proof };
  else if (operation === 'stock_purchase_receipt')
    value = {
      operation,
      ...optional,
      receipt: f.receipt?.proof,
      destination: f.destination?.proof,
    };
  else
    value = {
      operation,
      ...outgoing,
      ...([
        'stock_transfer',
        'stock_issue_to_site',
        'stock_return_from_site',
      ].includes(operation)
        ? { destination: f.destination?.proof }
        : {}),
      ...(operation === 'stock_issue_to_site'
        ? { requestItem: f.requestItem?.proof }
        : {}),
      ...(operation === 'stock_return_from_site'
        ? { originalIssue: f.originalIssue?.proof }
        : {}),
    };
  const parsed = operationStockSelectionSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
export const operationStockReviewSchema = z
  .object(reviewShape)
  .strict()
  .refine(
    (x) =>
      reviewValid(x as OperationStockReview) &&
      operationStockBytes(x) <= OPERATION_STOCK_MAX_RETAINED_BYTES,
  ) as z.ZodType<OperationStockReview>;
export const operationStockSourceSchema = z
  .object({ ...reviewShape, target: operationStockTargetSchema })
  .strict()
  .refine(
    (x) =>
      reviewValid(x as OperationStockReview) &&
      x.base.canCreate &&
      x.target.context === x.base.context &&
      x.target.selection.operation === x.operation &&
      exact(
        x.target.selection,
        operationStockSelectionFromFragments(x.operation, x.fragments),
      ) &&
      operationStockBytes(x) <= OPERATION_STOCK_MAX_RETAINED_BYTES,
  ) as z.ZodType<OperationStockSource>;
export const operationStockContextSchema = z
  .object({
    organizationId: uuid,
    actorId: uuid,
    projectId: nullableUuid,
    scope: operationStockScopeSchema,
    access: z
      .object({
        schemaVersion: z.literal(1),
        complete: z.boolean(),
        view: z.boolean(),
        submit: z.boolean(),
      })
      .strict(),
    fieldPolicy: operationStockFieldPolicySchema,
    authorityContext: token.nullable(),
    bases: z
      .array(operationStockBaseSchema)
      .max(OPERATION_STOCK_ACTIONS.length),
    choices: operationStockChoicesSchema,
    reason: z.string().max(2000).nullable(),
  })
  .strict()
  .refine((x) => {
    if (
      x.scope.projectId !== x.projectId ||
      operationStockBytes(x) > OPERATION_STOCK_MAX_CONTEXT_BYTES
    )
      return false;
    const fragments = (
      Object.values(x.choices) as (OperationStockFragment[] | null)[]
    ).flatMap((y) => y ?? []);
    if (
      fragments.length + x.bases.length >
      OPERATION_STOCK_MAX_INDEX_ENTRIES - 1
    )
      return false;
    if (!x.access.complete)
      return (
        !x.access.submit &&
        x.authorityContext === null &&
        x.bases.length === 0 &&
        fragments.length === 0 &&
        Object.values(x.choices).every((y) => y === null) &&
        x.reason !== null
      );
    if (
      !x.access.view ||
      x.authorityContext === null ||
      !unique(x.bases, (y) => y.operation)
    )
      return false;
    const expected =
      x.projectId === null
        ? OPERATION_STOCK_COMPANY_ACTIONS
        : OPERATION_STOCK_ACTIONS;
    if (
      !exact([...expected].sort(), x.bases.map((y) => y.operation).sort()) ||
      x.bases.some((y) => y.fragmentContext !== x.authorityContext) ||
      fragments.some((y) => y.baseContext !== x.authorityContext) ||
      x.access.submit !== x.bases.some((y) => y.canCreate)
    )
      return false;
    if (
      !unique(
        x.choices.balances ?? [],
        (y) => y.proof.lotId + ':' + y.proof.locationId,
      )
    )
      return false;
    return (x.choices.balanceInventories ?? []).every(
      (inventory) =>
        (x.choices.balances ?? [])
          .filter((y) => y.proof.lotId === inventory.proof.id)
          .map((y) => y.proof.locationId)
          .sort()
          .join(',') === inventory.body.knownLocationIds.join(','),
    );
  }) as z.ZodType<OperationStockContext>;

export const operationStockChoiceProofSchemas = {
  receipts: operationStockReceiptProofSchema,
  lots: operationStockLotProofSchema,
  locations: operationStockLocationProofSchema,
  requestItems: operationStockRequestItemProofSchema,
  issues: operationStockIssueProofSchema,
  reversals: operationStockReversalProofSchema,
  areas: operationStockAreaProofSchema,
  tasks: operationStockTaskProofSchema,
  packages: operationStockPackageProofSchema,
  estimateLines: operationStockEstimateLineProofSchema,
  balances: operationStockBalanceProofSchema,
  balanceInventories: operationStockBalanceInventoryProofSchema,
} as const;
export const operationStockChoiceIndexSchema = z
  .object(
    Object.fromEntries(
      Object.entries(operationStockChoiceProofSchemas).map(([key, schema]) => [
        key,
        z
          .array(
            z
              .object({
                baseContext: token,
                proof: schema,
                eligible: z.literal(true),
                label: text,
                fragmentHash: operationStockHashSchema,
                fragmentBytes: z
                  .number()
                  .int()
                  .positive()
                  .max(OPERATION_STOCK_MAX_CONTEXT_BYTES),
              })
              .strict(),
          )
          .max(OPERATION_STOCK_MAX_CHOICES)
          .refine((x) => unique(x, (y) => y.proof.id))
          .nullable(),
      ]),
    ),
  )
  .strict() as unknown as z.ZodType<OperationStockChoiceIndex>;
