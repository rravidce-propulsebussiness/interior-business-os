import { z } from 'zod';
import { projectStageFieldTargetSchema } from './project-stage-field-schema';
import type { ProjectStageFieldTarget } from './project-stage-field-types';

/** Review the current work/check item and photo inventory without replacing another
 * mounted form or submitting a finding. Changed evidence or permissions require
 * a second explicit review against the freshly authorized projection. */
export async function requestProjectStageFieldReview(
  projectId: string,
  organizationId: string,
  target: ProjectStageFieldTarget,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !z.uuid().safeParse(projectId).success ||
    !z.uuid().safeParse(organizationId).success ||
    !projectStageFieldTargetSchema.safeParse(target).success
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
      new CustomEvent('business-project-stage-field-review', {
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
