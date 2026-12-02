import type { CutlistPanel, CutlistBuildOptions } from './interior-cutlist';

export type InteriorDraft = {
  projectName: string;
  selectedProjectId: string;
  customerName: string;
  leadName: string;
  projectCode: string;
  contactPhone: string;
  siteAddress: string;
  panels: CutlistPanel[];
  buildOptions: CutlistBuildOptions;
  boardKey: string;
  allowRotation: boolean;
};

export type InteriorSavedProject = {
  id: string;
  title: string;
  version: number;
  updated_at: string;
  document: InteriorDraft;
};
