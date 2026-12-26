import type { ScopedWorkspaceStore, WorkspaceChange } from './workspace-types';

export const demoScopes = [
  {
    userId: '00000000-0000-0000-0000-000000000001',
    organizationId: '00000000-0000-0000-0000-000000000002',
  },
  {
    userId: '00000000-0000-0000-0000-000000000004',
    organizationId: '00000000-0000-0000-0000-000000000005',
  },
] as const;

// Explicit synthetic fixture only. There is no production API or tenant import in this module.
export async function seedDemoWorkspace(store: ScopedWorkspaceStore) {
  if (store.mode !== 'fixture')
    throw new Error('Sample records cannot enter an authenticated workspace');
  if (await store.getCursor()) return;
  const second = store.scope.organizationId === demoScopes[1].organizationId;
  const changes: WorkspaceChange[] = [
    {
      kind: 'upsert',
      module: 'leads',
      id: '00000000-0000-0000-0000-000000000101',
      revision: 1,
      status: 'new',
      data: {
        name: second ? 'Sample office enquiry' : 'Sample villa enquiry',
        phone: '',
        location: second ? 'Test location B' : 'Test location A',
        notes: 'Synthetic lead for offline workflow verification.',
        status: 'new',
      },
    },
    {
      kind: 'upsert',
      module: 'customers',
      id: '00000000-0000-0000-0000-000000000102',
      revision: 1,
      data: {
        display_name: second ? 'Sample customer B' : 'Sample customer A',
        legal_name: '',
        phone: '',
        email: '',
        notes: 'Synthetic customer. No personal information.',
      },
    },
    {
      kind: 'upsert',
      module: 'projects',
      id: '00000000-0000-4000-8000-000000000103',
      revision: 1,
      status: 'planning',
      data: {
        name: second ? 'Office fit-out test' : 'Villa interior test',
        site_address: 'Synthetic site',
        city: '',
        region: '',
        notes: 'Test project for local forms and calculations.',
        progress: 35,
      },
    },
    {
      kind: 'upsert',
      module: 'project_tasks',
      id: '00000000-0000-4000-8000-000000000104',
      revision: 1,
      status: 'todo',
      data: {
        name: second ? 'Sample office inspection' : 'Sample villa inspection',
        project_id: '00000000-0000-4000-8000-000000000103',
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'project_tasks',
      id: '00000000-0000-4000-8000-000000000125',
      revision: 1,
      status: 'todo',
      data: {
        name: second ? 'Office wiring task' : 'Villa wiring task',
        project_id: '00000000-0000-4000-8000-000000000103',
        version: 2,
      },
    },
    {
      kind: 'upsert',
      module: 'project_milestones',
      id: '00000000-0000-4000-8000-000000000126',
      revision: 1,
      status: 'not_started',
      data: {
        name: second ? 'Office structure' : 'Villa structure',
        project_id: '00000000-0000-4000-8000-000000000103',
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'project_milestones',
      id: '00000000-0000-4000-8000-000000000127',
      revision: 1,
      status: 'not_started',
      data: {
        name: second ? 'Office finishes' : 'Villa finishes',
        project_id: '00000000-0000-4000-8000-000000000103',
        version: 2,
      },
    },
    {
      kind: 'upsert',
      module: 'inventory_locations',
      id: '00000000-0000-4000-8000-000000000105',
      revision: 1,
      status: 'active',
      data: { name: second ? 'Office store' : 'Villa store' },
    },
    {
      kind: 'upsert',
      module: 'inventory_locations',
      id: '00000000-0000-4000-8000-000000000106',
      revision: 1,
      status: 'active',
      data: { name: second ? 'Office annex' : 'Villa annex' },
    },
    {
      kind: 'upsert',
      module: 'inventory_lots',
      id: '00000000-0000-4000-8000-000000000107',
      revision: 1,
      status: 'active',
      data: { lot_number: second ? 'OFFICE-LOT-01' : 'VILLA-LOT-01' },
    },
    {
      kind: 'upsert',
      module: 'material_variants',
      id: '00000000-0000-4000-8000-000000000108',
      revision: 1,
      status: 'active',
      data: {
        name: second ? 'Sample plaster' : 'Sample cement',
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'subcontractor_work_orders',
      id: '00000000-0000-4000-8000-000000000109',
      revision: 1,
      status: 'active',
      data: {
        name: second ? 'Office flooring' : 'Villa flooring',
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'project_inspections',
      id: '00000000-0000-4000-8000-000000000110',
      revision: 1,
      status: 'draft',
      data: {
        name: second ? 'Office QC review' : 'Villa QC review',
        version: 1,
        checklist: [{ key: 'entry_door', required: true }],
      },
    },
    {
      kind: 'upsert',
      module: 'handover_records',
      id: '00000000-0000-4000-8000-000000000111',
      revision: 1,
      status: 'draft',
      data: {
        name: second ? 'Office handover checklist' : 'Villa handover checklist',
        values: { warranty_start: '2028-02-29', warranty_end: '2029-02-28' },
        version: 1,
        checklist: [{ key: 'entry_door', required: true }],
      },
    },
    {
      kind: 'upsert',
      module: 'employees',
      id: '00000000-0000-4000-8000-000000000112',
      revision: 1,
      status: 'active',
      data: {
        name: second ? 'Office supervisor' : 'Villa supervisor',
        employee_code: second ? 'TEST-B' : 'TEST-A',
        designation: 'Supervisor',
      },
    },
    {
      kind: 'upsert',
      module: 'vendors',
      id: '00000000-0000-4000-8000-000000000116',
      revision: 1,
      status: 'active',
      data: {
        name: second ? 'Office joinery' : 'Villa joinery',
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'members',
      id: '00000000-0000-4000-8000-000000000115',
      revision: 1,
      status: 'active',
      data: {
        name: second ? 'Office inspector' : 'Villa inspector',
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'project_snags',
      id: '00000000-0000-4000-8000-000000000114',
      revision: 1,
      status: 'open',
      data: {
        title: second ? 'Office window gap' : 'Villa window gap',
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'project_snags',
      id: '00000000-0000-4000-8000-000000000113',
      revision: 1,
      status: 'open',
      data: {
        title: second ? 'Office door gap' : 'Villa door gap',
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'work_measurements',
      id: '00000000-0000-4000-8000-000000000120',
      revision: 1,
      status: 'submitted',
      data: {
        name: second ? 'Office floor measurement' : 'Villa floor measurement',
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'subcontractor_work_orders',
      id: '00000000-0000-4000-8000-000000000119',
      revision: 1,
      status: 'active',
      data: {
        name: second ? 'Office painting' : 'Villa painting',
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'project_areas',
      id: '00000000-0000-4000-8000-000000000118',
      revision: 1,
      status: 'active',
      data: {
        name: second ? 'Office entrance' : 'Villa entrance',
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'execution_plans',
      id: '00000000-0000-4000-8000-000000000117',
      revision: 1,
      status: 'active',
      data: {
        name: second ? 'Office execution plan' : 'Villa execution plan',
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'material_issue_requests',
      id: '00000000-0000-4000-8000-000000000121',
      revision: 1,
      status: 'submitted',
      data: {
        name: second ? 'Office timber request' : 'Villa timber request',
        project_id: '00000000-0000-4000-8000-000000000103',
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'material_issue_requests',
      id: '00000000-0000-4000-8000-000000000122',
      revision: 1,
      status: 'submitted',
      data: {
        name: second ? 'Office paint request' : 'Villa paint request',
        project_id: '00000000-0000-4000-8000-000000000103',
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'material_issue_request_items',
      id: '00000000-0000-4000-8000-000000000123',
      revision: 1,
      status: 'submitted',
      data: {
        name: second ? 'Office timber line' : 'Villa timber line',
        request_id: '00000000-0000-4000-8000-000000000121',
        project_id: '00000000-0000-4000-8000-000000000103',
        quantity: '12.000001',
        approved_quantity: null,
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'material_issue_request_items',
      id: '00000000-0000-4000-8000-000000000124',
      revision: 1,
      status: 'submitted',
      data: {
        name: second ? 'Office paint line' : 'Villa paint line',
        request_id: '00000000-0000-4000-8000-000000000122',
        project_id: '00000000-0000-4000-8000-000000000103',
        quantity: '3',
        approved_quantity: null,
        version: 1,
      },
    },
    {
      kind: 'upsert',
      module: 'project_tasks',
      id: '00000000-0000-4000-8000-000000000126',
      revision: 1,
      status: 'todo',
      data: {
        name: 'Task from separate project',
        project_id: '00000000-0000-4000-8000-000000000127',
        version: 1,
      },
    },
  ];
  await store.applyChangeBatch({
    scope: store.scope,
    expectedCursor: null,
    nextCursor: 'synthetic-fixture-v1',
    changes,
  });
}
