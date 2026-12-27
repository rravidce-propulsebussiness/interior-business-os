import type {
  ProjectMarketplaceRequestOffer,
  ProjectMarketplaceRequestTarget,
} from '../app/dashboard/projects/project-marketplace-request-types';

export const marketplaceOrg = '11111111-1111-4111-8111-111111111111';
export const marketplaceProject = '22222222-2222-4222-8222-222222222222';
export const marketplaceSubmission = '33333333-3333-4333-8333-333333333333';
export const marketplaceOther = '44444444-4444-4444-8444-444444444444';
export const marketplaceTarget: ProjectMarketplaceRequestTarget = {
  materialId: '55555555-5555-4555-8555-555555555555',
  item: 'Cement for foundation',
  quantity: '12.345',
  unit: 'bags',
  version: 3,
  context: '66666666-6666-4666-8666-666666666666:' + 'a'.repeat(32),
};
export const marketplaceOffer: ProjectMarketplaceRequestOffer = {
  productId: '77777777-7777-4777-8777-777777777777',
  name: 'Portland cement',
  sku: 'CEMENT-01',
  unit: ' Bag ',
  price: '299.95',
  minQuantity: '2.000',
  currency: 'INR',
  sellerId: '88888888-8888-4888-8888-888888888888',
  sellerOrganizationId: marketplaceOther,
  sellerName: 'Local supplier',
  version: 8,
  context: '99999999-9999-4999-8999-999999999999:' + 'b'.repeat(32),
};
export const marketplaceCommand = () => ({
  operation: 'marketplace_request' as const,
  projectId: marketplaceProject,
  target: { ...marketplaceTarget },
  values: { offer: { ...marketplaceOffer } },
});
export const marketplaceDatabaseReceipt = () => ({
  organization_id: marketplaceOrg,
  project_id: marketplaceProject,
  material_id: marketplaceTarget.materialId,
  order_id: marketplaceOther,
  submission_id: marketplaceSubmission,
  target: { ...marketplaceTarget },
  offer: { ...marketplaceOffer },
  total: '3702.88',
  status: 'requested',
});
