import { z } from 'zod';
import { openProjectMarketplaceRequestChannel } from '../phone-editor';
import {
  compatibleProjectMarketplaceRequestOffer,
  projectMarketplaceRequestFormSchema,
  projectMarketplaceRequestOfferSchema,
  projectMarketplaceRequestTargetSchema,
  projectMarketplaceRequestTotal,
  projectMarketplaceRequestTotalSchema,
} from './project-marketplace-request-schema';
import {
  sameProjectMarketplaceRequestOffer,
  sameProjectMarketplaceRequestTarget,
  type ProjectMarketplaceRequestView,
} from './project-marketplace-request-model';
import {
  PROJECT_MARKETPLACE_REQUEST_MAX_OFFERS,
  type ProjectMarketplaceRequestForm,
  type ProjectMarketplaceRequestTarget,
} from './project-marketplace-request-types';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const cursorSchema = z.string().regex(/^(?:0|[1-9][0-9]{0,3})$/);
const identitySchema = z
  .object({ projectId: z.uuid(), materialId: z.uuid() })
  .strict();
const receiptSchema = z
  .object({
    ok: z.literal(true),
    operation: z.literal('marketplace_request'),
    projectId: z.uuid(),
    materialId: z.uuid(),
    orderId: z.uuid(),
    submissionId: z.uuid(),
    target: projectMarketplaceRequestTargetSchema,
    offer: projectMarketplaceRequestOfferSchema,
    total: projectMarketplaceRequestTotalSchema,
    status: z.literal('requested'),
  })
  .strict();
