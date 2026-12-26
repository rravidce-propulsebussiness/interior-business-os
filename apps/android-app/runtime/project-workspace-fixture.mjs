// Synthetic records for the packaged shared-view browser check. The bridge
// receives the same single-project row that ProjectWorkspaces.select returns.
export const projectId = '44444444-4444-4444-8444-444444444444';
export const privateProjectId = '55555555-5555-4555-8555-555555555555';
const stageId = '66666666-6666-4666-8666-666666666666';
const customerId = '77777777-7777-4777-8777-777777777777';
const engineerId = '88888888-8888-4888-8888-888888888888';
export const photoId = '99999999-9999-4999-8999-999999999999';
const contractId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const revisionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** @type {import('../../business-app/src/app/dashboard/projects/project-v2-data').WorkspaceData} */
const workspace = {
  project: {
    id: projectId,
    name: 'Courtyard house',
    code: 'PRJ-2026-042',
    status: 'active',
    projectType: 'Construction',
    address: 'Synthetic site, Chennai',
    createdAt: '2026-12-01T06:00:00Z',
    client: 'Fixture homeowner',
    industry: 'Construction',
    progress: 0,
    customerId,
  },
  org: 'fixture-organization',
  company: 'SG Homes',
  email: 'owner@example.test',
  permissions: {
    manage: true,
    finance: true,
    contractManage: true,
    payments: true,
    purchases: true,
    purchaseManage: true,
    team: true,
    quotation: true,
    linkQuotation: false,
  },
  marketplaceOffers: [],
  materialAccess: { canOrder: true, canApprove: true, grants: [] },
  site: {
    stage: 'execution',
    role: 'manager',
    canManage: true,
    reports: [
      {
        id: 'report-foundation',
        report_date: '2026-12-20',
        worker_count: 6,
        tomorrow_workers: 8,
        completed_work: 'Foundation trenches marked and checked',
      },
    ],
    materials: [
      {
        id: 'material-cement',
        item: 'PPC cement for foundation',
        quantity: 40,
        unit: 'bag',
        status: 'ordered',
        source: 'outside',
        order_amount: 16000,
        vendor_reference: 'Fixture supplier PO-042',
        expected_delivery_date: '2026-12-23',
        expected_delivery_window: 'morning',
      },
    ],
    checks: [],
    media: [
      {
        id: photoId,
        category: 'site',
        mime: 'image/png',
        filename: 'foundation-progress.png',
        caption: 'Foundation progress photo',
        created_at: '2026-12-20T09:00:00Z',
      },
      {
        id: 'agreement-file',
        category: 'agreement',
        mime: 'application/pdf',
        filename: 'signed-agreement.pdf',
        created_at: '2026-12-02T09:00:00Z',
      },
      {
        id: 'drawing-file',
        category: 'plan',
        mime: 'application/pdf',
        filename: 'approved-floor-plan.pdf',
        created_at: '2026-12-03T09:00:00Z',
      },
    ],
    designs: [
      {
        id: 'design-floor-plan',
        kind: 'architectural_plan',
        revision: 2,
        reference: 'PLAN-042-REV2',
        status: 'approved',
      },
    ],
    team: [
      {
        id: 'team-engineer',
        user_id: engineerId,
        role: 'site_engineer',
        active: true,
      },
    ],
    projectRoles: [],
    gate: [
      {
        id: 'gate-round',
        kind: 'security',
        description: 'Evening gate secured',
        created_at: '2026-12-20T12:30:00Z',
      },
    ],
    memberOptions: [{ id: engineerId, label: 'Fixture site engineer' }],
  },
  stages: [
    {
      id: stageId,
      sequence: 1,
      title: 'Foundation work',
      status: 'in_progress',
      phase: 'structure',
      floor_code: null,
      explanation: 'Excavation and foundation inspection',
      activities: ['Excavate foundation trenches'],
      task_count: 1,
      instance_code: 'FOUNDATION',
      template_code: 'FOUNDATION',
      dependencies: [],
      inspectionTopics: ['Verify founding depth'],
    },
  ],
  links: [
    { stage_id: stageId, kind: 'material', record_id: 'material-cement' },
  ],
  itemPlans: [],
  stageGuidance: [],
  stageExecution: [
    {
      stageId,
      status: 'in_progress',
      blockers: [],
      startedAt: '2026-12-20T08:00:00Z',
      fieldFinishedAt: null,
    },
  ],
  stageProgress: { work: [], checks: [], qualityStages: [] },
  stageQc: {
    canReview: false,
    isOwner: true,
    inspectorAssigned: false,
    records: [],
  },
  milestones: [
    {
      id: 'payment-foundation',
      label: 'Foundation certification',
      amount: '100000',
      currency: 'INR',
      contract_number: 'CONTRACT-042',
      contract_id: contractId,
    },
  ],
  quotations: [
    {
      id: 'quotation-042',
      number: 'QUOTE-042',
      status: 'accepted',
      revisionId,
      createdAt: '2026-12-01T07:00:00Z',
    },
  ],
  quotePaymentTriggers: [],
  linkableQuotations: [],
  transactions: [
    {
      id: 'receipt-042',
      number: 'RECEIPT-042',
      date: '2026-12-02',
      amount: 50000,
      status: 'recorded',
    },
  ],
  stageRequests: [],
  purchaseOrders: [
    {
      id: 'order-042',
      number: 'PO-042',
      status: 'accepted',
      date: '2026-12-20',
    },
  ],
  materialBudget: [
    { head: 'Cement', quantity: 50, unit: 'bag', amount: 20000 },
  ],
  tasks: [],
  contractValue: 500000,
  expenditure: 16000,
  requests: [],
  projectRaw: null,
  agreement: {
    contractId,
    contractNumber: 'CONTRACT-042',
    status: 'active',
    authorized: true,
    advanceRequired: false,
    advanceReceived: true,
    advanceWaived: false,
    canAuthorizeException: false,
    revisionId,
    clearanceType: 'signed_copy_recorded',
    version: 1,
  },
  preflight: null,
  advance: null,
  flow: {
    userId: engineerId,
    optional: [],
    events: [],
    curing: null,
    boq: [],
    design: null,
  },
};

export const projectDetail = {
  id: projectId,
  data: workspace,
  clientAccess: {
    customerId,
    customerEmail: 'homeowner@example.test',
    projects: [{ id: projectId, name: workspace.project.name }],
    existing: [],
    lockedProject: true,
  },
};

export const privateProjectDetail = structuredClone(projectDetail);
privateProjectDetail.id = privateProjectId;
privateProjectDetail.data.project.id = privateProjectId;
privateProjectDetail.data.project.name = 'Restricted payment project';
privateProjectDetail.data.project.customerId = null;
privateProjectDetail.clientAccess = null;
privateProjectDetail.data.permissions.payments = false;
privateProjectDetail.data.permissions.finance = false;
privateProjectDetail.data.site.media = [];
// Deliberately retain a receipt in this adversarial UI fixture. A native read
// must reject the route; the shared view must also refuse to render the receipt.
privateProjectDetail.data.transactions[0].number = 'MUST-NOT-DISPLAY-RECEIPT';

export const projectViews = [
  '',
  '/overview',
  '/milestones',
  '/timeline',
  '/procurement',
  '/designs',
  '/documents',
  '/payments',
  '/labour',
  '/team',
];
