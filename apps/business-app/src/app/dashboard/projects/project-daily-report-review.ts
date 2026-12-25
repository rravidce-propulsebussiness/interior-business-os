import { z } from 'zod';
import { projectDailyReportTargetSchema } from './project-daily-report-schema';
import type { ProjectDailyReportTarget } from './project-daily-report-types';

/** Review the current daily-report generation and server date policy while
 * preserving other mounted forms and the original raw report. This request
 * neither queues a report nor changes its dates or worker counts. */
export async function requestProjectDailyReportReview(
  projectId: string,
  organizationId: string,
  target: ProjectDailyReportTarget,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !z.uuid().safeParse(projectId).success ||
    !z.uuid().safeParse(organizationId).success ||
    !projectDailyReportTargetSchema.safeParse(target).success
  )
    return false;
  const url = window.location.href;
  const path = new URL(url).pathname;
  if (
    path !== '/dashboard/projects/' + projectId &&
    path !== '/dashboard/projects/' + projectId + '/execution'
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
      new CustomEvent('business-project-daily-report-review', {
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
