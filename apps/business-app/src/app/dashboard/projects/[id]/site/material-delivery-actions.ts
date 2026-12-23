'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { evidenceStatementWasRejected } from './evidence-commit';

type Result = { saved: boolean; message: string };
const uuid = z.uuid();
const materialAcknowledgment = z.object({ saved: z.literal(true) }).strict();
async function context(projectId: string) {
  uuid.parse(projectId);
  const service = await serverServices();
  await service.authorization.requireAuthenticatedUser();
  const org = await activeOrganization();
  if (!org) throw new Error('Choose an active company.');
  return { client: service.client, org: org.organizationId };
}
function refresh(projectId: string) {
  // Invalidation is not part of the canonical transaction. Do not report a
  // committed action as failed merely because the cache could not refresh.
  try {
    revalidatePath('/dashboard/projects/' + projectId);
    revalidatePath('/dashboard/projects/' + projectId + '/timeline');
    revalidatePath('/dashboard/projects/' + projectId + '/procurement');
    revalidatePath('/client');
  } catch {
    /* The canonical write already returned successfully. */
  }
}
export async function saveMaterialOrderPermission(
  projectId: string,
  form: FormData,
): Promise<Result> {
  let dispatched = false;
  try {
    const user = uuid.parse(form.get('user_id'));
    const allowed =
      z.enum(['true', 'false']).parse(form.get('allowed')) === 'true';
    const { client, org } = await context(projectId);
    dispatched = true;
    const { data, error } = await client.rpc(
      'project_material_permission_set' as never,
      {
        p_org: org,
        p_project: projectId,
        p_user: user,
        p_allowed: allowed,
      } as never,
    );
    if (error) {
      if (evidenceStatementWasRejected(error)) dispatched = false;
      throw new Error(error.message);
    }
    if (!materialAcknowledgment.safeParse(data).success)
      throw new Error('Missing ordering permission acknowledgment.');
    refresh(projectId);
    return {
      saved: true,
      message: allowed
        ? 'Material-order permission granted for this project.'
        : 'Material-order permission revoked.',
    };
  } catch (e) {
    return {
      saved: false,
      message:
        dispatched
          ? 'Ordering permission outcome could not be confirmed. Refresh and review access before retrying.'
          : e instanceof Error
            ? e.message
            : 'Cannot update ordering permission.',
    };
  }
}
/** Match the existing money/quantity field precision without rounding or coercion. */
function optionalMaterialNumber(
  value: FormDataEntryValue | null,
  kind: 'amount' | 'quantity',
): number | null {
  if (value === null) return null;
  if (typeof value !== 'string')
    throw new Error('Enter a valid amount or quantity.');
  const text = value.trim();
  if (!text) return null;
  const pattern =
    kind === 'amount' ? /^\d+(?:\.\d{1,2})?$/ : /^\d+(?:\.\d{1,3})?$/;
  const number = Number(text);
  if (
    !pattern.test(text) ||
    !Number.isFinite(number) ||
    number > 100000000 ||
    (kind === 'quantity' && number === 0)
  )
    throw new Error('Enter a valid amount or quantity.');
  return number;
}
export async function saveMaterialDelivery(
  projectId: string,
  form: FormData,
): Promise<Result> {
  let deliveryDispatched = false;
  let deliveryRecorded = false;
  try {
    const id = uuid.parse(form.get('material_id'));
    const action = z
      .enum(['place_outside_order', 'update_eta', 'confirm_received'])
      .parse(form.get('action_type'));
    const reference = String(form.get('reference') ?? '').trim();
    const day = String(form.get('delivery_date') ?? '');
    const window = String(form.get('delivery_window') ?? '');
    if (
      action === 'place_outside_order' &&
      (reference.length < 3 || reference.length > 500)
    )
      throw new Error('Enter the outside supplier or order reference.');
    if (action !== 'confirm_received') {
      if (
        !z.iso.date().safeParse(day).success ||
        !['morning', 'afternoon', 'evening', 'anytime'].includes(window)
      )
        throw new Error('Choose the expected delivery date and time window.');
    }
    // Validate every applicable detail before the first server mutation.
    const amount =
      action === 'place_outside_order'
        ? optionalMaterialNumber(form.get('order_amount'), 'amount')
        : null;
    const received =
      action === 'confirm_received'
        ? optionalMaterialNumber(form.get('received_quantity'), 'quantity')
        : null;
    const { client, org } = await context(projectId);
    deliveryDispatched = true;
    const { data, error } = await client.rpc(
      'project_material_delivery_command' as never,
      {
        p_org: org,
        p_project: projectId,
        p_material: id,
        p_action: action,
        p_reference: action === 'place_outside_order' ? reference : null,
        p_expected_date: action === 'confirm_received' ? null : day,
        p_window: action === 'confirm_received' ? null : window,
      } as never,
    );
    if (error) {
      if (evidenceStatementWasRejected(error)) deliveryDispatched = false;
      throw new Error(error.message);
    }
    if (!materialAcknowledgment.safeParse(data).success)
      throw new Error('Missing delivery acknowledgment.');
    deliveryRecorded = true;
    if (
      (action === 'place_outside_order' && amount !== null) ||
      (action === 'confirm_received' && received !== null)
    ) {
      const details = await client.rpc(
        'project_material_details_set' as never,
        {
          p_org: org,
          p_project: projectId,
          p_material: id,
          p_order_amount: action === 'place_outside_order' ? amount : null,
          p_received_quantity: action === 'confirm_received' ? received : null,
        } as never,
      );
      if (details.error) throw new Error(details.error.message);
      if (!materialAcknowledgment.safeParse(details.data).success)
        throw new Error('Missing purchase details acknowledgment.');
    }
    refresh(projectId);
    return {
      saved: true,
      message:
        action === 'place_outside_order'
          ? 'Outside order recorded. Client can see the delivery estimate.'
          : action === 'update_eta'
            ? 'Expected delivery updated for the client.'
            : 'Material arrival confirmed and visible to the client.',
    };
  } catch (e) {
    // The existing writers are separate transactions. Never imply that a
    // successfully acknowledged status change was rolled back with its details.
    if (deliveryRecorded)
      return {
        saved: false,
        message:
          'Delivery status was recorded, but its amount or quantity was not confirmed. Refresh and review the material before retrying.',
      };
    if (deliveryDispatched)
      return {
        saved: false,
        message:
          'Delivery outcome could not be confirmed. Refresh and review the material before retrying.',
      };
    return {
      saved: false,
      message:
        e instanceof Error ? e.message : 'Cannot save material delivery.',
    };
  }
}

/** Record or correct what an outside order cost, after ordering or receipt. */
export async function saveMaterialOrderAmount(
  projectId: string,
  form: FormData,
): Promise<Result> {
  let dispatched = false;
  try {
    const id = uuid.parse(form.get('material_id'));
    const amount = optionalMaterialNumber(form.get('order_amount'), 'amount');
    if (amount === null) throw new Error('Enter the order amount.');
    const { client, org } = await context(projectId);
    dispatched = true;
    const { data, error } = await client.rpc(
      'project_material_details_set' as never,
      {
        p_org: org,
        p_project: projectId,
        p_material: id,
        p_order_amount: amount,
      } as never,
    );
    if (error) {
      if (evidenceStatementWasRejected(error)) dispatched = false;
      throw new Error(error.message);
    }
    if (!materialAcknowledgment.safeParse(data).success)
      throw new Error('Missing order amount acknowledgment.');
    refresh(projectId);
    return { saved: true, message: 'Order amount saved.' };
  } catch (e) {
    return {
      saved: false,
      message: dispatched
        ? 'Order amount outcome could not be confirmed. Refresh and review the material before retrying.'
        : e instanceof Error
          ? e.message
          : 'Cannot save the order amount.',
    };
  }
}
