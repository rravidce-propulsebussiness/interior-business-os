'use client';
import { usesPhoneDraft } from '../phone-draft-mode';
import { phoneSite } from '../phone-site';
import { useActionState, type ComponentProps } from 'react';
import { ProjectProcurementEntry } from './project-procurement-entry';
import { useRouter } from 'next/navigation';
import {
  saveMaterialOrderPermission,
  saveMaterialDelivery,
  saveMaterialOrderAmount,
} from './[id]/site/material-delivery-actions';

type Result = { saved: boolean; message: string };
const initial: Result = { saved: false, message: '' };
export function MaterialOrderingAccess(
  props: ComponentProps<typeof WebsiteMaterialOrderingAccess>,
) {
  return usesPhoneDraft() ? (
    <ProjectProcurementEntry
      operation="material_order_permission"
      projectId={props.projectId}
      recordId={props.projectId}
    />
  ) : (
    <WebsiteMaterialOrderingAccess {...props} />
  );
}
function WebsiteMaterialOrderingAccess({
  projectId,
  users,
  grants,
}: {
  projectId: string;
  users: { id: string; label: string }[];
  grants: { userId: string; canOrder: boolean }[];
}) {
  const router = useRouter();
  const [state, submit, pending] = useActionState(
    async (_p: Result, form: FormData) => {
      if (usesPhoneDraft())
        return {
          saved: false,
          message: 'Review the current retained ordering permission form.',
        };
      const r = await saveMaterialOrderPermission(projectId, form);
      if (r.saved) router.refresh();
      return r;
    },
    initial,
  );
  return (
    <details className="pv2-material-order-access">
      <summary>Who can order materials?</summary>
      <form action={submit} className="pv2-form">
        <label>
          Project team member
          <select required name="user_id" defaultValue="">
            <option value="" disabled>
              Select assigned employee
            </option>
            {users.map((x) => (
              <option value={x.id} key={x.id}>
                {x.label}{' '}
                {grants.some((g) => g.userId === x.id && g.canOrder)
                  ? '· Can order'
                  : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          Ordering access
          <select name="allowed" defaultValue="true">
            <option value="true">Allow outside material orders</option>
            <option value="false">Remove ordering permission</option>
          </select>
        </label>
        <button
          className="pv2-button pv2-primary"
          type="submit"
          disabled={pending}
        >
          {pending ? 'Saving…' : 'Save permission'}
        </button>
        {state.message && (
          <p
            role="status"
            className={'pv2-form-feedback ' + (state.saved ? 'good' : 'bad')}
          >
            {state.message}
          </p>
        )}
      </form>
    </details>
  );
}
function DeliveryCommandForm({
  projectId,
  material,
  action,
}: {
  projectId: string;
  material: {
    id: string;
    status: string;
    source: string;
    reference: string;
    date: string | null;
    window: string | null;
  };
  action: 'place_outside_order' | 'update_eta' | 'confirm_received';
}) {
  const router = useRouter();
  const [result, submit, pending] = useActionState(
    async (_p: Result, form: FormData) => {
      const r = await (phoneSite('delivery', projectId, form) ??
        saveMaterialDelivery(projectId, form));
      if (r.saved) router.refresh();
      return r;
    },
    initial,
  );
  const delivery = action !== 'confirm_received';
  return (
    <form className="pv2-form" action={submit}>
      <input type="hidden" name="material_id" value={material.id} />
      <input type="hidden" name="action_type" value={action} />
      {action === 'place_outside_order' && (
        <label>
          Outside supplier / order reference
          <input
            name="reference"
            required
            minLength={3}
            maxLength={500}
            placeholder="Supplier name, confirmation number or outside PO"
          />
        </label>
      )}
      {action === 'place_outside_order' && (
        <label>
          Order amount (₹)
          <input
            name="order_amount"
            type="number"
            min="0"
            step="0.01"
            max="100000000"
            placeholder="Optional"
          />
        </label>
      )}
      {action === 'confirm_received' && (
        <label>
          Quantity received
          <input
            name="received_quantity"
            type="number"
            min="0.001"
            step="0.001"
            max="100000000"
            placeholder="Leave blank if the received quantity is unknown"
          />
        </label>
      )}
      {delivery && (
        <>
          <label>
            Expected delivery date
            <input
              name="delivery_date"
              type="date"
              required
              defaultValue={material.date ?? ''}
            />
          </label>
          <label>
            Delivery time window
            <select
              name="delivery_window"
              defaultValue={material.window ?? 'evening'}
            >
              <option value="morning">Morning</option>
              <option value="afternoon">Afternoon</option>
              <option value="evening">Evening</option>
              <option value="anytime">Any time</option>
            </select>
          </label>
        </>
      )}
      <button
        className="pv2-button pv2-primary"
        type="submit"
        disabled={pending}
      >
        {pending
          ? 'Saving…'
          : action === 'place_outside_order'
            ? 'Record outside order'
            : action === 'update_eta'
              ? 'Save delivery estimate'
              : 'Confirm materials received'}
      </button>
      {result.message && (
        <p
          role="status"
          className={'pv2-form-feedback ' + (result.saved ? 'good' : 'bad')}
        >
          {result.message}
        </p>
      )}
    </form>
  );
}
export function MaterialDeliveryActions({
  projectId,
  material,
  canOrder,
  canReceive,
}: {
  projectId: string;
  material: {
    id: string;
    status: string;
    source: string;
    reference: string;
    date: string | null;
    window: string | null;
  };
  canOrder: boolean;
  canReceive: boolean;
}) {
  if (usesPhoneDraft()) return null;
  const status = material.status;
  const isMarketplacePending =
    material.source === 'marketplace' &&
    material.reference.startsWith('Marketplace request ') &&
    !material.reference.startsWith('Marketplace request rejected ');
  const canPlace = status === 'approved' && canOrder && !isMarketplacePending;
  const canEta = status === 'ordered' && canOrder;
  const canConfirm = status === 'ordered' && canReceive;
  if (!canPlace && !canEta && !canConfirm) return null;
  return (
    <details className="pv2-material-delivery-actions">
      <summary>
        {canPlace ? 'Record outside order' : 'Delivery schedule & arrival'}
      </summary>
      {canPlace && (
        <DeliveryCommandForm
          projectId={projectId}
          material={material}
          action="place_outside_order"
        />
      )}
      {canEta && (
        <DeliveryCommandForm
          projectId={projectId}
          material={material}
          action="update_eta"
        />
      )}
      {canConfirm && (
        <DeliveryCommandForm
          projectId={projectId}
          material={material}
          action="confirm_received"
        />
      )}
    </details>
  );
}

/** Order amount for an outside order that was placed or received without one. */
function HostedMaterialOrderAmountForm({
  projectId,
  materialId,
  amount,
}: {
  projectId: string;
  materialId: string;
  amount: string;
}) {
  const router = useRouter();
  const [state, submit, pending] = useActionState(
    async (_p: Result, form: FormData) => {
      const r = await (phoneSite('order_amount', projectId, form) ??
        saveMaterialOrderAmount(projectId, form));
      if (r.saved) router.refresh();
      return r;
    },
    initial,
  );
  return (
    <details className="pv2-edit-drawer">
      <summary>{amount ? 'Edit order amount' : 'Add order amount'}</summary>
      <form className="pv2-form" action={submit}>
        <input type="hidden" name="material_id" value={materialId} />
        <label>
          Order amount (₹)
          <input
            name="order_amount"
            type="number"
            min="0"
            step="0.01"
            max="100000000"
            required
            defaultValue={amount}
          />
        </label>
        <button
          className="pv2-button pv2-primary"
          type="submit"
          disabled={pending}
        >
          {pending ? 'Saving…' : 'Save amount'}
        </button>
        {state.message && (
          <p
            role="status"
            className={'pv2-form-feedback ' + (state.saved ? 'good' : 'bad')}
          >
            {state.message}
          </p>
        )}
      </form>
    </details>
  );
}

export function MaterialOrderAmountForm(props: {
  projectId: string;
  materialId: string;
  amount: string;
}) {
  return usesPhoneDraft() ? null : <HostedMaterialOrderAmountForm {...props} />;
}
