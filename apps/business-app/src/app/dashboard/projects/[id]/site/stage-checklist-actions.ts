'use server';

import { revalidatePath } from 'next/cache';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { uploadProjectSiteMedia } from './actions';
import { verifyProjectStageQcEvidence } from './qc-evidence';
import {
  projectMarketplaceRequestCommandSchema,
  projectMarketplaceRequestDatabaseReceiptSchema,
  projectMarketplaceRequestTotal,
} from '../../project-marketplace-request-schema';
import type { ProjectMarketplaceRequestReceipt } from '../../project-marketplace-request-types';

type Result = { saved: boolean; message: string };
const uuid = z.uuid();
const materialSchema = z
  .object({
    item: z.string().trim().min(2).max(200),
    quantity: z.coerce.number().positive().max(100000000),
    unit: z.enum([
      'bags',
      'kg',
      'tonnes',
      'litres',
      'nos',
      'sqft',
      'sqm',
      'cft',
      'cum',
      'yards',
      'metres',
      'feet',
    ]),
    notes: z.string().max(3000).default(''),
  })
  .strict();
const checklistSchema = z.object({
  projectId: uuid,
  stageId: uuid,
  kind: z.enum(['work', 'check']),
  index: z.number().int().min(0),
  title: z.string().min(3).max(200),
});
async function context(projectId: string) {
  const services = await serverServices();
  const actor = await services.authorization.requireAuthenticatedUser();
  const org = await activeOrganization();
  if (!org) throw new Error('Select an active company');
  uuid.parse(projectId);
  return {
    client: services.client,
    org: org.organizationId,
    actorId: actor.id,
  };
}
const refresh = (id: string) => {
  revalidatePath('/dashboard/projects/' + id);
  revalidatePath('/dashboard/projects/' + id + '/timeline');
  revalidatePath('/dashboard/projects/' + id + '/checks');
  revalidatePath('/dashboard/projects/' + id + '/procurement');
};
export async function saveProjectMaterials(
  projectId: string,
  form: FormData,
  stageId?: string,
  activityIndex?: number,
): Promise<Result> {
  try {
    const raw = JSON.parse(String(form.get('items') ?? 'null')) as unknown;
    const items = z.array(materialSchema).min(1).max(12).parse(raw);
    const { client, org } = await context(projectId);
    if (stageId) uuid.parse(stageId);
    if (activityIndex !== undefined) {
      if (!stageId)
        throw new Error('A work item requires a construction stage');
      z.number().int().min(0).max(300).parse(activityIndex);
    }
    const response =
      stageId && activityIndex !== undefined
        ? await client.rpc(
            'project_stage_activity_material_batch' as never,
            {
              p_org: org,
              p_project: projectId,
              p_stage: stageId,
              p_items: items,
              p_activity_index: activityIndex,
            } as never,
          )
        : stageId
          ? await client.rpc(
              'project_stage_material_batch' as never,
              {
                p_org: org,
                p_project: projectId,
                p_stage: stageId,
                p_items: items,
              } as never,
            )
          : await client.rpc(
              'project_site_material_batch' as never,
              {
                p_org: org,
                p_project: projectId,
                p_items: items,
              } as never,
            );
    if (response.error) throw new Error(response.error.message);
    refresh(projectId);
    return { saved: true, message: items.length + ' material requests saved.' };
  } catch (error) {
    return {
      saved: false,
      message:
        error instanceof Error ? error.message : 'Unable to request materials',
    };
  }
}

/** Records a homeowner-to-supplier cash settlement on the existing project material request.
 * It does not create a company receipt, invoice, or cash expense. */
