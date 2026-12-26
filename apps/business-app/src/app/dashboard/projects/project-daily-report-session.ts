import { z } from 'zod';
import { openProjectDailyReportChannel } from '../phone-editor';
import {
  newProjectDailyReportForm,
  projectDailyReportFormSchema,
  validateProjectDailyReportSubmission,
} from './project-daily-report-schema';
import {
  sameProjectDailyReportForm,
  sameProjectDailyReportPolicy,
  sameProjectDailyReportTarget,
  type ProjectDailyReportView,
} from './project-daily-report-model';
import type {
  ProjectDailyReportForm,
  ProjectDailyReportTarget,
} from './project-daily-report-types';
import {
  decodeProjectDailyReportEntry,
  decodeProjectDailyReportView,
  projectDailyReportCursorSchema,
  projectDailyReportHistorySchema,
  projectDailyReportSavedSchema,
  validProjectDailyReportOriginal,
  type ProjectDailyReportEntry,
} from './project-daily-report-native';

type Channel = ReturnType<typeof openProjectDailyReportChannel>;
export type ProjectDailyReportHistory = z.infer<
  typeof projectDailyReportHistorySchema
>['history'];
export type ProjectDailyReportSaved = z.infer<
  typeof projectDailyReportSavedSchema
>['saved'];
export type ProjectDailyReportSession = {
  readonly view: ProjectDailyReportView;
  save: (values: ProjectDailyReportForm) => Promise<void>;
  submit: () => Promise<void>;
  startCurrent: () => Promise<void>;
  startFresh: () => Promise<void>;
  history: (cursor?: string) => Promise<ProjectDailyReportHistory>;
  checkReceipt: () => Promise<void>;
};
export async function readProjectDailyReportHistory(
  projectId: string,
  cursor = '',
  channel: Channel = openProjectDailyReportChannel(),
): Promise<ProjectDailyReportHistory> {
  z.uuid().parse(projectId);
  const page = cursor
    ? projectDailyReportCursorSchema.parse(cursor)
    : undefined;
  const parsed = projectDailyReportHistorySchema.safeParse(
    await channel.exchange({
      action: 'history',
      projectId,
      ...(page === undefined ? {} : { cursor: page }),
    }),
  );
  if (
    !parsed.success ||
    parsed.data.projectId !== projectId ||
    parsed.data.history.items.some(
      (copy) => !validProjectDailyReportOriginal(projectId, copy),
    ) ||
    new Set(parsed.data.history.items.map((copy) => copy.id)).size !==
      parsed.data.history.items.length ||
    new Set(
      parsed.data.history.items.flatMap((copy) =>
        copy.submissionId ? [copy.submissionId] : [],
      ),
    ).size !==
      parsed.data.history.items.filter((copy) => copy.submissionId).length
  )
    throw Error(
      'Earlier daily reports could not be confirmed. Their original text remains retained.',
    );
  return parsed.data.history;
}
export function openProjectDailyReportSaved(
  channel: Channel = openProjectDailyReportChannel(),
) {
  return {
    read: async (cursor?: string): Promise<ProjectDailyReportSaved> => {
      const page =
        cursor === undefined
          ? undefined
          : projectDailyReportCursorSchema.parse(cursor);
      const parsed = projectDailyReportSavedSchema.safeParse(
        await channel.exchange({
          action: 'list',
          ...(page === undefined ? {} : { cursor: page }),
        }),
      );
      if (
        !parsed.success ||
        new Set(parsed.data.saved.items.map((item) => item.projectId)).size !==
          parsed.data.saved.items.length
      )
        throw Error(
          'Saved daily reports could not be confirmed. Their original text remains retained.',
        );
      return parsed.data.saved;
    },
  };
}
/** Older reports have no editor token. Their token authorizes only lookup of
 * that exact original; reviewing them cannot replace the current raw report. */
