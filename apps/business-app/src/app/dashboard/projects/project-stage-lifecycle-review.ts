import { z } from 'zod';
import { projectStageLifecycleTargetSchema } from './project-stage-lifecycle-model';
import type { ProjectStageLifecycleTarget } from './project-stage-lifecycle-types';

/** Ask the bundled router for current lifecycle authority without replacing
 * another mounted project form. A miss, timeout or changed source stays held
 * until the user reviews the newly displayed source again. */
export async function requestProjectStageLifecycleReview(
  projectId: string,
  organizationId: string,
  target: ProjectStageLifecycleTarget,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !z.uuid().safeParse(projectId).success ||
    !z.uuid().safeParse(organizationId).success ||
    !projectStageLifecycleTargetSchema.safeParse(target).success
  )
    return false;
  const url = window.location.href;
  const path = new URL(url).pathname;
  if (
    path !== '/dashboard/projects/' + projectId &&
    !['overview', 'milestones', 'timeline'].some(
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
      new CustomEvent('business-project-stage-lifecycle-review', {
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
