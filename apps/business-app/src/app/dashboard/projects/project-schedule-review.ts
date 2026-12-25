import { z } from 'zod';
import { projectGateAccessSchema } from './project-gate-draft-model';

const permissions = z
  .object({
    manage: z.boolean(),
    finance: z.boolean(),
    contractManage: z.boolean(),
    payments: z.boolean(),
    purchases: z.boolean(),
    purchaseManage: z.boolean(),
    team: z.boolean(),
    quotation: z.boolean(),
    linkQuotation: z.boolean(),
  })
  .catchall(z.boolean());

// An item review may retain the old project body only under the same complete
// authority descriptor. Planning grants are replaced separately on every read.
const authoritySchema = z
  .object({
    module: z.string(),
    props: z.object({
      id: z.uuid(),
      data: z.object({
        project: z.object({ id: z.uuid(), status: z.string() }),
        org: z.uuid(),
        email: z.string(),
        permissions,
        site: z.object({ role: z.string(), canManage: z.boolean() }).nullable(),
        stageQc: z.object({
          canReview: z.boolean(),
          isOwner: z.boolean(),
          inspectorAssigned: z.boolean(),
        }),
        materialAccess: z
          .object({
            canOrder: z.boolean(),
            canApprove: z.boolean(),
            grants: z.array(z.json()),
          })
          .catchall(z.json()),
        flow: z.object({
          userId: z.uuid(),
          curing: z
            .object({ canPlan: z.boolean(), canRecord: z.boolean() })
            .nullable(),
        }),
        agreement: z.object({ canAuthorizeException: z.boolean() }).nullable(),
      }),
      clientAccess: z.record(z.string(), z.json()).nullable(),
    }),
    shell: z.object({ navigation: z.array(z.json()) }),
  })
  .refine(
    (entry) =>
      entry.module === 'project-workspaces:' + entry.props.id &&
      entry.props.data.project.id === entry.props.id,
  );

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)]),
    );
  return value;
}

/** Missing or changed non-planning authority uses the existing access lock. */
type IndependentAccess =
  | 'gateAccess'
  | 'scheduleAccess'
  | 'lifecycleAccess'
  | 'marketplaceRequestAccess'
  | 'stageQcAccess'
  | 'dailyReportAccess'
  | 'stageFieldAccess'
  | 'materialTransitionAccess'
  | 'materialOrderPermissionAccess'
  | 'materialCashAccess';

function sameProjectAuthority(
  current: unknown,
  next: unknown,
  independent: readonly IndependentAccess[],
): boolean {
  const before = authoritySchema.safeParse(current);
  const after = authoritySchema.safeParse(next);
  return (
    before.success &&
    after.success &&
    JSON.stringify(canonical(before.data)) ===
      JSON.stringify(canonical(after.data)) &&
    independent.every((field) => sameIndependentAccess(current, next, field))
  );
}

function sameIndependentAccess(
  current: unknown,
  next: unknown,
  field: IndependentAccess,
) {
  const grant =
    field === 'stageQcAccess' || field === 'stageFieldAccess'
      ? projectGateAccessSchema.extend({ upload: z.boolean() })
      : projectGateAccessSchema;
  const schema = z.object({
    props: z.object({ [field]: grant.nullable().optional() }),
  });
  const before = schema.safeParse(current);
  const after = schema.safeParse(next);
  return (
    before.success &&
    after.success &&
    JSON.stringify(canonical(before.data)) ===
      JSON.stringify(canonical(after.data))
  );
}

/** A schedule-only review must not retain a stale gate-entry capability. */
export function sameProjectScheduleAuthority(
  current: unknown,
  next: unknown,
): boolean {
  return sameProjectAuthority(current, next, [
    'materialOrderPermissionAccess',
    'materialCashAccess',
    'materialTransitionAccess',
    'stageFieldAccess',
    'dailyReportAccess',
    'gateAccess',
    'lifecycleAccess',
    'marketplaceRequestAccess',
    'stageQcAccess',
  ]);
}

/** A gate-only review retains other forms only under unchanged schedule and
 * non-gate authority. Their raw input and rich project body stay mounted. */