const viewSchema = identitySchema.extend({
  supported: z.literal(true),
  target: projectMarketplaceRequestTargetSchema,
  currentTarget: projectMarketplaceRequestTargetSchema.nullable(),
  token: hash,
  values: projectMarketplaceRequestFormSchema.nullable(),
  currentValues: z.object({ offer: z.null() }).strict(),
  offers: z
    .array(projectMarketplaceRequestOfferSchema)
    .max(PROJECT_MARKETPLACE_REQUEST_MAX_OFFERS),
  status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
  conflict: z.boolean(),
  message: z.string().max(2000),
  canSave: z.boolean(),
  canSubmit: z.boolean(),
  canStartCurrent: z.boolean(),
  canStartFresh: z.boolean(),
  submissionId: z.uuid().nullable(),
  receipt: receiptSchema.nullable(),
  receiptRequested: z.literal(true).optional(),
});
const historySchema = identitySchema
  .extend({
    supported: z.literal(true),
    history: z
      .object({
        items: z
          .array(
            z
              .object({
                id: hash,
                status: z.enum(['draft', 'done', 'cancelled']),
                target: projectMarketplaceRequestTargetSchema,
                values: projectMarketplaceRequestFormSchema,
              })
              .strict()
              .refine(
                (copy) => copy.status === 'draft' || copy.values.offer !== null,
              ),
          )
          .max(4),
        next: cursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
const savedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            identitySchema
              .extend({
                item: projectMarketplaceRequestTargetSchema.shape.item,
              })
              .strict(),
          )
          .max(4),
        next: cursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type ProjectMarketplaceRequestHistory = z.infer<
  typeof historySchema
>['history'];
export type ProjectMarketplaceRequestSaved = z.infer<
  typeof savedSchema
>['saved'];
export type ProjectMarketplaceRequestSession = {
  readonly view: ProjectMarketplaceRequestView;
  save: (values: ProjectMarketplaceRequestForm) => Promise<void>;
  submit: () => Promise<void>;
  startCurrent: () => Promise<void>;
  startFresh: () => Promise<void>;
  history: (cursor?: string) => Promise<ProjectMarketplaceRequestHistory>;
  checkReceipt: () => Promise<void>;
};
type Channel = ReturnType<typeof openProjectMarketplaceRequestChannel>;
const unavailable =
  'The original material, selected supplier or native capability could not be confirmed. Its saved copy remains retained.';

function sameForm(
  a: ProjectMarketplaceRequestForm | null,
  b: ProjectMarketplaceRequestForm | null,
) {
  if (!a || !b) return a === b;
  if (!a.offer || !b.offer) return a.offer === b.offer;
  return sameProjectMarketplaceRequestOffer(a.offer, b.offer);
}
function decode(
  value: unknown,
  projectId: string,
  materialId: string,
): ProjectMarketplaceRequestView {
  const parsed = viewSchema.safeParse(value);
  if (!parsed.success) throw Error(unavailable);
  const next = parsed.data;
  if (
    next.projectId !== projectId ||
    next.materialId !== materialId ||
    next.target.materialId !== materialId ||
    (next.currentTarget && next.currentTarget.materialId !== materialId) ||
    new Set(next.offers.map((offer) => offer.productId)).size !==
      next.offers.length ||
    new Set(next.offers.map((offer) => offer.currency)).size > 1 ||
    next.offers.some(
      (offer) =>
        !next.currentTarget ||
        !compatibleProjectMarketplaceRequestOffer(next.currentTarget, offer),
    )
  )
    throw Error(unavailable);
  if (
    !next.currentTarget &&
    (next.canSave ||
      next.canSubmit ||
      next.canStartCurrent ||
      next.canStartFresh ||
      next.offers.length ||
      !next.values)
  )
    throw Error(unavailable);
  if (next.status === 'draft') {
    if (next.submissionId || next.receipt || next.canStartCurrent)
      throw Error(unavailable);
    if (
      next.canSave &&
      (next.conflict ||
        !next.currentTarget ||
        !sameProjectMarketplaceRequestTarget(next.target, next.currentTarget))
    )
      throw Error(unavailable);
    if (
      next.canSubmit &&
      (!next.canSave ||
        !next.values?.offer ||
        !next.offers.some((offer) =>
          sameProjectMarketplaceRequestOffer(offer, next.values!.offer!),
        ))
    )
      throw Error(unavailable);
  } else {
    if (
      !next.submissionId ||
      !next.values?.offer ||
      next.canSave ||
      next.canSubmit ||
      next.canStartFresh
    )
      throw Error(unavailable);
    if (next.status !== 'done' && (next.receipt || next.canStartCurrent))
      throw Error(unavailable);
  }
  if (next.status === 'done') {
    const receipt = next.receipt;
    const offer = next.values?.offer;
    if (
      !receipt ||
      !offer ||
      receipt.projectId !== projectId ||
      receipt.materialId !== materialId ||
      receipt.submissionId !== next.submissionId ||
      !sameProjectMarketplaceRequestTarget(receipt.target, next.target) ||
      !sameProjectMarketplaceRequestOffer(receipt.offer, offer) ||
      receipt.total !==
        projectMarketplaceRequestTotal(next.target.quantity, offer.price)
    )
      throw Error(unavailable);
    if (
      next.canStartCurrent &&
      (!next.currentTarget ||
        (next.currentTarget.context === next.target.context &&
          next.currentTarget.version <= next.target.version))
    )
      throw Error(unavailable);
  }
  return next;
}

export async function readProjectMarketplaceRequestHistory(
  projectId: string,
  materialId: string,
  cursor = '',
  channel: Channel = openProjectMarketplaceRequestChannel(),
): Promise<ProjectMarketplaceRequestHistory> {
  const identity = identitySchema.parse({ projectId, materialId });
  const pageCursor = cursor ? cursorSchema.parse(cursor) : undefined;
  const result = historySchema.safeParse(
    await channel.exchange({
      action: 'history',
      ...identity,
      ...(pageCursor === undefined ? {} : { cursor: pageCursor }),
    }),
  );
  if (
    !result.success ||
    result.data.projectId !== projectId ||
    result.data.materialId !== materialId ||
    result.data.history.items.some(
      (copy) => copy.target.materialId !== materialId,
    ) ||
    new Set(result.data.history.items.map((copy) => copy.id)).size !==
      result.data.history.items.length
  )
    throw Error(
      'Earlier supplier quotes could not be confirmed. Their original saved copies remain retained.',
    );
  return result.data.history;
}
export function openProjectMarketplaceRequestSaved(
  channel: Channel = openProjectMarketplaceRequestChannel(),
) {
  return {
    read: async (cursor?: string): Promise<ProjectMarketplaceRequestSaved> => {
      const next =
        cursor === undefined ? undefined : cursorSchema.parse(cursor);
      const result = savedSchema.safeParse(
        await channel.exchange({
          action: 'list',
          ...(next === undefined ? {} : { cursor: next }),
        }),
      );
      if (
        !result.success ||
        new Set(
          result.data.saved.items.map(
            (item) => item.projectId + ':' + item.materialId,
          ),
        ).size !== result.data.saved.items.length
      )
        throw Error(
          'Saved supplier requests could not be confirmed. They remain on this phone.',
        );
      return result.data.saved;
    },
  };
}

export async function openProjectMarketplaceRequestSession(
  projectId: string,
  materialId: string,
  channel: Channel = openProjectMarketplaceRequestChannel(),
): Promise<ProjectMarketplaceRequestSession> {
  const identity = identitySchema.parse({ projectId, materialId });
  let current = decode(
    await channel.exchange({ action: 'read', ...identity }),
    projectId,
    materialId,
  );
  const reviewedTarget =
    current.currentTarget && structuredClone(current.currentTarget);
  let failed = false;
  let serial: Promise<void> = Promise.resolve();
  let submission: string | undefined;
  let restart: string | undefined;
  let fresh: string | undefined;
  const notify = () => {
    if (typeof window !== 'undefined')
      window.dispatchEvent(new Event('phone-editor-updated'));
  };
  const run = <T>(task: () => Promise<T>): Promise<T> => {
    const result = serial.then(task);
    serial = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
  const writable = () => {
    if (
      failed ||
      current.conflict ||
      current.status !== 'draft' ||
      !current.canSave ||
      !reviewedTarget ||
      !current.currentTarget ||
      !sameProjectMarketplaceRequestTarget(current.target, reviewedTarget) ||
      !sameProjectMarketplaceRequestTarget(
        current.currentTarget,
        reviewedTarget,
      )
    )
      throw Error(
        'This supplier request is retained for review or awaits confirmation. Reopen its original saved copy.',
      );
    return reviewedTarget;
  };
  const mutation = async (
    target: ProjectMarketplaceRequestTarget,
    request: Record<string, unknown>,
    valid: (next: ProjectMarketplaceRequestView) => boolean,
  ) => {
    try {
      const next = decode(
        await channel.exchange({
          ...identity,
          target,
          token: current.token,
          ...request,
        }),
        projectId,
        materialId,
      );
      if (!valid(next))
        throw Error(
          'The supplier request save was not confirmed. Reopen its retained copy before another change.',
        );
      current = next;
    } catch (error) {
      failed = true;
      throw error;
    }
  };
  const start = (freshCopy: boolean) =>
    run(async () => {
      if (
        failed ||
        !reviewedTarget ||
        !current.currentTarget ||
        !sameProjectMarketplaceRequestTarget(
          reviewedTarget,
          current.currentTarget,
        ) ||
        current.status !== (freshCopy ? 'draft' : 'done') ||
        !(freshCopy ? current.canStartFresh : current.canStartCurrent)
      )
        throw Error(
          'Review the current material and supplier terms before starting another request.',
        );
      const key = freshCopy
        ? (fresh ??= crypto.randomUUID())
        : (restart ??= crypto.randomUUID());
      await mutation(
        reviewedTarget,
        {
          action: freshCopy ? 'startFresh' : 'start',
          restart: key,
          values: { offer: null },
        },
        (next) =>
          next.status === 'draft' &&
          !next.conflict &&
          next.values?.offer === null &&
          sameProjectMarketplaceRequestTarget(next.target, reviewedTarget) &&
          !!next.currentTarget &&
          sameProjectMarketplaceRequestTarget(
            next.currentTarget,
            reviewedTarget,
          ),
      );
      submission = undefined;
      notify();
    });
  return {
    get view() {
      return structuredClone(current);
    },
    save: (values) => {
      const input = projectMarketplaceRequestFormSchema.parse(values);
      return run(async () => {
        const target = writable();
        if (
          input.offer &&
          !current.offers.some((offer) =>
            sameProjectMarketplaceRequestOffer(offer, input.offer!),
          )
        )
          throw Error(
            'That exact supplier quote is no longer current. Review the original and current terms before choosing again.',
          );
        await mutation(
          target,
          { action: 'save', values: input },
          (next) =>
            next.status === 'draft' &&
            !next.conflict &&
            sameForm(next.values, input) &&
            sameProjectMarketplaceRequestTarget(next.target, target) &&
            !!next.currentTarget &&
            sameProjectMarketplaceRequestTarget(next.currentTarget, target),
        );
        notify();
      });
    },
    submit: () =>
      run(async () => {
        const target = writable();
        const selected = current.values?.offer;
        if (
          !current.canSubmit ||
          !selected ||
          !current.offers.some((offer) =>
            sameProjectMarketplaceRequestOffer(offer, selected),
          )
        )
          throw Error(
            'Save a current compatible supplier quote before explicitly queueing it.',
          );
        submission ??= crypto.randomUUID();
        await mutation(
          target,
          { action: 'submit', submission },
          (next) =>
            ['pending', 'sending', 'review', 'done'].includes(next.status) &&
            next.submissionId === submission &&
            !!next.values?.offer &&
            sameProjectMarketplaceRequestOffer(next.values.offer, selected) &&
            sameProjectMarketplaceRequestTarget(next.target, target),
        );
        notify();
      }),
    startCurrent: () => start(false),
    startFresh: () => start(true),
    history: (cursor = '') =>
      run(() =>
        readProjectMarketplaceRequestHistory(
          projectId,
          materialId,
          cursor,
          channel,
        ),
      ),
    checkReceipt: () =>
      run(async () => {
        if (
          !['sending', 'review'].includes(current.status) ||
          !current.submissionId ||
          !current.values?.offer
        )
          throw Error(
            'Only an uncertain submitted supplier request can check its original receipt.',
          );
        const reply = await channel.exchange({
          action: 'checkReceipt',
          ...identity,
          token: current.token,
        });
        const next = decode(reply, projectId, materialId);
        if (
          (reply as { receiptRequested?: unknown }).receiptRequested !== true ||
          next.submissionId !== current.submissionId ||
          !sameForm(next.values, current.values) ||
          !sameProjectMarketplaceRequestTarget(next.target, current.target)
        )
          throw Error(
            'The original receipt lookup was not confirmed. The supplier request remains retained.',
          );
        notify();
      }),
  };
}
