import { z } from 'zod';
import { parseOperationCommand } from '@business-os/core/operations-command';

export const handoverActions = ['handover_save', 'handover_approve'] as const;
export type HandoverAction = (typeof handoverActions)[number];

const result = z.object({
  key: z.string().min(1).max(200),
  result: z.enum(['not_checked', 'pass', 'fail', 'na']),
  note: z.string().max(3000).optional(),
});
const check = result.extend({
  label: z.string().min(1).max(10000),
  required: z.boolean(),
});
const source = z.object({
  id: z.uuid(),
  organization_id: z.uuid(),
  project_id: z.uuid(),
  number: z.string(),
  version: z.number().int().positive().max(2147483646),
  status: z.enum(['draft', 'approved']),
  checklist: z.array(check).min(1).max(100),
  customer_notes: z.string().max(10000).nullish(),
  internal_notes: z.string().max(10000).nullish(),
  acknowledgement: z.string().max(10000).nullish(),
  commercial_review: z.string().max(10000).nullish(),
  materials_review: z.string().max(10000).nullish(),
  handover_date: z.iso.date().nullish(),
  warranty_start: z.iso.date().nullish(),
  warranty_end: z.iso.date().nullish(),
});

function unique(rows: { key: string }[]) {
  return new Set(rows.map((row) => row.key)).size === rows.length;
}

export function handoverSource(
  value: unknown,
  org: string,
  project: string,
  permissions: { save: boolean; approve: boolean },
) {
  const parsed = source.safeParse(value);
  if (!parsed.success) return null;
  const row = parsed.data;
  if (
    row.organization_id !== org ||
    row.project_id !== project ||
    !unique(row.checklist)
  )
    return null;
  const actions: HandoverAction[] = [];
  if (row.status === 'draft') {
    if (permissions.save) actions.push('handover_save');
    if (permissions.approve) actions.push('handover_approve');
  }
  const initial = {
    id: row.id,
    version: row.version,
    project_id: project,
    checklist: row.checklist,
    results: row.checklist.map(({ key, result, note }) => ({
      key,
      result,
      note: note ?? '',
    })),
    customer_notes: row.customer_notes ?? '',
    internal_notes: row.internal_notes ?? '',
    acknowledgement: row.acknowledgement ?? '',
    commercial_review: row.commercial_review ?? '',
    materials_review: row.materials_review ?? '',
    handover_date: row.handover_date ?? '',
    warranty_start: row.warranty_start ?? '',
    warranty_end: row.warranty_end ?? '',
  };
  return {
    id: row.id,
    projectId: project,
    version: row.version,
    status: row.status,
    number: row.number,
    actions,
    keys: row.checklist.map((item) => item.key),
    ...(actions.length ? { initial } : {}),
  };
}

export type HandoverSource = NonNullable<ReturnType<typeof handoverSource>>;
const input = z
  .object({
    id: z.uuid(),
    version: z.number().int().positive().max(2147483646),
    results: z.array(result.strict()).min(1).max(100),
    customer_notes: z.string().max(10000).optional(),
    internal_notes: z.string().max(10000).optional(),
    acknowledgement: z.string().max(10000).optional(),
    commercial_review: z.string().max(10000).optional(),
    materials_review: z.string().max(10000).optional(),
    handover_date: z.iso.date().optional(),
    warranty_start: z.iso.date().optional(),
    warranty_end: z.iso.date().optional(),
  })
  .strict();
const envelope = z
  .object({
    section: z.literal('operation_handover'),
    projectId: z.uuid(),
    values: z
      .object({ action: z.enum(handoverActions), input })
      .strict(),
  })
  .strict();

export function parseHandoverCommand(value: unknown) {
  const command = envelope.parse(value);
  const fields = command.values.input;
  parseOperationCommand(command.values);
  if (
    !unique(fields.results) ||
    (fields.warranty_start &&
      fields.warranty_end &&
      fields.warranty_end < fields.warranty_start) ||
    new TextEncoder().encode(JSON.stringify(command)).length > 14000
  )
    throw Error('Review the checklist and warranty dates.');
  if (
    command.values.action === 'handover_approve' &&
    (fields.results.some((item) => item.result === 'fail') ||
      (fields.commercial_review?.trim().length ?? 0) < 3 ||
      (fields.materials_review?.trim().length ?? 0) < 3)
  )
    throw Error('Complete the checklist and both reconciliation reviews.');
  return command;
}

export function handoverMatches(
  command: ReturnType<typeof parseHandoverCommand>,
  retained: HandoverSource,
) {
  const { action, input: fields } = command.values;
  const original = retained.initial?.checklist;
  if (
    retained.id !== fields.id ||
    retained.projectId !== command.projectId ||
    retained.version !== fields.version ||
    retained.status !== 'draft' ||
    !retained.actions.includes(action) ||
    !original ||
    fields.results.length !== original.length
  )
    return false;
  return original.every((item) => {
    const answer = fields.results.find((row) => row.key === item.key);
    return (
      !!answer &&
      (action !== 'handover_approve' ||
        (!item.required || answer.result === 'pass'))
    );
  });
}