export function sameProjectGateAuthority(
  current: unknown,
  next: unknown,
): boolean {
  return sameProjectAuthority(current, next, [
    'materialOrderPermissionAccess',
    'materialCashAccess',
    'materialTransitionAccess',
    'stageFieldAccess',
    'dailyReportAccess',
    'scheduleAccess',
    'lifecycleAccess',
    'marketplaceRequestAccess',
    'stageQcAccess',
  ]);
}

/** A lifecycle-only refresh can replace its source inventory while retaining
 * other project forms only under their unchanged permissions. */
export function sameProjectStageLifecycleAuthority(
  current: unknown,
  next: unknown,
): boolean {
  return sameProjectAuthority(current, next, [
    'materialOrderPermissionAccess',
    'materialCashAccess',
    'materialTransitionAccess',
    'stageFieldAccess',
    'dailyReportAccess',
    'gateAccess',
    'scheduleAccess',
    'marketplaceRequestAccess',
    'stageQcAccess',
  ]);
}

/** Supplier-source review preserves neighboring editors only under unchanged
 * project authority and their complete independent grants. */
export function sameProjectMarketplaceRequestAuthority(
  current: unknown,
  next: unknown,
): boolean {
  return sameProjectAuthority(current, next, [
    'materialOrderPermissionAccess',
    'materialCashAccess',
    'materialTransitionAccess',
    'stageFieldAccess',
    'dailyReportAccess',
    'gateAccess',
    'scheduleAccess',
    'lifecycleAccess',
    'stageQcAccess',
  ]);
}

/** QC can update its finding/evidence projection while every neighboring form
 * retains the same complete project authority and independent capability. */
export function sameProjectStageQcAuthority(
  current: unknown,
  next: unknown,
): boolean {
  return sameProjectAuthority(current, next, [
    'materialOrderPermissionAccess',
    'materialCashAccess',
    'materialTransitionAccess',
    'stageFieldAccess',
    'dailyReportAccess',
    'gateAccess',
    'scheduleAccess',
    'lifecycleAccess',
    'marketplaceRequestAccess',
  ]);
}

/** A daily report review replaces only its own source/date policy and keeps
 * neighboring forms mounted only under unchanged complete authority. */
export function sameProjectDailyReportAuthority(
  current: unknown,
  next: unknown,
): boolean {
  return sameProjectAuthority(current, next, [
    'materialOrderPermissionAccess',
    'materialCashAccess',
    'materialTransitionAccess',
    'stageFieldAccess',
    'gateAccess',
    'scheduleAccess',
    'lifecycleAccess',
    'marketplaceRequestAccess',
    'stageQcAccess',
  ]);
}

/** Field-item review retains neighboring editors only under their unchanged
 * complete grants, including the separate QC upload permission. */
export function sameProjectStageFieldAuthority(
  current: unknown,
  next: unknown,
): boolean {
  return sameProjectAuthority(current, next, [
    'materialOrderPermissionAccess',
    'materialCashAccess',
    'materialTransitionAccess',
    'dailyReportAccess',
    'gateAccess',
    'scheduleAccess',
    'lifecycleAccess',
    'marketplaceRequestAccess',
    'stageQcAccess',
  ]);
}

/** A material transition review must retain every neighboring workflow's current grants. */
export function sameProjectMaterialTransitionAuthority(
  current: unknown,
  next: unknown,
): boolean {
  return sameProjectAuthority(current, next, [
    'materialOrderPermissionAccess',
    'materialCashAccess',
    'gateAccess',
    'scheduleAccess',
    'lifecycleAccess',
    'marketplaceRequestAccess',
    'stageQcAccess',
    'dailyReportAccess',
    'stageFieldAccess',
  ]);
}

/** Reviewing one procurement source cannot retain a changed neighboring grant. */
export function sameProjectProcurementAccess(
  current: unknown,
  next: unknown,
  operation: 'material_order_permission' | 'material_homeowner_cash',
): boolean {
  return sameProjectAuthority(current, next, [
    'gateAccess',
    'scheduleAccess',
    'lifecycleAccess',
    'marketplaceRequestAccess',
    'stageQcAccess',
    'dailyReportAccess',
    'stageFieldAccess',
    'materialTransitionAccess',
    operation === 'material_order_permission'
      ? 'materialCashAccess'
      : 'materialOrderPermissionAccess',
  ]);
}
