export const milestoneStatuses = [
  'not_started',
  'in_progress',
  'blocked',
  'completed',
  'cancelled',
] as const;

export type MilestoneStatus = (typeof milestoneStatuses)[number];

/** This grant belongs to one saved register action, independently of the
 * project directory and of quotation-derived construction stages. */
export type MilestoneCommandAccess = {
  schemaVersion: 1;
  action: 'milestone_progress';
  sourceEntity: 'project_milestones';
  sourceId: string;
  sourceVersion: number;
  sourceStatus: MilestoneStatus;
  organizationId: string;
  projectId: string;
  permissions: { view: boolean; submit: boolean };
};

export type MilestoneCommandInitial = {
  id: string;
  version: number;
  status: MilestoneStatus;
  completion_percentage: string;
  reason: string;
};

export type MilestoneCommandData = {
  access: MilestoneCommandAccess;
  initial: MilestoneCommandInitial;
  choices: Record<string, { id: string; label: string }[]>;
};