export async function recordHomeownerDirectSupplierCashPayment(
  projectId: string,
  form: FormData,
): Promise<Result> {
  try {
    const parsedProject = uuid.parse(projectId);
    const input = {
      materialId: uuid.parse(form.get('material_id')),
      amount: z.coerce
        .number()
        .finite()
        .positive()
        .max(100000000)
        .refine((value) => Math.round(value * 100) === value * 100)
        .parse(form.get('amount')),
      paidDate: z.iso.date().parse(form.get('paid_date')),
      supplier: z.string().trim().min(2).max(200).parse(form.get('supplier')),
      reference: z
        .string()
        .max(200)
        .default('')
        .parse(form.get('reference') ?? ''),
      note: z.string().trim().min(3).max(1500).parse(form.get('note')),
    };
    const { client, org } = await context(parsedProject);
    const response = await client.rpc(
      'project_material_homeowner_cash_paid' as never,
      {
        p_org: org,
        p_project: parsedProject,
        p_material: input.materialId,
        p_amount: input.amount,
        p_paid_date: input.paidDate,
        p_supplier: input.supplier,
        p_reference: input.reference,
        p_note: input.note,
      } as never,
    );
    if (response.error) throw new Error(response.error.message);
    refresh(parsedProject);
    return {
      saved: true,
      message:
        'Homeowner direct cash payment recorded for this supplier. No company receipt or expense was created.',
    };
  } catch (error) {
    return {
      saved: false,
      message:
        error instanceof Error
          ? error.message
          : 'Unable to record supplier cash payment',
    };
  }
}
export async function saveProjectStageItem(
  input: {
    projectId: string;
    stageId: string;
    kind: 'work' | 'check';
    index: number;
    title: string;
  },
  form: FormData,
): Promise<Result> {
  try {
    const parsed = checklistSchema.parse(input);
    const decision = String(form.get('decision') ?? '');
    if (
      !['done', 'reopen', 'failed'].includes(decision) ||
      (decision === 'failed' && parsed.kind === 'work')
    )
      throw new Error('Invalid checklist decision');
    const note = String(form.get('note') ?? '');
    if (note.length > 2000) throw new Error('Note is too long');
    const file = form.get('file');
    let photoId = String(form.get('photo_id') ?? '');
    if (photoId) uuid.parse(photoId);
    if (file instanceof File && file.size > 0) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
        throw new Error('Upload a JPEG, PNG or WebP inspection photo');
      const media = new FormData();
      media.set('file', file);
      media.set('category', 'inspection');
      media.set('caption', parsed.title.slice(0, 200));
      const result = await uploadProjectSiteMedia(parsed.projectId, media);
      if (!result.saved || !result.mediaId)
        throw new Error(result.message || 'Photo upload failed');
      photoId = result.mediaId;
    }
    if (parsed.kind === 'check' && decision === 'done' && !photoId)
      throw new Error(
        'Upload or choose an inspection photo before marking this check passed',
      );
    const { client, org, actorId } = await context(parsed.projectId);
    if (photoId)
      await verifyProjectStageQcEvidence(
        client,
        org,
        parsed.projectId,
        actorId,
        photoId,
      );
    const response = await client.rpc(
      'project_stage_checklist_command' as never,
      {
        p_org: org,
        p_project: parsed.projectId,
        p_stage: parsed.stageId,
        p_kind: parsed.kind,
        p_index: parsed.index,
        p_title: parsed.title,
        p_action: decision,
        p_note: note,
        p_photo: photoId || null,
      } as never,
    );
    if (response.error) throw new Error(response.error.message);
    try {
      refresh(parsed.projectId);
    } catch {
      /* The canonical check and evidence already committed. */
    }
    return {
      saved: true,
      message:
        decision === 'done'
          ? 'Item completed and recorded.'
          : decision === 'failed'
            ? 'Failed check recorded.'
            : 'Item reopened.',
    };
  } catch (error) {
    return {
      saved: false,
      message:
        error instanceof Error ? error.message : 'Unable to update checklist',
    };
  }
}

const batchCheck = z
  .object({
    index: z.number().int().min(0).max(200),
    title: z.string().trim().min(3).max(200),
    photo_id: uuid.nullable(),
    note: z.string().max(2000).default(''),
  })
  .strict();
export async function passProjectStageChecks(
  projectId: string,
  stageId: string,
  form: FormData,
): Promise<Result> {
  try {
    uuid.parse(stageId);
    const chosen = z
      .array(batchCheck)
      .min(1)
      .max(30)
      .parse(JSON.parse(String(form.get('items') ?? 'null')) as unknown);
    const finish = form.get('finish') === 'true';
    if (new Set(chosen.map((item) => item.index)).size !== chosen.length)
      throw new Error('Duplicate checklist item selected');
    const evidence = form.get('file');
    let commonPhoto = String(form.get('shared_photo_id') ?? '').trim();
    if (commonPhoto) uuid.parse(commonPhoto);
    if (evidence instanceof File && evidence.size > 0) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(evidence.type))
        throw new Error('Choose a JPEG, PNG or WebP inspection photo');
      const media = new FormData();
      media.set('file', evidence);
      media.set('category', 'inspection');
      media.set('caption', 'Selected stage inspection evidence');
      const uploaded = await uploadProjectSiteMedia(projectId, media);
      if (!uploaded.saved || !uploaded.mediaId)
        throw new Error(uploaded.message);
      commonPhoto = uploaded.mediaId;
    }
    if (
      commonPhoto &&
      chosen.length > 1 &&
      form.get('confirm_shared') !== 'true'
    )
      throw new Error(
        'Confirm the shared photo documents every selected inspection',
      );
    const sharedNote = String(form.get('batch_note') ?? '').trim();
    if (sharedNote.length > 2000)
      throw new Error('Inspection note is too long');
    const items = chosen.map((item) => ({
      index: item.index,
      title: item.title,
      note: sharedNote || item.note,
      photo_id: commonPhoto || item.photo_id,
    }));
    if (items.some((item) => !item.photo_id))
      throw new Error('Choose relevant photo evidence for each selected check');
    const { client, org, actorId } = await context(projectId);
    for (const mediaId of new Set(items.map((item) => item.photo_id))) {
      if (mediaId)
        await verifyProjectStageQcEvidence(
          client,
          org,
          projectId,
          actorId,
          mediaId,
        );
    }
    const response = await client.rpc(
      'project_stage_checklist_batch_command' as never,
      {
        p_org: org,
        p_project: projectId,
        p_stage: stageId,
        p_items: items,
        p_finish: finish,
      } as never,
    );
    if (response.error) throw new Error(response.error.message);
    try {
      refresh(projectId);
      revalidatePath('/dashboard/projects/' + projectId + '/execution');
    } catch {
      /* Accepted canonical checks retain their evidence. */
    }
    return {
      saved: true,
      message: finish
        ? items.length +
          ' checks passed; field work submitted for QC. The next eligible stage can now be started.'
        : items.length + ' checks passed. Formal QC approval remains separate.',
    };
  } catch (error) {
    return {
      saved: false,
      message:
        error instanceof Error
          ? error.message
          : 'Unable to pass selected checks',
    };
  }
}

