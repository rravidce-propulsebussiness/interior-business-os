import type { ScopedWorkspaceStore } from './workspace-types.ts';

export const paymentTemplateModule = 'quotation-settings';
export const paymentTemplateId = 'construction-payment-template';

type Access = Pick<ScopedWorkspaceStore, 'mode' | 'can'>;

export function canReadPaymentTemplate(store: Access | null | undefined) {
  return (
    store?.mode === 'fixture' &&
    store.can('draft:read', paymentTemplateModule, { id: paymentTemplateId })
  );
}
