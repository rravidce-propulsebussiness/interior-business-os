import { z } from 'zod';
import {
  projectProcurementIdentitySchema,
  projectProcurementTargetBelongs,
} from './project-procurement-native';
import { sameProjectProcurementAccess } from './project-schedule-review';
import { projectMaterialCashSourceSchema } from './project-material-cash-schema';
import type {
  ProjectProcurementIdentity,
  ProjectProcurementTarget,
  ProjectProcurementOperation,
} from './project-procurement-model';
export function projectProcurementAnchor(
  identity: ProjectProcurementIdentity,
): string {
  return 'project-procurement-' + identity.operation + '-' + identity.recordId;
}
export function projectProcurementLink(
  identity: ProjectProcurementIdentity,
): string {
  return (
    '/dashboard/projects/' +
    identity.projectId +
    (identity.operation === 'material_order_permission'
      ? '/team#'
      : '/procurement#') +
    projectProcurementAnchor(identity)
  );
}
export async function requestProjectProcurementReview(
  identity: ProjectProcurementIdentity,
  organizationId: string,
  target: ProjectProcurementTarget,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !projectProcurementIdentitySchema.safeParse(identity).success ||
    !z.uuid().safeParse(organizationId).success ||
    !projectProcurementTargetBelongs(identity, target)
  )
    return false;
  const url = window.location.href,
    parsed = new URL(url);
  const allowed =
    identity.operation === 'material_order_permission'
      ? ['team', 'procurement']
      : ['procurement'];
  if (
    !allowed.some(
      (view) =>
        parsed.pathname ===
        '/dashboard/projects/' + identity.projectId + '/' + view,
    ) ||
    parsed.search ||
    (parsed.hash && parsed.hash !== '#' + projectProcurementAnchor(identity))
  )
    return false;
  return new Promise<boolean>((resolve) => {
    let finished = false;
    const finish = (ok: boolean) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timer);
      resolve(ok === true && window.location.href === url);
    };
    const timer = window.setTimeout(() => finish(false), 5000);
    const unhandled = window.dispatchEvent(
      new CustomEvent('business-project-procurement-review', {
        cancelable: true,
        detail: {
          url,
          ...identity,
          organizationId,
          target: structuredClone(target),
          complete: finish,
        },
      }),
    );
    if (unhandled) finish(false);
  });
}
/** Preserve neighboring command grants while reviewing this exact source. */
export function sameProjectProcurementAuthority(
  current: unknown,
  next: unknown,
  operation: ProjectProcurementOperation,
  recordId: string,
): boolean {
  if (!sameProjectProcurementAccess(current, next, operation)) return false;
  if (operation !== 'material_homeowner_cash') return true;
  const schema = z.object({
    props: z.object({
      materialCashSources: z.array(projectMaterialCashSourceSchema).max(250),
    }),
  });
  const a = schema.safeParse(current),
    b = schema.safeParse(next);
  if (!a.success || !b.success) return false;
  const descriptor = (value: typeof a.data) =>
    value.props.materialCashSources
      .filter((source) => source.materialId !== recordId)
      .map((source) => ({ id: source.materialId, submit: source.submit }))
      .sort((x, y) => x.id.localeCompare(y.id));
  const before = descriptor(a.data),
    after = descriptor(b.data),
    keys = new Set(before.map((source) => source.id));
  if (
    new Set(a.data.props.materialCashSources.map((source) => source.materialId))
      .size !== a.data.props.materialCashSources.length ||
    new Set(b.data.props.materialCashSources.map((source) => source.materialId))
      .size !== b.data.props.materialCashSources.length
  )
    return false;
  return (
    JSON.stringify(before) ===
    JSON.stringify(after.filter((source) => keys.has(source.id)))
  );
}