/** Sends a separately approved site material to a real published marketplace seller.
 * A seller request is not a purchase order, payment or a delivered material.
 */
export async function requestMaterialFromMarketplace(
  projectId: string,
  form: FormData,
): Promise<Result> {
  try {
    const materialId = uuid.parse(form.get('materialId'));
    const productId = uuid.parse(form.get('productId'));
    const key = randomUUID();
    const { client, org } = await context(projectId);
    const { authorization } = await serverServices();
    await authorization.requirePermission(org, 'purchase.manage');
    const result = await client.rpc(
      'project_site_marketplace_order' as never,
      {
        p_org: org,
        p_project: projectId,
        p_material: materialId,
        p_product: productId,
        p_request_key: key,
      } as never,
    );
    if (result.error) throw new Error(result.error.message);
    if (!uuid.safeParse(result.data).success)
      throw new Error(
        'This supplier request could not be confirmed. Check the material register before trying again.',
      );
    try {
      refresh(projectId);
      revalidatePath('/dashboard/marketplace/orders');
    } catch {
      // A committed supplier request remains accepted if cache refresh fails.
    }
    return {
      saved: true,
      message:
        'Supplier request placed. Seller acceptance and delivery are separate steps.',
    };
  } catch (error) {
    return {
      saved: false,
      message:
        error instanceof Error
          ? error.message
          : 'Unable to send marketplace request',
    };
  }
}

type MarketplaceRequestResult =
  ProjectMarketplaceRequestReceipt | { ok: false; message: string };

async function marketplaceRequestReceipt(
  input: unknown,
  submissionId: string,
  readOnly: boolean,
): Promise<MarketplaceRequestResult> {
  try {
    const command = projectMarketplaceRequestCommandSchema.parse(input);
    const submission = uuid.parse(submissionId);
    const { client, org } = await context(command.projectId);
    const response = await client.rpc(
      readOnly
        ? 'project_marketplace_request_receipt_read'
        : 'project_marketplace_request_commit',
      {
        p_org: org,
        p_project: command.projectId,
        p_target: command.target,
        p_offer: command.values.offer,
        p_submission: submission,
      },
    );
    if (response.error) throw new Error(response.error.message);
    if (readOnly && response.data === null)
      return {
        ok: false,
        message:
          'No receipt has been confirmed for this original supplier request. Its saved copy remains held.',
      };
    const parsed = projectMarketplaceRequestDatabaseReceiptSchema.safeParse(
      response.data,
    );
    if (
      !parsed.success ||
      parsed.data.organization_id !== org ||
      parsed.data.project_id !== command.projectId ||
      parsed.data.material_id !== command.target.materialId ||
      parsed.data.submission_id !== submission ||
      JSON.stringify(parsed.data.target) !== JSON.stringify(command.target) ||
      JSON.stringify(parsed.data.offer) !==
        JSON.stringify(command.values.offer) ||
      parsed.data.total !==
        projectMarketplaceRequestTotal(
          command.target.quantity,
          command.values.offer.price,
        )
    )
      return {
        ok: false,
        message:
          'This exact supplier request could not be confirmed. Its saved copy remains held.',
      };
    try {
      refresh(command.projectId);
      revalidatePath('/dashboard/marketplace/orders');
    } catch {
      // Durable original receipt, independent of current seller decision/cache.
    }
    return {
      ok: true,
      operation: 'marketplace_request',
      projectId: command.projectId,
      materialId: command.target.materialId,
      orderId: parsed.data.order_id,
      submissionId: submission,
      target: command.target,
      offer: command.values.offer,
      total: parsed.data.total,
      status: 'requested',
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof z.ZodError
          ? 'Check the exact approved material and supplier offer.'
          : error instanceof Error
            ? error.message.slice(0, 220)
            : 'The supplier request could not be confirmed.',
    };
  }
}

export async function submitProjectMarketplaceRequest(
  input: unknown,
  submissionId: string,
): Promise<MarketplaceRequestResult> {
  return marketplaceRequestReceipt(input, submissionId, false);
}
export async function lookupProjectMarketplaceRequest(
  input: unknown,
  submissionId: string,
): Promise<MarketplaceRequestResult> {
  return marketplaceRequestReceipt(input, submissionId, true);
}
