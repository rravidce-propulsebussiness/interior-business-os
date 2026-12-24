import { z } from 'zod';
import {
  operationStockCanonicalInput,
  operationStockCommandSchema,
  operationStockOriginalSchema,
  parseOperationStockForm,
} from './operation-stock-command';
import {
  operationStockActionSchema,
  operationStockBytes,
  operationStockChoiceIndexSchema,
  operationStockContextSchema,
  operationStockDecimal,
  operationStockDocumentCommitmentSchema,
  operationStockDocumentInputsSchema,
  operationStockDocumentWitnessSchema,
  operationStockFinanceDecimalSchema,
  operationStockIdentitySchema,
  operationStockKindSchema,
  operationStockMovementSchema,
  operationStockRecordSchema,
  operationStockReviewSchema,
  operationStockScaled,
  operationStockSelectionFromFragments,
  operationStockSourceSchema,
  operationStockStable,
  operationStockTargetSchema,
  operationStockUuidSchema,
} from './operation-stock-schema';
import {
  OPERATION_STOCK_DOCUMENT_DOMAIN,
  OPERATION_STOCK_MAX_MOVEMENTS,
  OPERATION_STOCK_MAX_RETAINED_BYTES,
  type OperationStockAction,
  type OperationStockChoiceIndex,
  type OperationStockChoices,
  type OperationStockCommand,
  type OperationStockContext,
  type OperationStockDocument,
  type OperationStockDocumentWitness,
  type OperationStockForm,
  type OperationStockFragment,
  type OperationStockFragments,
  type OperationStockIdentity,
  type OperationStockKind,
  type OperationStockReceipt,
  type OperationStockReview,
  type OperationStockSource,
  type OperationStockTarget,
} from './operation-stock-types';

export * from './operation-stock-schema';
export type OperationStockRawForm = OperationStockForm;
export type OperationStockWorkspaceProps = OperationStockContext;
export type OperationStockIndex = OperationStockContext;
export type OperationStockOriginalSource = OperationStockSource;
export const operationStockOriginalSourceSchema = operationStockSourceSchema;
export const sameOperationStockForm = (
  a: OperationStockForm | null,
  b: OperationStockForm | null,
) => operationStockStable(a) === operationStockStable(b);
export const sameOperationStockTarget = (
  a: OperationStockTarget | null,
  b: OperationStockTarget | null,
) => operationStockStable(a) === operationStockStable(b);
export const sameOperationStockSource = (
  a: OperationStockSource | null,
  b: OperationStockSource | null,
) => operationStockStable(a) === operationStockStable(b);
export const sameOperationStockReview = (
  a: OperationStockReview | null,
  b: OperationStockReview | null,
) => operationStockStable(a) === operationStockStable(b);
export const sameOperationStockChoices = (
  a: OperationStockChoices,
  b: OperationStockChoices,
) => operationStockStable(a) === operationStockStable(b);
export const sameOperationStockOriginalSource = sameOperationStockSource;
export const operationStockOriginalSource = (source: OperationStockSource) =>
  operationStockSourceSchema.parse(source);
const same = (a: unknown, b: unknown) =>
  operationStockStable(a) === operationStockStable(b);
