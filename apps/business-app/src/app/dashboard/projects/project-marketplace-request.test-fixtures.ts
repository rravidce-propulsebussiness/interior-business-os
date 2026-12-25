import {
  marketplaceOffer,
  marketplaceOrg,
  marketplaceOther,
  marketplaceProject,
  marketplaceSubmission,
  marketplaceTarget,
} from '../../../lib/mobile-project-marketplace-fixtures';
import type { ProjectMarketplaceRequestView } from './project-marketplace-request-model';
import type { ProjectMarketplaceRequestReceipt } from './project-marketplace-request-types';

export {
  marketplaceOffer as offer,
  marketplaceOrg as organizationId,
  marketplaceOther as other,
  marketplaceProject as projectId,
  marketplaceSubmission as submissionId,
  marketplaceTarget as target,
};
export const offerB = {
  ...marketplaceOffer,
  productId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'Second cement listing',
  price: '310.15',
  sku: 'CEMENT-02',
};
export const provider = () => ({
  projectId: marketplaceProject,
  organizationId: marketplaceOrg,
  access: { schemaVersion: 1 as const, complete: true, submit: true },
  sources: [structuredClone(marketplaceTarget)],
  offers: [structuredClone(marketplaceOffer), structuredClone(offerB)],
  reason: null,
});
export const nativeView = (): ProjectMarketplaceRequestView => ({
  supported: true,
  projectId: marketplaceProject,
  materialId: marketplaceTarget.materialId,
  target: structuredClone(marketplaceTarget),
  currentTarget: structuredClone(marketplaceTarget),
  token: 'a'.repeat(64),
  values: { offer: structuredClone(marketplaceOffer) },
  currentValues: { offer: null },
  offers: [structuredClone(marketplaceOffer), structuredClone(offerB)],
  status: 'draft',
  conflict: false,
  message: '',
  canSave: true,
  canSubmit: true,
  canStartCurrent: false,
  canStartFresh: false,
  submissionId: null,
  receipt: null,
});
export const receipt = (): ProjectMarketplaceRequestReceipt => ({
  ok: true,
  operation: 'marketplace_request',
  projectId: marketplaceProject,
  materialId: marketplaceTarget.materialId,
  orderId: marketplaceOther,
  submissionId: marketplaceSubmission,
  target: structuredClone(marketplaceTarget),
  offer: structuredClone(marketplaceOffer),
  total: '3702.88',
  status: 'requested',
});
export const doneView = (): ProjectMarketplaceRequestView => ({
  ...nativeView(),
  status: 'done',
  currentTarget: null,
  offers: [],
  canSave: false,
  canSubmit: false,
  conflict: true,
  submissionId: marketplaceSubmission,
  receipt: receipt(),
});
