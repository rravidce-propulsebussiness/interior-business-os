import type { WorkspaceData } from './project-v2-data';
import { MaterialMarketplaceOrder } from './project-material-marketplace-order';
import { projectMaterialMarketplaceContext } from './project-material-marketplace-policy';

export function ProjectMaterialMarketplaceEntry({
  data,
  materialId,
}: {
  data: WorkspaceData;
  materialId: string;
}) {
  const context = projectMaterialMarketplaceContext(data, materialId);
  return context ? <MaterialMarketplaceOrder {...context} /> : null;
}
