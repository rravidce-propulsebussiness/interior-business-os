import { z } from 'zod';
import { retainedRawString } from '../../../lib/retained-raw-text';
import { PROJECT_MARKETPLACE_MATERIAL_UNITS } from './project-marketplace-request-types';
import {
  PROJECT_MATERIAL_TRANSITION_ACTIONS,
  PROJECT_MATERIAL_TRANSITION_STATUSES,
  PROJECT_MATERIAL_TRANSITION_SOURCES,
  PROJECT_MATERIAL_TRANSITION_WINDOWS,
  PROJECT_MATERIAL_TRANSITION_FIELDS,
  PROJECT_MATERIAL_TRANSITION_MAX_VERSION,
  type ProjectMaterialTransitionForm,
  type ProjectMaterialTransitionTarget,
  type ProjectMaterialTransitionPolicy,
  type ProjectMaterialTransitionCommand,
  type ProjectMaterialTransitionState,
  type ProjectMaterialTransitionReceipt,
} from './project-material-transition-types';
const uuid = z.uuid();
const date = z.iso.date().refine((v) => !v.startsWith('0000'));
function validText(value: string) {
  return Array.from(value).every((c) => {
    const p = c.codePointAt(0)!;
    return p !== 0 && !(p >= 0xd800 && p <= 0xdfff);
  });
}
const text = (min: number, max: number) =>
  z
    .string()
    .max(max * 2)
    .refine(
      (v) =>
        validText(v) &&
        Array.from(v).length >= min &&
        Array.from(v).length <= max,
    );
const decimal = (places: number, max: bigint, zero = false) =>
  z
    .string()
    .max(30)
    .refine((value) => {
      if (!new RegExp('^(0|[1-9][0-9]*)\\.[0-9]{' + places + '}$').test(value))
        return false;
      const n = BigInt(value.replace('.', ''));
      return (zero ? n >= 0n : n > 0n) && n <= max;
    });
const amount = decimal(2, 10000000000n, true);
const quantity = decimal(3, 100000000000n);
const received = decimal(3, 99999999999999n);
export const projectMaterialTransitionActionSchema = z.enum(
  PROJECT_MATERIAL_TRANSITION_ACTIONS,
);
export const projectMaterialTransitionAccessSchema = z
  .object({
    schemaVersion: z.literal(1),
    complete: z.boolean(),
    submit: z.boolean(),
  })
  .strict();
export const projectMaterialTransitionStateSchema = z
  .object({
    status: z.enum(PROJECT_MATERIAL_TRANSITION_STATUSES),
    source: z.enum(PROJECT_MATERIAL_TRANSITION_SOURCES),
    reference: text(0, 500),
    deliveryDate: date.nullable(),
    deliveryWindow: z.enum(PROJECT_MATERIAL_TRANSITION_WINDOWS).nullable(),
    orderAmount: amount.nullable(),
    receivedQuantity: received.nullable(),
    decisionNote: text(3, 1000).nullable(),
    marketplaceOrderId: uuid.nullable(),
    marketplaceStatus: z.enum(['requested', 'accepted', 'rejected']).nullable(),
  })
  .strict();
export const projectMaterialTransitionTargetSchema =
  projectMaterialTransitionStateSchema
    .extend({
      materialId: uuid,
      item: z
        .string()
        .max(2000)
        .refine(
          (v) =>
            validText(v) &&
            Array.from(v.replace(/^ +| +$/g, '')).length >= 2 &&
            Array.from(v.replace(/^ +| +$/g, '')).length <= 200,
        ),
      quantity,
      unit: z.enum(PROJECT_MARKETPLACE_MATERIAL_UNITS),
      context: z
        .string()
        .regex(
          /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}:[a-f0-9]{32}$/,
        ),
      version: z.number().int().min(0).max(2147483647),
    })
    .strict();
export const projectMaterialTransitionFormSchema = z
  .object({
    action: z.union([z.literal(''), projectMaterialTransitionActionSchema]),
    decision_note: retainedRawString(16000),
    reference: retainedRawString(16000),
    delivery_date: retainedRawString(128),
    delivery_window: retainedRawString(128),
    order_amount: retainedRawString(128),
    received_quantity: retainedRawString(128),
  })
  .strict();
export const projectMaterialTransitionSourceSchema =
  projectMaterialTransitionTargetSchema
    .extend({
      actions: z.array(projectMaterialTransitionActionSchema).max(6),
      blockers: z.array(z.string().max(1000)).max(100),
      currentValues: projectMaterialTransitionFormSchema,
    })
    .strict()
    .refine(
      (s) =>
        new Set(s.actions).size === s.actions.length &&
        s.currentValues.action === '' &&
        (s.version <= PROJECT_MATERIAL_TRANSITION_MAX_VERSION ||
          s.actions.length === 0),
    );
