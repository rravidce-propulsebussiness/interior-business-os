export const sections = [
  'project_execution_members',
  'execution_plans',
  'work_packages',
  'project_milestones',
  'project_tasks',
  'inventory_locations',
  'material_issue_requests',
  'inventory_transactions',
  'vendor_execution_profiles',
  'subcontractor_work_orders',
  'work_measurements',
  'inspection_templates',
  'project_inspections',
  'project_snags',
  'handover_templates',
  'handover_records',
] as const;

export type Section = (typeof sections)[number];
