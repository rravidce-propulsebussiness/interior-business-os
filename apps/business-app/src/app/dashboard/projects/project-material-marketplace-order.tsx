'use client';

import { useActionState } from 'react';
import { useRouter } from 'next/navigation';
import { requestMaterialFromMarketplace } from './[id]/site/stage-checklist-actions';
import type { StageMarketplaceProduct } from './project-v2-data';

import {
  compatibleMarketplaceOffers,
  marketplaceMaterialState,
  type MarketplaceMaterial,
} from './project-material-marketplace-policy';
export { normalizeMarketplaceUnit } from './project-material-marketplace-policy';

export function MaterialMarketplaceOrder({
  projectId,
  material,
  offers,
}: {
  projectId: string;
  material: MarketplaceMaterial;
  offers: StageMarketplaceProduct[];
}) {
  const router = useRouter();
  const [result, submit, pending] = useActionState(
    async (_old: { saved: boolean; message: string }, form: FormData) => {
      const response = await requestMaterialFromMarketplace(projectId, form);
      if (response.saved) router.refresh();
      return response;
    },
    { saved: false, message: '' },
  );
  const available = compatibleMarketplaceOffers(material, offers);
  const state = marketplaceMaterialState(material);
  if (state === 'accepted' || state === 'received')
    return (
      <p className="pv2-hint">
        {state === 'accepted'
          ? 'Supplier confirmed. Record delivery separately after receiving materials.'
          : 'Delivery marked received.'}
      </p>
    );
  if (state === 'pending')
    return (
      <p className="pv2-hint">
        Seller request sent. Awaiting supplier acceptance; delivery is not
        confirmed.
      </p>
    );
  if (material.status !== 'approved') return null;
  if (!available.length)
    return (
      <p className="pv2-hint">
        {state === 'rejected' && 'The previous supplier request was declined. '}
        No compatible published marketplace product in the same unit and
        quantity. Review suppliers or record an outside supplier through
        Procurement.
      </p>
    );
  return (
    <details className="pv2-marketplace-purchase">
      <summary>Find supplier in marketplace</summary>
      <form action={submit} className="pv2-form">
        {state === 'rejected' && (
          <p className="pv2-hint">
            The previous supplier request was declined. Choose another
            compatible listing or record an outside order.
          </p>
        )}
        <input type="hidden" name="materialId" value={material.id} />
        <p className="pv2-hint">
          Approved requirement: <strong>{material.item}</strong> ·{' '}
          {material.quantity} {material.unit}. Check brand, grade and
          specifications before choosing a supplier.
        </p>
        <label>
          Supplier product
          <select name="productId" required defaultValue="">
            <option value="" disabled>
              Choose matching listing
            </option>
            {available.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name} · {x.seller} · {x.currency} {x.price} / {x.unit}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="pv2-button pv2-primary"
          disabled={pending}
        >
          {pending ? 'Sending…' : 'Send order request to seller'}
        </button>
        {!!result.message && (
          <p
            role="status"
            className={'pv2-form-feedback ' + (result.saved ? 'good' : 'bad')}
          >
            {result.message}
          </p>
        )}
      </form>
    </details>
  );
}