function addDays(value: string, days: number) {
  const d = new Date(value + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export const projectMaterialTransitionPolicySchema = z
  .object({ today: date, minDate: date, maxDate: date })
  .strict()
  .refine((p) => p.minDate === p.today && p.maxDate === addDays(p.today, 365));
/** Decimal spelling remains raw. Only the canonical payload becomes fixed precision; no floating-point roundoff. */
export function projectMaterialTransitionDecimal(
  raw: string,
  places: 2 | 3,
  allowZero: boolean,
): string | null {
  const v = raw.trim();
  if (!new RegExp('^[0-9]+(?:\\.[0-9]{1,' + places + '})?$').test(v))
    return null;
  const [a, b = ''] = v.split('.');
  const n = BigInt(a!) * 10n ** BigInt(places) + BigInt(b.padEnd(places, '0'));
  if ((allowZero ? n < 0n : n <= 0n) || n > 100000000n * 10n ** BigInt(places))
    return null;
  return (
    (n / 10n ** BigInt(places)).toString() +
    '.' +
    (n % 10n ** BigInt(places)).toString().padStart(places, '0')
  );
}
export function newProjectMaterialTransitionForm(
  target?: ProjectMaterialTransitionTarget | null,
): ProjectMaterialTransitionForm {
  return {
    action: '',
    decision_note: target?.decisionNote ?? '',
    reference: target?.reference ?? '',
    delivery_date: target?.deliveryDate ?? '',
    delivery_window: target ? (target.deliveryWindow ?? 'evening') : '',
    order_amount: target?.orderAmount ?? '',
    received_quantity: '',
  };
}
/** Validate submitted values independently of a fresh source read. Unfinished
 * drafts retain their raw strings; only an explicit submission uses this gate. */
export function projectMaterialTransitionValuesValid(
  value: ProjectMaterialTransitionForm,
): boolean {
  if (
    !projectMaterialTransitionFormSchema.safeParse(value).success ||
    !value.action ||
    !PROJECT_MATERIAL_TRANSITION_FIELDS.every((k) => validText(value[k])) ||
    new TextEncoder().encode(JSON.stringify(value)).byteLength + 13 > 131072
  )
    return false;
  const action = value.action;
  if (action === 'approve' || action === 'reject') {
    const note = value.decision_note.trim();
    return (
      note === '' ||
      (Array.from(note).length >= 3 && Array.from(note).length <= 1000)
    );
  }
  if (action === 'place_outside_order')
    return (
      Array.from(value.reference.trim()).length >= 3 &&
      Array.from(value.reference.trim()).length <= 500 &&
      date.safeParse(value.delivery_date).success &&
      (PROJECT_MATERIAL_TRANSITION_WINDOWS as readonly string[]).includes(
        value.delivery_window,
      ) &&
      (value.order_amount.trim() === '' ||
        projectMaterialTransitionDecimal(value.order_amount, 2, true) !== null)
    );
  if (action === 'update_eta')
    return (
      date.safeParse(value.delivery_date).success &&
      (PROJECT_MATERIAL_TRANSITION_WINDOWS as readonly string[]).includes(
        value.delivery_window,
      )
    );
  if (action === 'confirm_received')
    return (
      value.received_quantity.trim() === '' ||
      projectMaterialTransitionDecimal(value.received_quantity, 3, false) !==
        null
    );
  return projectMaterialTransitionDecimal(value.order_amount, 2, true) !== null;
}
export function projectMaterialTransitionStaticValid(
  target: ProjectMaterialTransitionTarget,
  value: ProjectMaterialTransitionForm,
): boolean {
  if (!projectMaterialTransitionValuesValid(value)) return false;
  if (value.action === 'approve' || value.action === 'reject')
    return target.status === 'requested';
  if (value.action === 'place_outside_order')
    return (
      target.status === 'approved' &&
      !(
        target.marketplaceOrderId &&
        ['requested', 'accepted'].includes(target.marketplaceStatus ?? '')
      )
    );
  if (value.action === 'update_eta' || value.action === 'confirm_received')
    return target.status === 'ordered';
  return (
    ['ordered', 'received'].includes(target.status) &&
    target.marketplaceOrderId === null
  );
}
/** Exact historical originals remain readable independently of new-write
 * business validation, including earlier Unicode minimum mismatches. */
export const projectMaterialTransitionOriginalSchema = z
  .object({
    operation: z.literal('material_transition'),
    projectId: uuid,
    target: projectMaterialTransitionTargetSchema,
    values: projectMaterialTransitionFormSchema.extend({
      action: projectMaterialTransitionActionSchema,
    }),
  })
  .strict()
  .refine(
    (c) =>
      c.target.version <= PROJECT_MATERIAL_TRANSITION_MAX_VERSION &&
      PROJECT_MATERIAL_TRANSITION_FIELDS.every((k) => validText(c.values[k])) &&
      new TextEncoder().encode(JSON.stringify(c.values)).byteLength + 13 <=
        131072,
  );
export const projectMaterialTransitionCommandSchema =
  projectMaterialTransitionOriginalSchema.refine((c) =>
    projectMaterialTransitionStaticValid(c.target, c.values),
  );
export function validateProjectMaterialTransitionSubmission(
  projectId: string,
  target: ProjectMaterialTransitionTarget,
  values: ProjectMaterialTransitionForm,
  policy?: ProjectMaterialTransitionPolicy | null,
): ProjectMaterialTransitionCommand {
  const c = projectMaterialTransitionCommandSchema.parse({
    operation: 'material_transition',
    projectId,
    target,
    values,
  });
  if (
    policy !== undefined &&
    ['place_outside_order', 'update_eta'].includes(c.values.action)
  ) {
    const parsed = projectMaterialTransitionPolicySchema.safeParse(policy);
    if (
      !parsed.success ||
      c.values.delivery_date < parsed.data.minDate ||
      c.values.delivery_date > parsed.data.maxDate
    )
      throw Error(
        'Review the expected date against the current delivery window. The original form remains saved.',
      );
  }
  return c;
}
export function projectMaterialTransitionExpectedState(
  target: ProjectMaterialTransitionTarget,
  values: ProjectMaterialTransitionCommand['values'],
): ProjectMaterialTransitionState {
  const state: ProjectMaterialTransitionState = {
    status: target.status,
    source: target.source,
    reference: target.reference,
    deliveryDate: target.deliveryDate,
    deliveryWindow: target.deliveryWindow,
    orderAmount: target.orderAmount,
    receivedQuantity: target.receivedQuantity,
    decisionNote: target.decisionNote,
    marketplaceOrderId: target.marketplaceOrderId,
    marketplaceStatus: target.marketplaceStatus,
  };
  const action = values.action;
  if (action === 'approve' || action === 'reject') {
    state.status = action === 'approve' ? 'approved' : 'rejected';
    state.source = 'undecided';
    state.reference = '';
    if (values.decision_note.trim())
      state.decisionNote = values.decision_note.trim();
  } else if (action === 'place_outside_order') {
    state.status = 'ordered';
    state.source = 'outside';
    state.reference = values.reference.trim();
    state.deliveryDate = values.delivery_date;
    state.deliveryWindow =
      values.delivery_window as ProjectMaterialTransitionState['deliveryWindow'];
    if (values.order_amount.trim())
      state.orderAmount = projectMaterialTransitionDecimal(
        values.order_amount,
        2,
        true,
      );
  } else if (action === 'update_eta') {
    state.deliveryDate = values.delivery_date;
    state.deliveryWindow =
      values.delivery_window as ProjectMaterialTransitionState['deliveryWindow'];
  } else if (action === 'confirm_received') {
    state.status = 'received';
    if (values.received_quantity.trim())
      state.receivedQuantity = projectMaterialTransitionDecimal(
        values.received_quantity,
        3,
        false,
      );
  } else
    state.orderAmount = projectMaterialTransitionDecimal(
      values.order_amount,
      2,
      true,
    );
  return state;
}

export function projectMaterialTransitionReceiptMatches(
  command: ProjectMaterialTransitionCommand,
  receipt: ProjectMaterialTransitionReceipt,
): boolean {
  return (
    receipt.projectId === command.projectId &&
    receipt.materialId === command.target.materialId &&
    JSON.stringify(receipt.target) === JSON.stringify(command.target) &&
    JSON.stringify(receipt.values) === JSON.stringify(command.values) &&
    JSON.stringify(receipt.result) ===
      JSON.stringify(
        projectMaterialTransitionExpectedState(command.target, command.values),
      )
  );
}
export const projectMaterialTransitionReceiptSchema = z
  .object({
    ok: z.literal(true),
    operation: z.literal('material_transition'),
    projectId: uuid,
    materialId: uuid,
    submissionId: uuid,
    target: projectMaterialTransitionTargetSchema,
    values: projectMaterialTransitionFormSchema.extend({
      action: projectMaterialTransitionActionSchema,
    }),
    result: projectMaterialTransitionStateSchema,
  })
  .strict()
  .refine((r) => {
    const command = projectMaterialTransitionOriginalSchema.safeParse({
      operation: r.operation,
      projectId: r.projectId,
      target: r.target,
      values: r.values,
    });
    return (
      command.success &&
      projectMaterialTransitionReceiptMatches(command.data, r)
    );
  });
export const projectMaterialTransitionDatabaseReceiptSchema = z
  .object({
    organization_id: uuid,
    project_id: uuid,
    material_id: uuid,
    submission_id: uuid,
    target: projectMaterialTransitionTargetSchema,
    values: projectMaterialTransitionFormSchema.extend({
      action: projectMaterialTransitionActionSchema,
    }),
    result: projectMaterialTransitionStateSchema,
  })
  .strict();
