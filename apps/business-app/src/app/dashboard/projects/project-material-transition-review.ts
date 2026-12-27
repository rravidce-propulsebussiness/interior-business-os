import { z } from 'zod';
import { projectMaterialTransitionTargetSchema } from './project-material-transition-schema';
import type { ProjectMaterialTransitionTarget } from './project-material-transition-types';

/** Review refreshes the selected project's material transition sources without replacing
 * another mounted form or dispatching an order. A changed source requires the
 * user to inspect the refreshed material and review again. */
export async function requestProjectMaterialTransitionReview(
  projectId: string,
  organizationId: string,
  target: ProjectMaterialTransitionTarget,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !z.uuid().safeParse(projectId).success ||
    !z.uuid().safeParse(organizationId).success ||
    !projectMaterialTransitionTargetSchema.safeParse(target).success
  )
    return false;
  const url = window.location.href;
  const path = new URL(url).pathname;
  if (
    path !== '/dashboard/projects/' + projectId &&
    !['overview', 'milestones', 'timeline', 'procurement', 'materials'].some(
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
      new CustomEvent('business-project-material-transition-review', {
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