export function operationStockTitle(operation: OperationStockAction): string {
  const labels: Record<OperationStockAction, string> = {
    stock_purchase_receipt: 'Receive purchased stock',
    stock_transfer: 'Transfer stock',
    stock_issue_to_site: 'Issue stock to site',
    stock_return_from_site: 'Return stock from site',
    stock_consumption: 'Record consumption',
    stock_scrap: 'Record scrap',
    stock_damage: 'Record damage',
    stock_adjustment: 'Adjust stock',
    stock_count: 'Count stock',
    stock_reversal: 'Reverse stock movement',
  };
  return labels[operation];
}
export function operationStockPhase(status: string): string {
  return (
    (
      {
        draft: 'Saved on this phone',
        pending: 'Queued on this phone',
        sending: 'Checking original delivery',
        review: 'Needs review',
        done: 'Acknowledged',
        cancelled: 'Cancelled before dispatch',
      } as Record<string, string>
    )[status] ?? 'Needs review'
  );
}
export function operationStockKey(identity: OperationStockIdentity): string {
  const i = operationStockIdentitySchema.parse(identity);
  return [i.operation, i.projectId ?? 'company', i.mode, i.recordId].join(':');
}
export function operationStockTargetBelongs(
  identity: OperationStockIdentity,
  target: OperationStockTarget,
): boolean {
  return (
    operationStockIdentitySchema.safeParse(identity).success &&
    operationStockTargetSchema.safeParse(target).success &&
    target.selection.operation === identity.operation &&
    target.transactionId === null
  );
}
export function operationStockOriginalSourceBelongs(
  source: OperationStockSource,
  target: OperationStockTarget,
  projectId: string | null,
  operation: OperationStockAction,
): boolean {
  return (
    operationStockSourceSchema.safeParse(source).success &&
    source.operation === operation &&
    source.projectId === projectId &&
    sameOperationStockTarget(source.target, target)
  );
}
export function parseOperationStockRaw(
  operation: OperationStockAction,
  value: unknown,
): OperationStockForm | null {
  return parseOperationStockForm(operation, value);
}
export function operationStockEmptyChoices(): OperationStockChoices {
  return {
    receipts: null,
    lots: null,
    locations: null,
    requestItems: null,
    issues: null,
    reversals: null,
    areas: null,
    tasks: null,
    packages: null,
    estimateLines: null,
    balances: null,
    balanceInventories: null,
  };
}
export function operationStockIndex(
  value: unknown,
): OperationStockContext | null {
  const result = operationStockContextSchema.safeParse(value);
  return result.success ? result.data : null;
}
export function operationStockChoiceLabel(
  fragment: OperationStockFragment,
): string {
  const body = fragment.body;
  if ('record' in body) {
    const row = body.record;
    return 'number' in row ? row.number : 'label' in row ? row.label : row.name;
  }
  if ('receiptNumber' in body) return body.receiptNumber + ' — ' + body.label;
  if ('requestNumber' in body) return body.requestNumber;
  if ('name' in body) return body.name;
  if ('title' in body) return body.title;
  if ('description' in body) return body.description;
  if ('quantity' in body)
    return body.lotId + ' @ ' + body.locationId + ' — ' + body.quantity;
  return body.lotId;
}
const find = <T extends { proof: { id: string } }>(
  rows: T[] | null,
  raw: string,
): T | null => {
  const id = operationStockUuidSchema.safeParse(raw.toLowerCase());
  return id.success
    ? (rows?.find((x) => x.proof.id === id.data) ?? null)
    : null;
};
export function operationStockEmptyFragments(): OperationStockFragments {
  return {
    receipt: null,
    lot: null,
    source: null,
    destination: null,
    requestItem: null,
    originalIssue: null,
    original: null,
    area: null,
    task: null,
    package: null,
    estimateLine: null,
    sourceBalance: null,
  };
}
/** Explicit review captures selected bodies. Raw save must retain its previous review verbatim. */
export function reviewOperationStock(
  context: OperationStockContext,
  identity: OperationStockIdentity,
  values: OperationStockForm,
): OperationStockReview | null {
  const scope = operationStockIndex(context),
    raw = parseOperationStockRaw(identity.operation, values);
  if (
    !scope ||
    !scope.access.view ||
    !scope.access.complete ||
    !raw ||
    !operationStockIdentitySchema.safeParse(identity).success ||
    identity.projectId !== scope.projectId
  )
    return null;
  const base = scope.bases.find((x) => x.operation === identity.operation);
  if (!base) return null;
  const f = operationStockEmptyFragments(),
    c = scope.choices;
  if ('receipt_item_id' in raw)
    f.receipt = find(c.receipts, raw.receipt_item_id);
  if ('lot_id' in raw) f.lot = find(c.lots, raw.lot_id);
  if ('source_location_id' in raw)
    f.source = find(c.locations, raw.source_location_id);
  if ('destination_location_id' in raw)
    f.destination = find(c.locations, raw.destination_location_id);
  if ('request_item_id' in raw)
    f.requestItem = find(c.requestItems, raw.request_item_id);
  if ('original_transaction_id' in raw) {
    if (identity.operation === 'stock_reversal')
      f.original = find(c.reversals, raw.original_transaction_id);
    else f.originalIssue = find(c.issues, raw.original_transaction_id);
  }
  if ('area_id' in raw) {
    f.area = find(c.areas, raw.area_id);
    f.task = find(c.tasks, raw.task_id);
    f.package = find(c.packages, raw.work_package_id);
    f.estimateLine = find(c.estimateLines, raw.estimate_line_id);
  }
  if (f.lot && f.source) {
    const lotId = f.lot.proof.id,
      locationId = f.source.proof.id;
    const known = c.balances?.find(
      (x) => x.proof.lotId === lotId && x.proof.locationId === locationId,
    );
    const inventory = c.balanceInventories?.find((x) => x.proof.id === lotId);
    f.sourceBalance = known
      ? { kind: 'known', fragment: known }
      : inventory && !inventory.body.knownLocationIds.includes(locationId)
        ? { kind: 'absent', lotId, locationId, inventory }
        : null;
  }
  const result = operationStockReviewSchema.safeParse({
    organizationId: scope.organizationId,
    actorId: scope.actorId,
    projectId: scope.projectId,
    operation: identity.operation,
    fieldPolicy: scope.fieldPolicy,
    base,
    fragments: f,
  });
  return result.success ? result.data : null;
}
/** Selection completion does not normalize or replace the retained raw input. */
export function composeOperationStockSource(
  review: OperationStockReview | null,
  values: OperationStockForm,
): OperationStockSource | null {
  const parsed = operationStockReviewSchema.safeParse(review);
  if (!parsed.success || !parsed.data.base.canCreate) return null;
  const r = parsed.data,
    raw = parseOperationStockRaw(r.operation, values);
  if (
    !raw ||
    (r.projectId === null
      ? raw.project_id !== ''
      : raw.project_id.toLowerCase() !== r.projectId)
  )
    return null;
  const selection = operationStockSelectionFromFragments(
    r.operation,
    r.fragments,
  );
  if (!selection) return null;
  const pairs = [
    ['receipt_item_id', r.fragments.receipt],
    ['lot_id', r.fragments.lot],
    ['source_location_id', r.fragments.source],
    ['destination_location_id', r.fragments.destination],
    ['request_item_id', r.fragments.requestItem],
    [
      'original_transaction_id',
      r.operation === 'stock_reversal'
        ? r.fragments.original
        : r.fragments.originalIssue,
    ],
    ['area_id', r.fragments.area],
    ['task_id', r.fragments.task],
    ['work_package_id', r.fragments.package],
    ['estimate_line_id', r.fragments.estimateLine],
  ] as const;
  const fields = raw as unknown as Record<string, string>;
  if (
    pairs.some(
      ([key, f]) =>
        Object.hasOwn(fields, key) &&
        (fields[key] === ''
          ? f !== null
          : !operationStockUuidSchema.safeParse(fields[key]!.toLowerCase())
              .success || f?.proof.id !== fields[key]!.toLowerCase()),
    )
  )
    return null;
  const result = operationStockSourceSchema.safeParse({
    ...r,
    target: { transactionId: null, context: r.base.context, selection },
  });
  return result.success ? result.data : null;
}
export function operationStockSourceQuantity(
  source: OperationStockSource,
  values: OperationStockForm,
): bigint {
  if (source.operation === 'stock_purchase_receipt')
    return operationStockScaled(
      source.fragments.receipt!.body.acceptedQuantity,
    );
  if (source.operation === 'stock_reversal')
    throw Error(
      'A reversal has its original movement set, not a replacement quantity.',
    );
  const raw = values as unknown as Record<string, string>;
  if (source.operation === 'stock_count') {
    const balance = source.fragments.sourceBalance;
    return (
      operationStockScaled(raw.physical_quantity!) -
      (balance?.kind === 'known'
        ? operationStockScaled(balance.fragment.body.quantity)
        : 0n)
    );
  }
  return operationStockScaled(raw.quantity!);
}
export function validateOperationStockSubmission(
  command: OperationStockCommand,
  source: OperationStockSource,
): OperationStockCommand {
  const original = operationStockCommandSchema.parse(command),
    s = operationStockSourceSchema.parse(source),
    f = s.fragments;
  const { target: capturedTarget, ...review } = s;
  if (
    !operationStockOriginalSourceBelongs(
      s,
      original.target,
      original.projectId,
      original.operation,
    ) ||
    !sameOperationStockTarget(capturedTarget, original.target) ||
    !sameOperationStockSource(
      s,
      composeOperationStockSource(review, original.values),
    )
  )
    throw Error('Review the exact selected stock source.');
  if (original.operation === 'stock_reversal') return original;
  const project = original.projectId,
    src = f.source?.body.record,
    dst = f.destination?.body.record;
  if (src && dst && src.id === dst.id)
    throw Error('Select distinct source and destination locations.');
  if (
    original.operation === 'stock_transfer' &&
    (src?.site_project_id !== null || dst?.kind === 'project_site')
  )
    throw Error('Use a linked issue or return for project-site stock.');
  if (
    [
      'stock_consumption',
      'stock_scrap',
      'stock_damage',
      'stock_return_from_site',
    ].includes(original.operation) &&
    (project === null || src?.site_project_id !== project)
  )
    throw Error('Select stock held at this project site.');
  const lot = f.lot?.body.record,
    receipt = f.receipt?.body;
  const variant = lot?.variant_id ?? receipt?.variantId,
    unit = lot?.unit ?? receipt?.unit;
  if (
    f.estimateLine &&
    (f.estimateLine.body.variantId !== variant ||
      f.estimateLine.body.purchaseUnit !== unit)
  )
    throw Error('Select an estimate line with the same material and unit.');
  const q = operationStockSourceQuantity(s, original.values);
  if (
    q !== 0n &&
    !operationStockFinanceDecimalSchema.safeParse(operationStockDecimal(q))
      .success
  )
    throw Error(
      'The resulting stock movement exceeds the canonical decimal range.',
    );
  const balance =
    f.sourceBalance?.kind === 'known'
      ? operationStockScaled(f.sourceBalance.fragment.body.quantity)
      : 0n;
  const withdrawal =
    original.operation === 'stock_adjustment' ||
    original.operation === 'stock_count'
      ? q < 0n
        ? -q
        : 0n
      : original.operation === 'stock_purchase_receipt'
        ? 0n
        : q;
  if (withdrawal > balance)
    throw Error('The reviewed location does not hold enough stock.');
  if (original.operation === 'stock_issue_to_site') {
    const request = f.requestItem!.body;
    if (
      request.projectId !== project ||
      request.sourceLocationId !== src?.id ||
      request.destinationLocationId !== dst?.id ||
      request.variantId !== variant ||
      request.unit !== unit ||
      dst?.site_project_id !== project ||
      q > operationStockScaled(request.remainingQuantity)
    )
      throw Error(
        'Select the approved matching request and its remaining quantity.',
      );
  }
  if (original.operation === 'stock_return_from_site') {
    const prior = f.originalIssue!.body;
    const issued = prior.movements.find(
      (m) => m.lot_id === lot?.id && m.location_id === src?.id,
    );
    const returned = prior.returns.find((r) => r.lotId === lot?.id);
    if (
      prior.record.project_id !== project ||
      prior.record.destination_location_id !== src?.id ||
      prior.record.source_location_id !== dst?.id ||
      !issued ||
      q + (returned ? operationStockScaled(returned.quantity) : 0n) >
        operationStockScaled(issued.quantity)
    )
      throw Error(
        'Return only the remaining quantity from this original issue.',
      );
  }
  return original;
}
export function operationStockSubmission(
  identity: OperationStockIdentity,
  values: OperationStockForm,
  review: OperationStockReview | null,
): { command: OperationStockCommand; source: OperationStockSource } {
  operationStockIdentitySchema.parse(identity);
  const source = composeOperationStockSource(review, values);
  if (
    !source ||
    source.operation !== identity.operation ||
    source.projectId !== identity.projectId ||
    !operationStockTargetBelongs(identity, source.target)
  )
    throw Error(
      'Review the selected stock references and current source before queueing.',
    );
  const command = operationStockOriginalSchema.parse({
    operation: identity.operation,
    projectId: identity.projectId,
    target: source.target,
    values,
  });
  return { command: validateOperationStockSubmission(command, source), source };
}
export function operationStockCommand(
  operation: OperationStockAction,
  projectId: string | null,
  target: OperationStockTarget,
  values: OperationStockForm,
): OperationStockCommand {
  return operationStockOriginalSchema.parse({
    operation,
    projectId,
    target,
    values,
  });
}
/** Native opens and verifies body hashes. Shared code compares only the visible metadata. */
export function operationStockChoiceIndexMatches(
  index: OperationStockChoiceIndex,
  choices: OperationStockChoices,
): boolean {
  if (!operationStockChoiceIndexSchema.safeParse(index).success) return false;
  for (const category of Object.keys(
    choices,
  ) as (keyof OperationStockChoices)[]) {
    const metadata = index[category],
      bodies = choices[category];
    if (metadata === null || bodies === null) {
      if (metadata !== null || bodies !== null) return false;
      continue;
    }
    if (metadata.length !== bodies.length) return false;
    for (const item of metadata) {
      const fragment = bodies.find((x) => x.proof.id === item.proof.id);
      if (
        !fragment ||
        item.baseContext !== fragment.baseContext ||
        item.eligible !== fragment.eligible ||
        !same(item.proof, fragment.proof) ||
        item.label !== operationStockChoiceLabel(fragment)
      )
        return false;
    }
  }
  return true;
}
const receiptShape = z
  .object({
    ok: z.literal(true),
    operation: operationStockActionSchema,
    projectId: operationStockUuidSchema.nullable(),
    submissionId: operationStockUuidSchema,
    target: operationStockTargetSchema,
    values: z.unknown(),
    result: z
      .object({
        entity: z.literal('inventory_transactions'),
        id: operationStockUuidSchema,
        kind: operationStockKindSchema,
        record: operationStockRecordSchema,
        movements: z
          .array(operationStockMovementSchema)
          .max(OPERATION_STOCK_MAX_MOVEMENTS),
        effects: z
          .object({
            lotCreated: z.boolean(),
            privateCostCreated: z.boolean(),
            countRecorded: z.boolean(),
            requestRefreshed: z.boolean(),
          })
          .strict(),
        documentCommitment: operationStockDocumentCommitmentSchema.nullable(),
        documentWitness: operationStockDocumentWitnessSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .refine((r) => {
    const result = r.result,
      row = result.record;
    if (
      operationStockBytes(r) > OPERATION_STOCK_MAX_RETAINED_BYTES ||
      !operationStockOriginalSchema.safeParse({
        operation: r.operation,
        projectId: r.projectId,
        target: r.target,
        values: r.values,
      }).success
    )
      return false;
    return (
      row.id === result.id &&
      row.kind === result.kind &&
      row.kind === r.operation.slice(6) &&
      row.project_id === r.projectId &&
      row.idempotency_key === r.submissionId &&
      row.version === 1 &&
      row.created_at === row.updated_at &&
      result.movements.every(
        (m) =>
          m.transaction_id === row.id &&
          m.organization_id === row.organization_id &&
          m.project_id === row.project_id &&
          m.version === 1 &&
          m.created_by === row.created_by &&
          m.created_at === row.created_at &&
          m.updated_at === row.updated_at,
      ) &&
      new Set(result.movements.map((m) => m.id)).size ===
        result.movements.length &&
      new Set(result.movements.map((m) => m.lot_id + ':' + m.location_id))
        .size === result.movements.length &&
      (r.operation === 'stock_reversal'
        ? result.documentCommitment === null && result.documentWitness === null
        : result.documentCommitment !== null && result.documentWitness !== null)
    );
  });
/** Shape admission alone is not an acknowledgment. Await the exact effect/witness match. */
export const operationStockReceiptSchema = receiptShape.transform(
  (r): OperationStockReceipt => ({
    ...operationStockOriginalSchema.parse({
      operation: r.operation,
      projectId: r.projectId,
      target: r.target,
      values: r.values,
    }),
    ok: true,
    submissionId: r.submissionId,
    result: r.result,
  }),
);
export async function operationStockDocumentDigest(
  witness: OperationStockDocumentWitness,
): Promise<string> {
  const w = operationStockDocumentWitnessSchema.parse(witness);
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(
        OPERATION_STOCK_DOCUMENT_DOMAIN + w.nonce + '\n' + w.inputsText,
      ),
    ),
  );
  return Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join('');
}
export async function operationStockReceiptMatches(
  value: unknown,
  original: OperationStockCommand,
  submissionId: string,
  originalSource?: OperationStockSource,
): Promise<boolean> {
  try {
    const receipt = operationStockReceiptSchema.parse(value),
      command = operationStockCommandSchema.parse(original);
    if (
      receipt.submissionId !== submissionId ||
      receipt.operation !== command.operation ||
      receipt.projectId !== command.projectId ||
      !sameOperationStockTarget(receipt.target, command.target) ||
      !sameOperationStockForm(receipt.values, command.values)
    )
      return false;
    const source = originalSource
      ? operationStockSourceSchema.parse(originalSource)
      : undefined;
    if (source) validateOperationStockSubmission(command, source);
    const input = operationStockCanonicalInput(command, submissionId),
      row = receipt.result.record,
      result = receipt.result,
      selection = command.target.selection,
      kind = command.operation.slice(6) as OperationStockKind,
      raw = command.values as unknown as Record<string, string>;
    if (
      source &&
      (row.organization_id !== source.organizationId ||
        row.created_by !== source.actorId)
    )
      return false;
    const reason = raw.reason!.replace(/^ +| +$/g, '');
    if (row.reason !== reason || row.number === '' || row.id === submissionId)
      return false;
    if (command.operation === 'stock_reversal') {
      if (
        selection.operation !== 'stock_reversal' ||
        row.original_transaction_id !== selection.original.id ||
        row.request_item_id !== null ||
        row.area_id !== null ||
        row.task_id !== null ||
        row.work_package_id !== null ||
        row.estimate_line_id !== null ||
        row.received_by !== ''
      )
        return false;
      if (source) {
        const prior = source.fragments.original!.body;
        if (
          row.source_location_id !== prior.record.destination_location_id ||
          row.destination_location_id !== prior.record.source_location_id ||
          !same(row.document_snapshot, {
            ...prior.record.document_snapshot,
            number: row.number,
            kind: 'reversal',
            reason,
            date: row.movement_date,
          })
        )
          return false;
        if (
          !movementEffects(
            result.movements,
            prior.movements.map((m) => ({
              lotId: m.lot_id,
              locationId: m.location_id,
              quantity: operationStockDecimal(
                -operationStockScaled(m.quantity),
              ),
            })),
          )
        )
          return false;
        if (
          !same(result.effects, {
            lotCreated: false,
            privateCostCreated: false,
            countRecorded: false,
            requestRefreshed: prior.record.request_item_id !== null,
          })
        )
          return false;
      } else if (
        result.effects.lotCreated ||
        result.effects.privateCostCreated ||
        result.effects.countRecorded
      )
        return false;
      return true;
    }
    if (selection.operation === 'stock_reversal') return false;
    const sourceId = 'source' in selection ? selection.source.id : null,
      destinationId =
        'destination' in selection ? selection.destination.id : null;
    if (
      row.source_location_id !== sourceId ||
      row.destination_location_id !== destinationId ||
      row.request_item_id !==
        (selection.operation === 'stock_issue_to_site'
          ? selection.requestItem.id
          : null) ||
      row.original_transaction_id !==
        (selection.operation === 'stock_return_from_site'
          ? selection.originalIssue.id
          : null) ||
      row.area_id !== (selection.area?.id ?? null) ||
      row.task_id !== (selection.task?.id ?? null) ||
      row.work_package_id !== (selection.package?.id ?? null) ||
      row.estimate_line_id !== (selection.estimateLine?.id ?? null) ||
      row.received_by !== (input.received_by ?? '') ||
      (raw.movement_date !== '' && row.movement_date !== raw.movement_date)
    )
      return false;
    if (
      !same(result.effects, {
        lotCreated: kind === 'purchase_receipt',
        privateCostCreated: kind === 'purchase_receipt',
        countRecorded: kind === 'count',
        requestRefreshed: kind === 'issue_to_site',
      })
    )
      return false;
    const commitment = result.documentCommitment,
      witness = result.documentWitness;
    if (
      !commitment ||
      !witness ||
      (source && !same(commitment, source.base.documentCommitment)) ||
      (await operationStockDocumentDigest(witness)) !== commitment.sha256
    )
      return false;
    const inputs = operationStockDocumentInputsSchema.parse(
      JSON.parse(witness.inputsText),
    );
    const f = source?.fragments,
      lot = f?.lot?.body.record,
      receiptLot = f?.receipt?.body;
    const q = source
      ? operationStockSourceQuantity(source, command.values)
      : kind === 'purchase_receipt' || kind === 'count'
        ? operationStockScaled(row.document_snapshot.quantity)
        : operationStockScaled(raw.quantity!);
    const doc: OperationStockDocument = {
      ...inputs.header,
      number: row.number,
      kind,
      date: row.movement_date,
      material:
        lot?.label ?? receiptLot?.label ?? row.document_snapshot.material,
      quantity: operationStockDecimal(q < 0n ? -q : q),
      unit: lot?.unit ?? receiptLot?.unit ?? row.document_snapshot.unit,
      source: source
        ? (f?.source?.body.record.name ?? null)
        : row.document_snapshot.source,
      destination: source
        ? (f?.destination?.body.record.name ?? null)
        : row.document_snapshot.destination,
      reason,
      issued_by: inputs.issuedBy,
      received_by: row.received_by,
    };
    if (!same(row.document_snapshot, doc)) return false;
    const lotId =
      'lot' in selection ? selection.lot.id : result.movements[0]?.lot_id;
    if (!lotId) return false;
    // A count's signed delta requires the captured source balance.
    if (source || kind !== 'count') {
      const effects: { lotId: string; locationId: string; quantity: string }[] =
        [];
      if (q !== 0n) {
        if (sourceId)
          effects.push({
            lotId,
            locationId: sourceId,
            quantity: operationStockDecimal(
              kind === 'adjustment' || kind === 'count' ? q : -q,
            ),
          });
        if (destinationId)
          effects.push({
            lotId,
            locationId: destinationId,
            quantity: operationStockDecimal(q),
          });
      }
      if (!movementEffects(result.movements, effects)) return false;
    }
    return true;
  } catch {
    return false;
  }
}
function movementEffects(
  rows: OperationStockReceipt['result']['movements'],
  expected: { lotId: string; locationId: string; quantity: string }[],
): boolean {
  const key = (x: { lotId: string; locationId: string }) =>
    x.lotId + ':' + x.locationId;
  const actual = rows.map((m) => ({
    lotId: m.lot_id,
    locationId: m.location_id,
    quantity: m.quantity,
  }));
  return same(
    actual.sort((a, b) => key(a).localeCompare(key(b))),
    expected.sort((a, b) => key(a).localeCompare(key(b))),
  );
}
