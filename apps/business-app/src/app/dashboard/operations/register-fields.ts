// These fields are specific to the authorized register. Never project cost
// columns into a general inventory or project response.
const extra: Record<string, string[]> = {
  inventory_lots: [
    'label',
    'received_quantity',
    'variant_id',
    'receipt_item_id',
  ],
  inventory_lot_costs: ['currency', 'total_cost', 'lot_id'],
  inventory_movements: ['transaction_id', 'lot_id', 'location_id'],
  inventory_counts: [
    'system_quantity',
    'physical_quantity',
    'location_id',
    'lot_id',
    'transaction_id',
  ],
  material_issue_request_items: [
    'approved_quantity',
    'request_id',
    'variant_id',
  ],
  task_dependencies: ['task_id', 'predecessor_id'],
  subcontractor_work_order_costs: [
    'currency',
    'agreed_amount',
    'unit_rate',
    'work_order_id',
  ],
  work_measurement_costs: ['currency', 'amount', 'unit_rate', 'measurement_id'],
  project_execution_events: [
    'entity',
    'action',
    'from_status',
    'to_status',
    'entity_id',
    'note',
  ],
  execution_plan_revisions: [
    'revision_number',
    'plan_id',
    'estimate_revision_id',
    'approved_at',
  ],
};

export function registerFields(entity: string): string[] {
  return Object.hasOwn(extra, entity) ? extra[entity]! : [];
}
