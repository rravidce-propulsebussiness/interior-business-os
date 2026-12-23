import 'server-only';
import { z } from 'zod';
import { pageServices } from '@business-os/auth/server';
import {
  operationPlanSourceSchema,
  operationPlanReadinessSchema,
} from './operation-plan-schema';
import {
  OPERATION_PLAN_MAX_CREATIONS,
  OPERATION_PLAN_MAX_SOURCES,
  OPERATION_PLAN_MAX_MANAGERS,
  OPERATION_PLAN_MAX_CONTEXT_BYTES,
  type OperationPlanContext,
} from './operation-plan-types';
const unavailable =
  'The complete current contract, estimate basis and execution plan review could not be confirmed.';
const schema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    complete: z.boolean(),
    can_submit: z.boolean(),
    creations: z
      .array(operationPlanSourceSchema)
      .max(OPERATION_PLAN_MAX_CREATIONS),
    sources: z.array(operationPlanSourceSchema).max(OPERATION_PLAN_MAX_SOURCES),
    managers: z
      .array(
        z.object({ id: z.uuid(), label: z.string().min(1).max(400) }).strict(),
      )
      .max(OPERATION_PLAN_MAX_MANAGERS),
    readiness: operationPlanReadinessSchema.nullable(),
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict();
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
const unique = (values: string[]) => new Set(values).size === values.length;
export function parseOperationPlanContext(
  value: unknown,
  organizationId: string,
  projectId: string,
): OperationPlanContext {
  if (
    new TextEncoder().encode(JSON.stringify(value)).length >
    OPERATION_PLAN_MAX_CONTEXT_BYTES
  )
    throw Error(unavailable);
  const parsed = schema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organization_id !== organizationId ||
    parsed.data.project_id !== projectId
  )
    throw Error(unavailable);
  const d = parsed.data,
    all = [...d.creations, ...d.sources],
    plans = d.sources.filter((s) => s.kind === 'plan'),
    revisions = d.sources.filter((s) => s.kind === 'revision');
  if (
    d.creations.some((s) => s.kind !== 'creation') ||
    d.sources.some((s) => s.kind === 'creation') ||
    !unique([...d.creations, ...plans].map((s) => s.target.contractId)) ||
    !unique(plans.map((s) => s.target.planId!)) ||
    !unique(revisions.map((s) => s.target.revisionId!)) ||
    !unique(d.managers.map((m) => m.id)) ||
    (!d.complete &&
      (d.can_submit ||
        all.length ||
        d.managers.length ||
        d.readiness ||
        !d.reason)) ||
    (d.complete &&
      (!d.readiness ||
        d.reason !== null ||
        d.can_submit !== all.some((s) => s.actions.length > 0))) ||
    all.some(
      (s) =>
        !same(s.readiness, d.readiness) ||
        (s.plan &&
          (s.plan.organization_id !== organizationId ||
            s.plan.project_id !== projectId)),
    )
  )
    throw Error(unavailable);
  for (const plan of plans) {
    const siblings = revisions.filter(
        (s) => s.target.planId === plan.target.planId,
      ),
      metadata = siblings.map((s) => s.revision!);
    const drafts = metadata.filter((r) => r.status === 'draft'),
      approved = metadata.filter((r) => r.status === 'approved');
    const maximum = Math.max(0, ...metadata.map((r) => r.number)),
      next = maximum === 2147483647 ? null : maximum + 1;
    if (
      drafts.length > 1 ||
      approved.length > 1 ||
      !unique(metadata.map((r) => String(r.number))) ||
      !same(plan.draftRevision, drafts[0] ?? null) ||
      !same(plan.approvedRevision, approved[0] ?? null) ||
      plan.nextRevisionNumber !== next
    )
      throw Error(unavailable);
    for (const source of siblings) {
      if (
        source.target.contractId !== plan.target.contractId ||
        !same(source.contract, plan.contract) ||
        !same(source.plan, plan.plan) ||
        !same(source.review, plan.review) ||
        !same(source.estimate, plan.estimate) ||
        !same(source.draftRevision, plan.draftRevision) ||
        !same(source.approvedRevision, plan.approvedRevision) ||
        source.nextRevisionNumber !== next ||
        source.agreementAuthorized !== plan.agreementAuthorized ||
        source.hasApprovedHandover !== plan.hasApprovedHandover
      )
        throw Error(unavailable);
    }
  }
  if (
    revisions.some(
      (s) => !plans.some((p) => p.target.planId === s.target.planId),
    )
  )
    throw Error(unavailable);
  const result: OperationPlanContext = {
    access: {
      schemaVersion: 1,
      view: true,
      complete: d.complete,
      submit: d.can_submit,
    },
    creations: d.creations,
    sources: d.sources,
    managers: d.managers,
    readiness: d.readiness,
    reason: d.reason,
  };
  if (
    new TextEncoder().encode(JSON.stringify(result)).length >
    OPERATION_PLAN_MAX_CONTEXT_BYTES
  )
    throw Error(unavailable);
  return result;
}
export async function loadOperationPlanContext(
  organizationId: string,
  projectId: string,
): Promise<OperationPlanContext> {
  z.uuid().parse(organizationId);
  z.uuid().parse(projectId);
  const { client } = await pageServices();
  const result = await client.rpc('operation_plan_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (result.error?.code === '42501')
    return {
      access: { schemaVersion: 1, view: false, complete: false, submit: false },
      creations: [],
      sources: [],
      managers: [],
      readiness: null,
      reason: unavailable,
    };
  if (result.error) throw Error(unavailable);
  return parseOperationPlanContext(result.data, organizationId, projectId);
}