export async function openProjectDailyReportEntry(
  projectId: string,
  key: string,
  channel: Channel = openProjectDailyReportChannel(),
) {
  z.uuid().parse(projectId);
  z.uuid().parse(key);
  let view = decodeProjectDailyReportEntry(
    await channel.exchange({ action: 'inspectEntry', projectId, key }),
    projectId,
    key,
  );
  return {
    get view(): ProjectDailyReportEntry {
      return structuredClone(view);
    },
    checkReceipt: async () => {
      if (!['sending', 'review'].includes(view.status))
        throw Error('This original report is not waiting for a receipt check.');
      const reply = await channel.exchange({
        action: 'checkReceipt',
        projectId,
        key,
        token: view.token,
      });
      const checked = decodeProjectDailyReportEntry(reply, projectId, key);
      if (
        !(
          reply &&
          typeof reply === 'object' &&
          'receiptRequested' in reply &&
          reply.receiptRequested === true
        ) ||
        !sameProjectDailyReportTarget(checked.target, view.target) ||
        !sameProjectDailyReportForm(checked.values, view.values)
      )
        throw Error(
          'The original report receipt lookup was not confirmed. Its saved text remains unchanged.',
        );
      // A request-only reply leaves the original held view untouched. An
      // exact receipt already reconciled by native storage can be shown now.
      if (checked.status === 'done') view = checked;
    },
  };
}
export async function openProjectDailyReportSession(
  projectId: string,
  channel: Channel = openProjectDailyReportChannel(),
): Promise<ProjectDailyReportSession> {
  z.uuid().parse(projectId);
  let current = decodeProjectDailyReportView(
    await channel.exchange({ action: 'read', projectId }),
    projectId,
  );
  const reviewedTarget =
    current.currentTarget && structuredClone(current.currentTarget);
  const reviewedPolicy = current.policy && structuredClone(current.policy);
  let failed = false;
  let serial: Promise<void> = Promise.resolve();
  let submission: string | undefined;
  let restart: string | undefined;
  let fresh: string | undefined;
  const run = <T>(task: () => Promise<T>): Promise<T> => {
    const result = serial.then(task);
    serial = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
  const notify = () => {
    if (typeof window !== 'undefined')
      window.dispatchEvent(new Event('phone-editor-updated'));
  };
  const writable = () => {
    if (
      failed ||
      current.status !== 'draft' ||
      current.conflict ||
      !current.canSave ||
      !reviewedTarget ||
      !reviewedPolicy ||
      !current.currentTarget ||
      !sameProjectDailyReportTarget(current.target, reviewedTarget) ||
      !sameProjectDailyReportTarget(current.currentTarget, reviewedTarget) ||
      !sameProjectDailyReportPolicy(current.policy, reviewedPolicy)
    )
      throw Error(
        'This daily report remains retained or awaits confirmation. Reopen its exact current source before editing.',
      );
    return reviewedTarget;
  };
  const mutate = async (
    target: ProjectDailyReportTarget,
    request: Record<string, unknown>,
    valid: (view: ProjectDailyReportView) => boolean,
  ) => {
    try {
      const next = decodeProjectDailyReportView(
        await channel.exchange({
          projectId,
          target,
          token: current.token,
          ...request,
        }),
        projectId,
      );
      if (!valid(next))
        throw Error(
          'The report save was not confirmed. Review the original retained work update before another change.',
        );
      current = next;
    } catch (error) {
      failed = true;
      throw error;
    }
  };
  const sameDraft = (
    next: ProjectDailyReportView,
    target: ProjectDailyReportTarget,
    values: ProjectDailyReportForm,
  ) =>
    next.status === 'draft' &&
    !next.conflict &&
    sameProjectDailyReportForm(next.values, values) &&
    sameProjectDailyReportTarget(next.target, target) &&
    !!next.currentTarget &&
    sameProjectDailyReportTarget(next.currentTarget, target) &&
    sameProjectDailyReportPolicy(next.policy, reviewedPolicy);
  const start = (changed: boolean) =>
    run(async () => {
      if (
        failed ||
        !reviewedTarget ||
        !reviewedPolicy ||
        !current.currentTarget ||
        !sameProjectDailyReportTarget(current.currentTarget, reviewedTarget) ||
        !sameProjectDailyReportPolicy(current.policy, reviewedPolicy) ||
        (changed
          ? current.status !== 'draft' || !current.canStartFresh
          : current.status === 'draft' || !current.canStartCurrent)
      )
        throw Error(
          'Review the current project report source before starting another work update.',
        );
      const id = changed
        ? (fresh ??= crypto.randomUUID())
        : (restart ??= crypto.randomUUID());
      const values = newProjectDailyReportForm(reviewedPolicy);
      await mutate(
        reviewedTarget,
        { action: changed ? 'startFresh' : 'start', restart: id, values },
        (next) => sameDraft(next, reviewedTarget, values),
      );
      submission = undefined;
      restart = undefined;
      fresh = undefined;
      notify();
    });
  return {
    get view() {
      return structuredClone(current);
    },
    save: (values) => {
      const input = projectDailyReportFormSchema.parse(values);
      return run(async () => {
        const target = writable();
        await mutate(target, { action: 'save', values: input }, (next) =>
          sameDraft(next, target, input),
        );
        notify();
      });
    },
    submit: () =>
      run(async () => {
        const target = writable();
        const original = current.values;
        if (!current.canSubmit || !original)
          throw Error(
            'Save a valid work date, worker counts, completed work and next work plan before queueing.',
          );
        validateProjectDailyReportSubmission(original, reviewedPolicy);
        submission ??= crypto.randomUUID();
        await mutate(
          target,
          { action: 'submit', submission },
          (next) =>
            next.status !== 'draft' &&
            next.submissionId === submission &&
            sameProjectDailyReportTarget(next.target, target) &&
            sameProjectDailyReportForm(next.values, original),
        );
        notify();
      }),
    startCurrent: () => start(false),
    startFresh: () => start(true),
    history: (cursor = '') =>
      run(() => readProjectDailyReportHistory(projectId, cursor, channel)),
    checkReceipt: () =>
      run(async () => {
        if (
          !['sending', 'review'].includes(current.status) ||
          !current.submissionId
        )
          throw Error(
            'This report is not waiting for an original receipt check.',
          );
        const original = current;
        const reply = await channel.exchange({
          action: 'checkReceipt',
          projectId,
          token: original.token,
        });
        const checked = decodeProjectDailyReportView(reply, projectId);
        if (
          !(
            reply &&
            typeof reply === 'object' &&
            'receiptRequested' in reply &&
            reply.receiptRequested === true
          ) ||
          checked.submissionId !== original.submissionId ||
          !sameProjectDailyReportTarget(checked.target, original.target) ||
          !sameProjectDailyReportForm(checked.values, original.values)
        )
          throw Error(
            'The original report receipt lookup was not confirmed. Keep its retained text for review.',
          );
        if (checked.status === 'done') current = checked;
      }),
  };
}
