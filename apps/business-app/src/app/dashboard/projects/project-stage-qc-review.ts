import { z } from 'zod';
import { projectStageQcTargetSchema } from './project-stage-qc-schema';
import type { ProjectStageQcTarget } from './project-stage-qc-types';

/** Review the current QC item and photo inventory without replacing another
 * mounted form or submitting a finding. Changed evidence or permissions require
 * a second explicit review against the freshly authorized projection. */
export async function requestProjectStageQcReview(
  projectId: string,
  organizationId: string,
  target: ProjectStageQcTarget,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !z.uuid().safeParse(projectId).success ||
    !z.uuid().safeParse(organizationId).success ||
    !projectStageQcTargetSchema.safeParse(target).success
  )
    return false;
  const url = window.location.href;
  const path = new URL(url).pathname;
  if (
    path !== '/dashboard/projects/' + projectId &&
    !['overview', 'milestones', 'timeline', 'checks', 'execution'].some(
      (view) => path === '/dashboard/projects/' + projectId + '/' + view,
    )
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
      new CustomEvent('business-project-stage-qc-review', {
        cancelable: true,
        detail: {
          url,
          projectId,
          organizationId,
          target: structuredClone(target),
          complete: finish,
        },
      }),
    );
    if (unhandled) finish(false);
  });
}
