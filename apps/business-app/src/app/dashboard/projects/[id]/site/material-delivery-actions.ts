'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { evidenceStatementWasRejected } from './evidence-commit';
import { saveHostedProjectMaterialTransition } from './material-transition-actions';
import { newProjectMaterialTransitionForm } from '../../project-material-transition-schema';

type Result = { saved: boolean; message: string };
const uuid = z.uuid();
const materialAcknowledgment = z.object({ saved: z.literal(true) }).strict();
function rawValue(form: FormData, key: string): string {
  const value = form.get(key);
  if (value === null) return '';
  if (typeof value !== 'string')
    throw Error('Enter a text value for ' + key + '.');
  return value;
}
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
      message: dispatched
        ? 'Ordering permission outcome could not be confirmed. Refresh and review access before retrying.'
        : e instanceof Error
          ? e.message
          : 'Cannot update ordering permission.',
    };
  }
}
export async function saveMaterialDelivery(
  projectId: string,
  form: FormData,
): Promise<Result> {
  try {
    const materialId = uuid.parse(form.get('material_id'));
    const action = z
      .enum(['place_outside_order', 'update_eta', 'confirm_received'])
      .parse(form.get('action_type'));
    const result = await saveHostedProjectMaterialTransition(
      projectId,
      materialId,
      {
        ...newProjectMaterialTransitionForm(),
        action,
        reference: rawValue(form, 'reference'),
        delivery_date: rawValue(form, 'delivery_date'),
        delivery_window: rawValue(form, 'delivery_window'),
        order_amount: rawValue(form, 'order_amount'),
        received_quantity: rawValue(form, 'received_quantity'),
      },
    );
    if (!result.ok) return { saved: false, message: result.message };
    return {
      saved: true,
      message:
        action === 'place_outside_order'
          ? 'Outside order and its details recorded. Client can see the delivery estimate.'
          : action === 'update_eta'
            ? 'Expected delivery updated for the client.'
            : 'Material arrival and its received quantity confirmed.',
    };
  } catch (error) {
    return {
      saved: false,
      message:
        error instanceof Error
          ? error.message
          : 'Cannot save material delivery.',
    };
  }
}
export async function saveMaterialOrderAmount(
  projectId: string,
  form: FormData,
): Promise<Result> {
  try {
    const result = await saveHostedProjectMaterialTransition(
      projectId,
      uuid.parse(form.get('material_id')),
      {
        ...newProjectMaterialTransitionForm(),
        action: 'order_amount',
        order_amount: rawValue(form, 'order_amount'),
      },
    );
    return result.ok
      ? { saved: true, message: 'Order amount saved.' }
      : { saved: false, message: result.message };
  } catch (error) {
    return {
      saved: false,
      message:
        error instanceof Error
          ? error.message
          : 'Cannot save the order amount.',
    };
  }
}
