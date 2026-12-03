export const SAVED_CUTLISTS_KEY = 'business-os-interior-cutlist-projects-v1';
export const RECYCLED_CUTLISTS_KEY =
  'business-os-interior-cutlist-recycle-bin-v1';

export type SavedCutlistRecord = {
  key: string;
  projectId: string;
  projectName: string;
  customerName: string;
  panelCount: number;
  updatedAt: string;
  deletedAt?: string;
};
