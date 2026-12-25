import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { checkProjectWorkspace } from './check-project-workspace.mjs';
import { checkProjectScheduleWorkspace } from './check-project-schedule-workspace.mjs';
import { checkProjectScheduleReceipts } from './check-project-schedule-receipts.mjs';
import { checkProjectGateWorkspace } from './check-project-gate-workspace.mjs';
import { checkLeadWorkspace } from './check-lead-workspace.mjs';
import { checkPhoneRecovery } from './check-phone-recovery.mjs';
import { checkStageCancellation } from './check-stage-cancellation.mjs';
import { checkQuotationDirectory } from './check-quotation-directory.mjs';
import { checkQuotationStudio } from './check-quotation-studio.mjs';
import { checkMilestoneWorkspace } from './check-milestone-workspace.mjs';
import { checkSiteNoteWorkspace } from './check-site-note-workspace.mjs';
import { checkTaskProgressWorkspace } from './check-task-progress-workspace.mjs';
import { checkCutlistSettings } from './check-cutlist-settings.mjs';
import { checkCutlistLocal } from './check-cutlist-local.mjs';
import { checkStageLifecycle } from './check-stage-lifecycle.mjs';
import { checkProjectMarketplace } from './check-project-marketplace.mjs';
import { checkProjectMaterial } from './check-project-material.mjs';
import { checkNotificationPreferences } from './check-notification-preferences.mjs';
import { checkCompanySettings } from './check-company-settings.mjs';
import { checkProjectProcurement } from './check-project-procurement.mjs';
import { checkProtectedOriginals } from './check-protected-originals.mjs';
import { checkOperationRequest } from './check-operation-request.mjs';
import { checkOperationHandover } from './check-operation-handover.mjs';
import { checkOperationPlan } from './check-operation-plan.mjs';
import { checkOperationStructure } from './check-operation-structure.mjs';
import { checkOperationInspection } from './check-operation-inspection.mjs';
import { checkOperationStock } from './check-operation-stock.mjs';
import { checkOperationSnag } from './check-operation-snag.mjs';
import { checkOperationAdmin } from './check-operation-admin.mjs';
import { checkOperationWorkOrder } from './check-operation-work-order.mjs';
import { checkProjectStageQc } from './check-project-stage-qc.mjs';
import { checkProjectDailyReport } from './check-project-daily-report.mjs';
import { checkProjectStageField } from './check-project-stage-field.mjs';
const dir = new URL(
  '../hybrid/build/generated/runtime/studio/',
  import.meta.url,
);
const cutlistModule = await build({
  entryPoints: [
    fileURLToPath(
      new URL(
        '../../business-app/src/app/dashboard/execution/interior-cutlist.ts',
        import.meta.url,
      ),
    ),
  ],
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
});
const { DEFAULT_CUTLIST_OPTIONS, CUTLIST_ITEMS, createCutlistPanel } =
  await import(
    'data:text/javascript;base64,' +
      Buffer.from(cutlistModule.outputFiles[0].contents).toString('base64')
  );
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
});
const extendedRegisters = [
  'inventory_lots',
  'inventory_lot_costs',
  'inventory_movements',
  'inventory_counts',
  'material_issue_request_items',
  'task_dependencies',
  'subcontractor_work_order_costs',
  'work_measurement_costs',
  'project_execution_events',
  'execution_plan_revisions',
];
const recordId = '11111111-1111-4111-8111-111111111119';
const registerFixtures = {};
for (const entity of extendedRegisters) {
  const row = {
    id: recordId,
    title: 'Saved ' + entity,
    created_at: 'Today',
    ...(entity === 'inventory_movements' ? { lot_id: recordId } : {}),
  };
  registerFixtures[entity] = [
    '/operations/' + entity,
    { entity, result: { rows: [row], total: 1, page: 1 } },
  ];
}
const fixtures = {
  dashboard: [
    '',
    {
      accountLabel: 'Ravi',
      dateLabel: 'Monday',
      metrics: [],
      actions: [],
      attention: [],
      projects: [],
      finance: null,
      team: null,
      invoices: [],
      expenses: [],
      navigation: [],
    },
  ],
  packages: [
    '/quotations/packages',
    {
      construction: [],
      rates: [],
      other: [],
      industries: [],
      currency: 'INR',
      canManage: false,
    },
  ],
  marketplace: [
    '/marketplace',
    {
      industries: [{ id: 'sheet', name: 'Boards' }],
      products: ['Birch', 'Oak'].map((name) => ({
        id: name,
        name,
        industryId: 'sheet',
        industry: 'Boards',
        category: 'Wood',
        price: 10,
        unit: 'sheet',
        minQuantity: 1,
        currency: 'INR',
        seller: 'Test',
        sku: name,
      })),
      currency: 'INR',
      canOrder: false,
      query: '',
    },
  ],
  operations: [
    '/operations?project=11111111-1111-4111-8111-111111111111',
    {
      projects: {
        rows: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            label: 'Example build',
          },
        ],
        has_more: false,
      },
      page: 1,
      query: '',
      requestedId: '11111111-1111-4111-8111-111111111111',
      detail: {
        selected: {
          id: '11111111-1111-4111-8111-111111111111',
          name: 'Example build',
          status: 'active',
        },
        permitted: { tasks: true, materials: true },
        permissions: [],
        allSections: ['project_tasks'],
        tasks: {
          rows: [
            {
              id: 't',
              title: 'Roof waterproofing',
              priority: 'high',
              status: 'planned',
            },
          ],
        },
        materials: { rows: [{ material: 'Cement', unit: 'bag', issued: 16 }] },
        timeline: { rows: [{ action: 'started', note: 'Curing has started' }] },
        summary: { progress: 47, readiness: { ready: false } },
      },
    },
  ],
  ...registerFixtures,
  project_snags: [
    '/operations/project_snags',
    {
      entity: 'project_snags',
      result: {
        page: 1,
        total: 1,
        rows: [{ id: 's', title: 'Tile alignment', status: 'open' }],
      },
    },
  ],
  project_inspections: [
    '/operations/project_inspections',
    {
      entity: 'project_inspections',
      result: {
        page: 1,
        total: 1,
        rows: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            title: 'Slab check',
            status: 'approved',
          },
        ],
      },
    },
  ],
  sites: [
    '/projects/11111111-1111-4111-8111-111111111111/execution',
    {
      project: {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Synthetic project',
      },
      site: {
        role: 'site_engineer',
        stage: 'execution',
        reports: [
          { id: 'report', completed_work: 'Synthetic work', worker_count: 5 },
        ],
        checks: [],
      },
    },
  ],
  employees: [
    '/employees',
    {
      employees: [
        {
          id: 'staff',
          code: 'E001',
          name: 'Example Supervisor',
          department: 'Site Team',
          role: 'Supervisor',
          phone: '',
          email: '',
          address: '',
          city: 'Hyderabad',
          workLocation: 'Site',
          dateOfBirth: null,
          joiningDate: null,
          emergencyName: '',
          emergencyPhone: '',
          salaryType: 'monthly',
          salary: null,
          status: 'active',
          documents: [],
        },
      ],
      attendance: [],
      payrollMonth: '2026-12',
      canViewSalary: false,
    },
  ],
  orders: [
    '/marketplace/orders',
    {
      orders: Array.from({ length: 27 }, (_, i) => ({
        id: '11111111-1111-4111-8111-' + String(i + 1).padStart(12, '0'),
        productName: 'Tile ' + i,
        sellerName: 'Stone Supply',
        currency: 'INR',
        quantity: 2,
        unitPrice: 55,
        total: 110,
        createdAt: '2026-12-10T12:00:00Z',
        status: i === 26 ? 'requested' : 'accepted',
      })),
    },
  ],
  rates: ['/pricing/construction', { rates: [] }],
  ratecard: [
    '/execution/boq/pricing',
    { saved: [], savedStructural: null, savedLengthUnit: 'ft' },
  ],
  quotations: [
    '/quotations',
    {
      organizationId: '10000000-0000-4000-8000-000000000001',
      organization: { name: 'SG Homes', default_currency: 'INR' },
      directoryComplete: true,
      records: [],
      companyQuotationCount: 0,
      canCreate: false,
      canEdit: false,
      canRemove: false,
      sharingAvailable: true,
      finalStatusAvailable: true,
      finalEntries: [],
      finalEligibility: {},
      manualByCustomer: {},
      selection: { query: '', page: 1, viewStatus: '', total: 0 },
    },
  ],
  projects: [
    '/projects',
    { projects: [], customers: [], quotesByCustomer: {} },
  ],
  settings: [
    '/settings',
    {
      workflowSettings: {
        canEdit: false,
        initial: {},
        industries: [
          { key: 'construction', name: 'Construction' },
          { key: 'interior', name: 'Interior' },
        ],
      },
      preferences: {
        currency: 'INR',
        timeZone: 'Asia/Kolkata',
        status: 'active',
        connected: true,
      },
      sections: [
        {
          id: 'business',
          title: 'Business & Company',
          description: 'Company',
          cards: ['documents', 'team', 'preferences', 'payments'].map((id) => ({
            id,
            title: id,
            icon: 'company',
            tone: 'orange',
            description: 'Company',
            href:
              '/dashboard/settings?tab=' +
              id +
              (id === 'payments' ? '#company-payment-stages' : ''),
          })),
        },
      ],
    },
  ],
  leads: [
    '/crm/leads',
    {
      rows: [],
      stats: [],
      tabs: [],
      stages: [],
      sources: [],
      services: [],
      requirementFields: [],
      assignees: [],
      branches: [],
      lostReasons: [],
      params: {},
      page: 1,
      count: 0,
      timeZone: 'Asia/Kolkata',
      propulseConnection: {},
      initialTool: 'none',
    },
  ],
  cutlist: [
    '/execution/interior',
    {
      projects: [],
      choices: [],
      defaults: DEFAULT_CUTLIST_OPTIONS,
      canCreate: true,
    },
  ],
  finance: [
    '/finance',
    {
      tab: 'invoices',
      period: 'all',
      invoiceRows: [],
      expenseRows: [],
      bottomNav: [],
      issuedTotal: 0,
      recordedTotal: 0,
      billCount: 0,
      paidTotal: 0,
    },
  ],
  salaries: [
    '/finance?tab=salaries',
    {
      tab: 'salaries',
      period: 'all',
      bottomNav: [],
      canPayments: true,
      ledger: {
        selected: '2026-12',
        rows: [
          {
            id: 'one',
            employeeName: 'Test payroll A',
            gross: 1200,
            deductions: 100,
            net: 1100,
            status: 'paid',
            paymentMethod: 'bank_transfer',
          },
          {
            id: 'two',
            employeeName: 'Test payroll B',
            gross: 800,
            deductions: 50,
            net: 750,
            status: 'pending',
            paymentMethod: null,
          },
        ],
      },
    },
  ],
  payments: [
    '/finance?tab=payments',
    {
      tab: 'payments',
      period: 'all',
      bottomNav: [],
      canPayments: true,
      ledger: {
        contracts: [],
        payments: [
          {
            id: 'one',
            status: 'recorded',
            amount: 250,
            payment_number: 'Test receipt',
          },
        ],
        safePage: 1,
        total: 1,
        selected: '',
      },
    },
  ],
  gst: [
    '/finance?tab=gst',
    {
      tab: 'gst',
      period: 'all',
      bottomNav: [],
      gstFrom: '2026-12-01',
      gstTo: '2026-12-22',
      gstInvalid: false,
      gstReports: {
        sales: [
          { date: '2026-12-03', number: 'Excluded', lines: [] },
          { date: '2026-12-10', number: 'Included', lines: [] },
        ],
        purchases: [],
      },
    },
  ],
  expenses: [
    '/finance?tab=expenses',
    {
      tab: 'expenses',
      period: 'all',
      invoiceRows: [],
      expenseRows: [],
      bottomNav: [],
      issuedTotal: 0,
      recordedTotal: 0,
      billCount: 0,
      paidTotal: 0,
      acceptedOrders: [],
    },
  ],
  reports: [
    '/reports',
    {
      allowedKinds: [],
      visibleFamilies: [],
      projects: [],
      saved: [],
      filters: {},
      insights: [],
      period: 'month',
      ring: [],
      documents: [],
      totalProjects: 0,
      invoiceTotal: 0,
      expenseTotal: 0,
      zone: 'Asia/Kolkata',
    },
  ],
  boq: [
    '/execution/boq',
    {
      documents: [],
      projects: [],
      quotes: [],
      newProjects: [],
      initialMode: 'view',
      rates: [],
      structural: null,
      defaultUnit: 'ft',
      showConstruction: true,
    },
  ],
};
const financeRows = ['Oak', 'Cedar'].map((partyName, index) => ({
  id: '10000000-0000-4000-8000-00000000003' + index,
  partyName,
  number: 'REF-' + index,
  date: '2024-01-01',
  total: 150,
  status: 'issued',
  detail: 'Issued',
  href: '/dashboard/billing/10000000-0000-4000-8000-00000000003' + index,
}));
fixtures.finance[1].invoiceRows = financeRows;
fixtures.expenses[1].expenseRows = financeRows.map((row) => ({
  ...row,
  id: row.id.replace('003', '004'),
  status: 'recorded',
}));
const base = 'https://local.test/dashboard';
const navigation = Object.entries(fixtures).map(([label, [path]]) => ({
  label,
  href: '/dashboard' + path,
  icon: 'dashboard',
}));
const data = Object.fromEntries(
  Object.entries(fixtures).map(([module, [path, props]]) => [
    base + path,
    {
      module,
      props,
      verified: Date.now(),
      version: 'f'.repeat(64),
      persistViews: true,
      shell: {
        companyName: 'SG Homes',
        accountLabel: 'Ravi',
        accountEmail: '',
        planLabel: 'Workspace',
        navigation,
        search: '',
        currentHref: '/dashboard' + path,
      },
    },
  ]),
);
for (const sale of [true, false]) {
  const row = (
    sale ? fixtures.finance[1].invoiceRows : fixtures.expenses[1].expenseRows
  )[0];
  const doc = {
    ...row,
    kind: sale ? 'sales_invoice' : 'purchase_bill',
    documentType: 'tax_invoice',
    version: 1,
    lines: [
      {
        description: 'Oak cupboards',
        hsnSac: '9403',
        quantity: 1,
        unitPrice: 150,
        unit: 'unit',
        gstRate: 0,
        total: 150,
        taxable: 150,
      },
    ],
    subtotal: 150,
    taxable: 150,
    discount: 0,
    cgst: 0,
    sgst: 0,
    igst: 0,
  };
  data[base + '/billing/' + row.id] = {
    ...data[base + '/finance'],
    module: 'billing-workspaces:' + row.id,
    props: { doc, profile: { legalName: 'Test Co' } },
  };
}
for (const [activity, queue] of [
  ['followups', 'today'],
  ['followups', 'overdue'],
  ['visits', 'upcoming'],
]) {
  const leads = data[base + '/crm/leads'];
  data[
    base +
      '/crm/leads?activity=' +
      activity +
      '&queue=' +
      queue +
      '#lead-activities'
  ] = {
    ...leads,
    props: {
      ...leads.props,
      params: { activity, queue },
      canFollowUp: queue === 'overdue',
      activityTotal: 1,
      activityNext: null,
      scheduled: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          leadId: 'saved',
          leadNumber: 'L1',
          name: 'Saved Lead',
          phone: '',
          kind: activity === 'visits' ? 'visit' : 'followup',
          date: '2026-12-23T05:00:00Z',
          label: 'Appointment',
          status: 'pending',
          notes: 'Saved ' + activity,
          version: 1,
        },
      ],
    },
  };
}
for (const tab of ['documents', 'team', 'preferences'])
  data[base + '/settings?tab=' + tab] = data[base + '/settings'];
data[base + '/settings?tab=payments#company-payment-stages'] =
  data[base + '/settings'];
data[base + '/settings?tab=payments'] = data[base + '/settings'];
const requestFilter = '/marketplace/orders?q=Stone&status=accepted';
const secondPage = requestFilter + '&page=2';
const requestDetail =
  secondPage + '&order=11111111-1111-4111-8111-000000000026';
for (const path of [requestFilter, secondPage, requestDetail])
  data[base + path] = data[base + '/marketplace/orders'];
const customerId = '10000000-0000-4000-8000-000000000009';
const filteredProjects = {
  ...data[base + '/projects'],
  props: {
    projects: [
      {
        id: '10000000-0000-4000-8000-000000000010',
        name: 'Fixture customer project',
        code: 'FIXTURE-DELIVERY',
        status: 'active',
        projectType: 'Villa',
        address: 'Synthetic site',
        createdAt: '2026-12-01T00:00:00Z',
        client: 'Fixture customer account',
        industry: 'Construction',
        progress: 20,
        customerId,
      },
    ],
    customers: [],
    quotesByCustomer: {},
    clientId: customerId,
    clientName: 'Fixture customer account',
  },
};
for (const path of [
  '/projects?customer=' + customerId,
  '/customers/' + customerId + '/activity',
])
  data[base + path] = filteredProjects;
for (const [path, tab] of [
  ['/finance', 'invoices'],
  ['/finance?tab=expenses', 'expenses'],
]) {
  for (const period of ['all', 'month']) {
    data[base + '/finance?tab=' + tab + '&period=' + period + '&q=oak'] =
      data[base + path];
  }
}
for (const suffix of [
  '?period=custom',
  '?period=custom&from=2026-01-01&to=2026-01-31',
]) {
  data[base + '/reports' + suffix] = data[base + '/reports'];
}
for (const from of ['2026-12-10', '2026-11-01']) {
  data[base + '/finance?tab=gst&from=' + from + '&to=2026-12-22'] =
    data[base + '/finance?tab=gst'];
}
for (const entity of extendedRegisters) {
  const url = base + '/operations/' + entity;
  data[url + '/' + recordId] = {
    ...data[url],
    props: { entity, row: data[url].props.result.rows[0] },
  };
}
const receiptUrl = base + '/finance?tab=payments&contract_id=' + customerId;
const receipts = data[base + '/finance?tab=payments'];
data[receiptUrl] = {
  ...receipts,
  props: {
    ...receipts.props,
    ledger: {
      ...receipts.props.ledger,
      contracts: [{ id: customerId, contract_number: 'C1' }],
      selected: customerId,
      methods: [{ id: 'cash', name: 'Cash' }],
      draftContractIds: [customerId],
      payments: [],
      total: 0,
    },
  },
};
data[base + '/marketplace?q=birch'] = { ...data[base + '/marketplace'] };
data[base + '/marketplace'].viewState = {
  directory: { query: 'Oak', choice: '' },
};
for (const [path, kind] of [
  ['/finance', 'sales_invoice'],
  ['/finance?tab=expenses', 'purchase_bill'],
]) {
  const entry = data[base + path];
  Object.assign(entry.props, {
    canCreate: true,
    billEditor: {
      profile: {
        legalName: 'Synthetic Co',
        address: 'Test Road',
        stateCode: '36',
        gstin: '',
      },
      standard: {
        name: 'Standard',
        config: { layout: 'Classic', blankRows: 1 },
      },
      choices: [],
      customers: [],
    },
  });
  data[base + '/billing/new?kind=' + kind] = entry;
}
const reportTime = '2026-12-22T00:00:00Z';
const reportId = '10000000-0000-4000-8000-000000000021';
const missingId = '10000000-0000-4000-8000-000000000022';
const reportData = data[base + '/reports'];
Object.assign(reportData.props, {
  canExport: true,
  allowedKinds: ['crm'],
  saved: [
    {
      id: reportId,
      kind: 'crm',
      createdAt: reportTime,
      snapshot: {
        id: reportId,
        kind: 'crm',
        created_at: reportTime,
        data: {
          basis: 'Saved synthetic leads',
          rows: [{ name: 'Test client', status: 'open' }],
        },
      },
    },
    { id: missingId, kind: 'crm', createdAt: reportTime },
  ],
});
for (const id of [reportId, missingId])
  data[base + '/reports/snapshots/' + id] = reportData;
const boq = data[base + '/execution/boq'];
const projectId = '10000000-0000-4000-8000-000000000011';
const otherProject = '10000000-0000-4000-8000-000000000012';
const revision = '10000000-0000-4000-8000-000000000013';
const draftKey = '10000000-0000-4000-8000-000000000014';
const eligible = [projectId, otherProject].map((id, i) => ({
  id,
  name: 'Villa ' + i,
  code: 'V' + i,
}));
Object.assign(boq.props, {
  canCreate: true,
  canEdit: true,
  projects: eligible,
  newProjects: eligible,
  quotes: [
    {
      id: revision,
      projectId,
      label: 'Final villa',
      isFinal: true,
      lines: [],
      schedule: null,
    },
  ],
});
const savedBoqUrl = base + '/execution/boq?open=' + draftKey;
const duplicateUrl = base + '/execution/boq/new?project=' + projectId;
data[savedBoqUrl] = boq;
data[duplicateUrl] = boq;
const interior = data[base + '/execution/interior'];
const boardsUrl = base + '/execution/cutlist/' + projectId + '/boards';
const workshop = { ...DEFAULT_CUTLIST_OPTIONS, trimAllowance: 12, sawKerf: 4 };
data[boardsUrl] = {
  ...interior,
  props: {
    ...interior.props,
    org: 'sample',
    defaults: workshop,
    canEdit: true,
    projects: [
      {
        id: projectId,
        version: 1,
        title: 'Factory sample',
        updated_at: '2026-12-20T00:00:00Z',
        document: {
          projectName: 'Factory sample',
          selectedProjectId: '',
          customerName: '',
          leadName: '',
          projectCode: '',
          contactPhone: '',
          siteAddress: '',
          buildOptions: workshop,
          boardKey: '2440x1220',
          allowRotation: true,
          panels: [
            createCutlistPanel(CUTLIST_ITEMS[0], 'Shelf', 'S1', 600, 320, 2, 1),
          ],
        },
      },
    ],
  },
};
const pickers = {
  cutlist: 'Cutlist',
  hardware: 'Hardware',
  labels: 'Labels',
  boards: 'Board Layout',
};
for (const key of Object.keys(pickers))
  data[base + '/execution/cutlist/' + key] = {
    ...data[boardsUrl],
    props: { ...data[boardsUrl].props, canCreate: false },
  };
const handoffs = [
  ['/execution/cutlist?project=', customerId, 'Kitchen'],
  ['/execution/cutlist/new?source=', 'lead:' + customerId, 'Wardrobe'],
];
for (const [prefix, id, projectName] of handoffs) {
  interior.props.choices.push({ id, projectName, label: projectName });
  data[base + prefix + encodeURIComponent(id)] = interior;
}
try {
  for (const offline of [false, true]) {
    const context = await browser.newContext({
      offline,
      viewport: { width: 390, height: 840 },
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.stack?.slice(0, 380));
    });
    let documents = 0;
    await page.route('**/*', async (r) => {
      const url = r.request().url();
      if (url === base) {
        documents++;
        return r.fulfill({
          contentType: 'text/html',
          body: `<div id="workspace" data-editor-owner="fixture"></div><script id="options" type="application/json">${JSON.stringify({ ...data[base], navigationProtocol: 1 })}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
        });
      }
      if (/^https:\/\/local\.test\/workspace\.(js|css)$/.test(url))
        return r.fulfill({
          body: await readFile(new URL(url.split('/').pop(), dir)),
          contentType: url.endsWith('js')
            ? 'application/javascript'
            : 'text/css',
        });
      errors.push(url);
      return r.abort();
    });
    await page.addInitScript(
      (values) => {
        window.moduleReadCount = 0;
        window.BusinessModules = {
          postMessage(raw) {
            const request = raw.startsWith('{')
              ? JSON.parse(raw)
              : { url: raw };
            const { url, version, requestId } = request;
            const entry =
              values[url] ??
              (/^#bill-[a-f0-9-]{36}$/.test(new URL(url).hash)
                ? values[url.split('#')[0]]
                : undefined) ??
              (/^#local-[a-f0-9-]{36}$/.test(new URL(url).hash) &&
              new URL(url).pathname === '/dashboard/execution/cutlist/new'
                ? values[new URL(url).origin + '/dashboard/execution/interior']
                : undefined);
            if (request.remember) {
              if (entry && entry.version === version)
                entry.viewState = {
                  directory: request.directory,
                  packages: request.packages,
                  search: request.search,
                  filter: request.filter,
                  y: request.y,
                };
              return;
            }
            window.moduleReadCount++;
            const options =
              version && entry?.version === version
                ? { version, verified: entry.verified, unchanged: true }
                : entry;
            const respond = () =>
              this.onmessage({
                data: JSON.stringify({ url, options, requestId }),
              });
            if (window.slowModuleUrl === url) {
              window.slowModuleUrl = '';
              queueMicrotask(() =>
                this.onmessage({
                  data: JSON.stringify({ url, options, requestId: '0' }),
                }),
              );
              setTimeout(respond, 4800);
            } else queueMicrotask(respond);
          },
        };
      },
      {
        ...data,
        [base]: { ...data[base], navigationProtocol: 1 },
      },
    );
    await page.goto(base);
    page.setDefaultTimeout(2500);
    // Rapid repeated taps must produce one local read and one history entry,
    // with no extra document load, regardless of connectivity.
    const reads = await page.evaluate(() => window.moduleReadCount);
    const target = base + '/quotations/packages';
    await page.evaluate((url) => {
      for (let i = 0; i < 10; i++)
        window.dispatchEvent(
          new CustomEvent('business-route', {
            cancelable: true,
            detail: { url, replace: false },
          }),
        );
    }, target);
    await page.waitForURL(target);
    assert.equal(await page.evaluate(() => window.moduleReadCount), reads + 1);
    assert.equal(documents, 1);
    await page.goBack();
    await page.waitForURL(base);
    // A previously mounted destination can respond after the old three-second
    // timeout without triggering another document load. The obsolete reply
    // above must not change the visible route or browser history.
    await page.evaluate((url) => {
      window.slowModuleUrl = url;
      window.dispatchEvent(
        new CustomEvent('business-route', {
          cancelable: true,
          detail: { url, replace: false },
        }),
      );
    }, target);
    await page
      .getByRole('status')
      .filter({ hasText: 'Checking the saved workspace' })
      .waitFor({ timeout: 5000 });
    assert.equal(page.url(), base);
    await page.waitForURL(target, { timeout: 8000 });
    assert.equal(documents, 1);
    await page.goBack();
    await page.waitForURL(base);
    for (const [name, [path]] of Object.entries(fixtures)) {
      if (name === 'boq') {
        await page.evaluate(
          (row) => {
            window.BusinessEditorStore = {
              postMessage(raw) {
                const request = JSON.parse(raw);
                const data = JSON.stringify({
                  id: request.id,
                  ok: true,
                  version: 1,
                  generation: 'boq',
                  rows: [row],
                });
                queueMicrotask(() => this.onmessage({ data }));
              },
            };
          },
          {
            key: draftKey,
            kind: 'boq',
            state: 'pending',
            label: 'Pending G+1',
            input: {
              projectId,
              quotationRevisionId: revision,
              items: [],
              title: 'Pending G+1',
            },
          },
        );
      }
      if (name === 'employees') {
        await page.evaluate(() => {
          window.attendanceRows = [];
          window.BusinessEditorStore = {
            postMessage(raw) {
              const request = JSON.parse(raw);
              if (request.rows) window.attendanceRows = request.rows;
              const data = JSON.stringify({
                id: request.id,
                ok: true,
                version: 1,
                generation: 'fixture',
                rows: window.attendanceRows,
              });
              queueMicrotask(() => this.onmessage({ data }));
            },
          };
        });
      }
      if (path)
        await page.evaluate((url) => {
          const a = document.createElement('a');
          a.href = url;
          document.body.append(a);
          a.click();
          a.remove();
        }, base + path);
      await page.waitForURL(base + path);
      await page.waitForTimeout(80);
      if (name === 'operations') {
        for (const text of [
          'Roof waterproofing',
          'Cement',
          'Curing has started',
          '47%',
        ])
          await page.getByText(text, { exact: true }).waitFor();
        assert.equal(
          await page.locator('.ops-dashboard a[href*="/command/"]').count(),
          0,
        );
      }
      if (extendedRegisters.includes(name)) {
        await page.getByRole('link', { name: 'Saved ' + name }).click();
        await page.waitForURL(base + path + '/' + recordId);
        await page.locator('.bos-facts:visible').getByText('Today').waitFor();
        if (name === 'inventory_movements') {
          await page.getByRole('link', { name: recordId }).click();
          const lot = base + '/operations/inventory_lots/' + recordId;
          await page.waitForURL(lot);
          const facts = page.locator('.bos-facts:visible');
          await facts.getByText('Today').waitFor();
          await page.goBack();
          await page.waitForURL(base + path + '/' + recordId);
        }
        await page.goBack();
        await page.waitForURL(base + path);
      }
      if (name === 'project_snags')
        await page.getByText('Tile alignment', { exact: true }).waitFor();
      if (name === 'salaries') {
        const panel = page.locator('.fw-page:visible');
        const search = panel.getByLabel('Search salaries by employee');
        const status = panel.getByLabel('Salary status');
        await search.fill(' PAYROLL b ');
        const names = panel.locator(
          '.fw-order:visible span:first-child strong',
        );
        assert.deepEqual(await names.allTextContents(), ['Test payroll B']);
        await status.selectOption('paid');
        await panel.getByText(/Showing 0 of 2/).waitFor();
        await search.clear();
        assert.deepEqual(await names.allTextContents(), ['Test payroll A']);
        await panel.getByRole('button', { name: 'Reset', exact: true }).click();
        assert.equal(await names.count(), 2);
        await panel.getByText('Test payroll A', { exact: true }).waitFor();
        await panel
          .getByText('Paid · bank transfer', { exact: true })
          .waitFor();
        await panel
          .getByText('Saved month · 2026-12', { exact: true })
          .waitFor();
        assert.deepEqual(
          await panel.locator('.fw-metric strong').allTextContents(),
          ['₹2,000', '₹1,100', '₹750', '2'],
        );
        assert.equal(
          await panel.locator('.fw-salary-paid,.fw-salary-form,form').count(),
          0,
        );
      }
      if (name === 'finance' || name === 'expenses') {
        const tab = name === 'finance' ? 'invoices' : 'expenses';
        const form = page.locator('.fw-search:visible');
        await form.locator('input[name=q]').fill('oak');
        await form.locator('button').click();
        const selected = base + '/finance?tab=' + tab + '&period=all&q=oak';
        await page.waitForURL(selected);
        const rows = page.locator('.fw-page:visible .fw-mobile-row');
        assert.equal(await rows.count(), 1);
        assert.match(await rows.first().innerText(), /Oak/);
        await page.evaluate(() => {
          window.BusinessSyncSettings = {
            postMessage: (message) => {
              window.printCommand = message;
            },
          };
        });
        await rows.first().click();
        const sheet = page.locator('[data-local-bill]:visible');
        await sheet
          .getByText('Oak cupboards', { exact: false })
          .first()
          .waitFor();
        await sheet
          .getByText(
            name === 'finance' ? /Payment requested/ : /RECEIVED SUPPLIER BILL/,
          )
          .first()
          .waitFor();
        assert.equal(await sheet.locator('form').count(), 0);
        await sheet.getByRole('button', { name: 'Print or save PDF' }).click();
        assert.equal(
          await page.evaluate(() => window.printCommand),
          'billing-print:' + 'f'.repeat(64),
        );
        await sheet
          .getByRole('button', {
            name:
              name === 'finance' ? 'Download PDF' : 'Download supplier bill',
          })
          .click();
        assert.equal(
          await page.evaluate(() => window.printCommand),
          'billing-file:' + 'f'.repeat(64),
        );
        await page.emulateMedia({ media: 'print' });
        await sheet
          .getByText('Oak cupboards', { exact: false })
          .first()
          .waitFor();
        await page.emulateMedia({ media: 'screen' });
        await page.evaluate(() => {
          delete window.BusinessSyncSettings;
          delete window.printCommand;
        });
        await page.goBack();
        await page.waitForURL(selected);
        assert.equal(await form.locator('input[name=q]').inputValue(), 'oak');
        await page.locator('.fw-period:visible select').selectOption('month');
        await page.locator('.fw-period:visible button').click();
        await page.waitForURL(selected.replace('period=all', 'period=month'));
        assert.equal(await rows.count(), 0);
        await page.goBack();
        await page.waitForURL(selected);
        assert.equal(await rows.count(), 1);
        await page.goBack();
        await page.waitForURL(base + path);
        assert.equal(await rows.count(), 2);
        const kind = name === 'finance' ? 'sales_invoice' : 'purchase_bill';
        const target = base + '/billing/new?kind=' + kind;
        await page.evaluate((url) => {
          window.testBills = [];
          window.BusinessEditorStore = {
            postMessage(raw) {
              const request = JSON.parse(raw);
              if (request.rows) window.testBills = request.rows;
              const data = JSON.stringify({
                id: request.id,
                generation: 'bill',
                version: 1,
                ok: true,
                rows: window.testBills,
              });
              queueMicrotask(() => this.onmessage({ data }));
            },
          };
          const a = document.createElement('a');
          a.href = url;
          document.body.append(a);
          a.click();
          a.remove();
        }, target);
        await page.waitForURL(target);
        const billing = page.locator('.finance-document-workspace:visible');
        const notes = billing.locator('textarea[name=notes]');
        await notes.fill('Synthetic ' + kind);
        const save = billing.locator('button[type=submit]:visible').first();
        assert.equal(
          (await save.innerText()).trim().toLowerCase(),
          'save on phone',
        );
        await save.click();
        await page.waitForURL(/#bill-[a-f0-9-]{36}$/);
        await billing.getByText(/Phone draft\. Check all details/).waitFor();
        assert.equal(await notes.inputValue(), 'Synthetic ' + kind);
        await notes.fill('Updated ' + kind);
        await save.click();
        await page.waitForFunction(
          (kind) =>
            window.testBills.length === 1 &&
            window.testBills[0].input.fields.notes === 'Updated ' + kind,
          kind,
        );
        assert.deepEqual(
          await page.evaluate(() =>
            window.testBills.map((row) => [row.input.kind, row.state]),
          ),
          [[kind, 'draft']],
        );
        await page.evaluate(() => {
          window.testBills[0].input.billVersion = crypto.randomUUID();
          window.testBills[0].input.fields.notes = 'Newer copy';
        });
        await notes.fill('Older unsaved edit');
        await save.click();
        await billing.getByText(/This bill changed or was discarded/).waitFor();
        assert.equal(await notes.inputValue(), 'Older unsaved edit');
        assert.equal(
          await page.evaluate(() => window.testBills[0].input.fields.notes),
          'Newer copy',
        );
        await page.goBack();
        await page.waitForURL(base + path);
        await page.evaluate(() => {
          delete window.BusinessEditorStore;
        });
      }
      if (name === 'reports') {
        const filters = page.locator('.rp-filters:visible');
        await filters.locator('select[name=period]').selectOption('custom');
        await filters.locator('.rp-apply').click();
        await page.waitForURL(base + '/reports?period=custom');
        await filters.locator('input[name=from]').fill('2026-01-01');
        await filters.locator('input[name=to]').fill('2026-01-31');
        await filters.locator('.rp-apply').click();
        await page.waitForURL(
          base + '/reports?period=custom&from=2026-01-01&to=2026-01-31',
        );
        assert.equal(
          await filters.locator('input[name=from]').inputValue(),
          '2026-01-01',
        );
        await page.goBack();
        await page.waitForURL(base + '/reports?period=custom');
        await page.goBack();
        await page.waitForURL(base + '/reports');
        await page.evaluate(() => {
          window.reportActions = [];
          window.BusinessReportExport = {
            postMessage: (message) =>
              window.reportActions.push(JSON.parse(message)),
          };
          window.BusinessSyncSettings = {
            postMessage: (message) => {
              if (message === 'print') window.reportActions.push(message);
            },
          };
        });
        for (const id of [reportId, missingId]) {
          const path = '/dashboard/reports/snapshots/' + id;
          await page
            .locator('.rp-recent a[href="' + path + '"]:visible')
            .first()
            .click();
          await page.waitForURL(base + '/reports/snapshots/' + id);
          const sheet = page.locator('.bos-page:visible');
          if (id === reportId) {
            await sheet.getByText('Test client', { exact: true }).waitFor();
            await page.emulateMedia({ media: 'print' });
            await sheet.getByText('Test client', { exact: true }).waitFor();
            await page.emulateMedia({ media: 'screen' });
            await sheet.getByRole('button', { name: 'Download CSV' }).click();
            await sheet
              .getByRole('button', { name: 'Print or save PDF' })
              .click();
            assert.deepEqual(await page.evaluate(() => window.reportActions), [
              {
                id,
                version: 'f'.repeat(64),
                csv: '\uFEFF"name","status"\r\n"Test client","open"',
              },
              'print',
            ]);
          } else {
            await sheet.getByText(/unavailable on this phone/).waitFor();
            assert.equal(await sheet.getByRole('button').count(), 0);
          }
          await page.goBack();
          await page.waitForURL(base + '/reports');
        }
        await page.evaluate(() => {
          delete window.BusinessReportExport;
          delete window.BusinessSyncSettings;
        });
      }
      if (name === 'payments') {
        await page.getByText('Test receipt', { exact: true }).waitFor();
        assert.equal(
          await page.getByText('Prepare received payment').count(),
          0,
        );
        await page.evaluate((href) => {
          window.receiptRows = [];
          window.BusinessEditorStore = {
            postMessage(raw) {
              const request = JSON.parse(raw);
              if (request.rows) window.receiptRows = request.rows;
              const data = JSON.stringify({
                id: request.id,
                ok: true,
                version: 1,
                generation: 'fixture',
                rows: window.receiptRows,
              });
              queueMicrotask(() => this.onmessage({ data }));
            },
          };
          const link = document.createElement('a');
          link.href = href;
          document.body.append(link);
          link.click();
          link.remove();
        }, receiptUrl);
        await page.waitForURL(receiptUrl);
        await page.getByText('Prepare received payment').click();
        const receipt = page.locator('details.fw-payment-inline[open]:visible');
        await receipt.getByLabel('Date received').fill('2026-12-20');
        await receipt.getByLabel('Amount actually received').fill('1200.50');
        await receipt.getByLabel('Received through').selectOption('cash');
        await receipt
          .getByRole('button', { name: 'Save receipt draft' })
          .click();
        await receipt
          .getByText('Draft saved on this phone. No payment posted.')
          .waitFor();
        const saved = await page.evaluate(() => window.receiptRows);
        assert.equal(saved.length, 1);
        assert.equal(saved[0].state, 'draft');
        assert.equal(saved[0].input.contract_id, customerId);
        assert.equal(saved[0].input.action, 'receipt_draft');
        assert.equal(saved[0].input.values.amount, '1200.50');
        await receipt.getByLabel('Amount actually received').fill('1250');
        await receipt
          .getByRole('button', { name: 'Save receipt draft' })
          .click();
        await page.waitForFunction(
          () => window.receiptRows[0]?.input.values.amount === '1250',
        );
        const edited = await page.evaluate(() => window.receiptRows);
        assert.equal(edited.length, 1);
        assert.equal(edited[0].key, saved[0].key);
        assert.equal(edited[0].state, 'draft');
        assert.notEqual(edited[0].input.token, saved[0].input.token);
        await page.goBack();
        await page.waitForURL(base + path);
        await page.evaluate(() => {
          delete window.BusinessEditorStore;
        });
      }
      if (name === 'gst')
        await page
          .getByRole('heading', { name: 'GST reports & reconciliation' })
          .waitFor();
      if (name === 'gst') {
        await page.evaluate(() => {
          window.workpapers = [];
          window.BusinessGstExport = {
            postMessage(raw) {
              window.workpapers.push(JSON.parse(raw));
            },
          };
        });
        const panel = page.locator('.fw-gst-panel:visible');
        const apply = async (from) => {
          await panel.locator('[name=from]').fill(from);
          await panel.getByRole('button', { name: 'Apply dates' }).click();
          await page.waitForURL(
            base + '/finance?tab=gst&from=' + from + '&to=2026-12-22',
          );
        };
        await apply('2026-12-10');
        const exports = panel.locator('a[href*="gst-reports/export"]');
        assert.equal(await exports.count(), 4);
        for (const link of await exports.all()) await link.click();
        const workpapers = await page.evaluate(() => window.workpapers);
        assert.deepEqual(
          workpapers.map((r) => [r.kind, r.format]),
          [
            ['sales_invoice', 'summary'],
            ['sales_invoice', 'items'],
            ['purchase_bill', 'summary'],
            ['purchase_bill', 'items'],
          ],
        );
        assert.ok(
          workpapers[0].csv.includes('Included') &&
            !workpapers[0].csv.includes('Excluded'),
        );
        assert.ok(
          workpapers.every(
            (r) => r.version === 'f'.repeat(64) && r.csv.startsWith('\uFEFF'),
          ),
        );
        await apply('2026-11-01');
        await panel.getByRole('alert').waitFor();
        assert.equal(await exports.count(), 0);
        await page.goBack();
        await page.waitForURL(
          base + '/finance?tab=gst&from=2026-12-10&to=2026-12-22',
        );
        await page.goBack();
        await page.waitForURL(base + '/finance?tab=gst');
      }
      if (name === 'orders') {
        const filter = page.locator(
          'form[action="/dashboard/marketplace/orders"]:visible',
        );
        await filter.getByRole('searchbox').fill('Stone');
        await filter.getByRole('combobox').selectOption('accepted');
        await filter.getByRole('button', { name: 'Find requests' }).click();
        await page.waitForURL(base + requestFilter);
        await page
          .getByRole('heading', { name: 'Requests (26)', exact: true })
          .waitFor();
        await page
          .getByRole('navigation', { name: 'Purchase request pages' })
          .getByRole('link', { name: 'Next' })
          .click();
        await page.waitForURL(base + secondPage);
        await page.getByRole('link', { name: 'Tile 25', exact: true }).click();
        await page.waitForURL(base + requestDetail);
        const detail = page.getByRole('article', {
          name: 'Purchase request details',
        });
        await detail
          .getByText('Request total: INR 110', { exact: true })
          .waitFor();
        await page.goBack();
        await page.waitForURL(base + secondPage);
        assert.equal(await filter.getByRole('searchbox').inputValue(), 'Stone');
        assert.equal(
          await filter.getByRole('combobox').inputValue(),
          'accepted',
        );
        await page.goBack();
        await page.waitForURL(base + requestFilter);
        await page.goBack();
        await page.waitForURL(base + path);
      }
      if (name === 'sites') {
        await page.getByText('Synthetic work', { exact: true }).waitFor();
        await page.getByText('＋ Add Work Update').click();
        await page.locator('.pv2-form:visible').first().waitFor();
      }
      if (name === 'employees') {
        const search = page.getByLabel('Search employees');
        await search.fill('Supervisor');
        const staff = page.getByText('Example Supervisor', { exact: true });
        await staff.filter({ visible: true }).first().waitFor();
        await page.getByText('Restricted', { exact: true }).first().waitFor();
        const add = page.getByRole('button', { name: /Add Employee/ });
        assert.equal(await add.first().isDisabled(), true);
        await page.getByRole('button', { name: 'Attendance' }).click();
        const form = page.locator('.emp-attendance-form:visible');
        await form.locator('textarea').fill('Site A');
        await form
          .getByRole('button', { name: 'Save attendance draft' })
          .click();
        await page.getByText(/Open Attendance draft/).waitFor();
        await form.locator('textarea').fill('');
        await page.getByText(/Open Attendance draft/).click();
        assert.equal(await form.locator('textarea').inputValue(), 'Site A');
        const rows = await page.evaluate(() => window.attendanceRows);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].state, 'draft');
        assert.equal(rows[0].input.employeeId, 'staff');
        await form
          .getByRole('button', { name: 'Queue attendance for sync' })
          .click();
        await page.waitForFunction(
          () => window.attendanceRows[0]?.state === 'pending',
        );
        const queued = await page.evaluate(() => window.attendanceRows[0]);
        assert.equal(queued.key, rows[0].key);
        assert.equal(queued.input.confirmedToken, rows[0].input.token);
        await page.evaluate(() => {
          delete window.BusinessEditorStore;
        });
      }
      if (name === 'packages') {
        await page
          .getByRole('tab', { name: /Interior & Other Packages/ })
          .click();
        await page.getByLabel('Package status').selectOption('inactive');
        await page.getByLabel('Search packages').fill('Walnut');
      }
      if (name === 'marketplace') {
        assert.equal(
          await page
            .getByPlaceholder('Plywood, steel, tiles, supplies...')
            .inputValue(),
          'Oak',
        );
        await page.getByRole('heading', { name: 'Birch' }).waitFor();
        await page
          .getByPlaceholder('Plywood, steel, tiles, supplies...')
          .fill('birch');
        await page.getByRole('button', { name: 'Find products' }).click();
        await page.waitForURL(base + '/marketplace?q=birch');
        assert.equal(
          await page.getByRole('heading', { name: 'Birch' }).count(),
          1,
        );
        assert.equal(
          await page.getByRole('heading', { name: 'Oak' }).count(),
          0,
        );
        assert.equal(
          await page.getByRole('button', { name: 'Request purchase' }).count(),
          0,
        );
        await page.goBack();
        await page.waitForURL(base + '/marketplace');
        await page.getByRole('heading', { name: 'Oak' }).waitFor();
        await page.goForward();
        await page.waitForURL(base + '/marketplace?q=birch');
        assert.equal(
          await page
            .locator(
              'form[action="/dashboard/marketplace"]:visible input[name=q]',
            )
            .inputValue(),
          'birch',
        );
      }
      if (name === 'boq') {
        for (const href of [savedBoqUrl, duplicateUrl]) {
          await page.evaluate((href) => {
            const a = document.createElement('a');
            a.href = href;
            document.body.append(a);
            a.click();
            a.remove();
          }, href);
          await page.waitForURL(href);
          if (href === savedBoqUrl) {
            assert.equal(
              await page.locator('.boq-view-title:visible').innerText(),
              'Pending G+1',
            );
          } else {
            await page
              .getByText(
                'This project is unavailable for a new BOQ. Check saved BOQs and pending changes.',
              )
              .waitFor();
            assert.equal(
              await page.locator('#boq-create-project:visible').count(),
              0,
            );
          }
          await page.goBack();
          await page.waitForURL(base + path);
        }
      }
      if (name === 'cutlist') {
        await page.evaluate(() => {
          let rows = [];
          window.BusinessEditorStore = {
            postMessage(raw) {
              const request = JSON.parse(raw);
              if (request.rows) {
                rows = request.rows;
                window.cutlistRows = rows;
              }
              const data = JSON.stringify({
                ok: true,
                generation: 'fixture',
                localCutlistDrafts: 1,
                version: 1,
                id: request.id,
                rows,
              });
              queueMicrotask(() => this.onmessage({ data }));
            },
          };
        });
        for (const [key, title] of Object.entries(pickers)) {
          const target = base + '/execution/cutlist/' + key;
          await page.evaluate((url) => {
            const a = document.createElement('a');
            a.href = url;
            document.body.append(a);
            a.click();
            a.remove();
          }, target);
          await page.waitForURL(target);
          const hub = page.locator('.interior-hub:visible');
          await hub
            .getByRole('heading', { name: title, exact: true })
            .waitFor();
          assert.equal(
            await hub.getByText('New Project', { exact: false }).count(),
            0,
          );
          const field = hub.getByRole('searchbox');
          await field.fill('missing');
          assert.equal(await hub.locator('.interior-project-card').count(), 0);
          await field.fill('FACTORY');
          const open = hub.getByRole('link', {
            name: 'Open ' + title,
            exact: true,
          });
          assert.equal(
            await open.getAttribute('href'),
            '/dashboard/execution/cutlist/' + projectId + '/' + key,
          );
        }
        await page.evaluate(() => {
          window.print = () => {
            window.boardPrintRequested = true;
          };
        });
        await page
          .getByRole('link', { name: 'Open Board Layout', exact: true })
          .click();
        await page.waitForURL(boardsUrl);
        await page.getByRole('button', { name: 'Print board layout' }).click();
        await page.waitForFunction(() => window.boardPrintRequested);
        await page.emulateMedia({ media: 'print' });
        const boardSheet = page.locator(
          '.interior-cutlist-print-boards:visible',
        );
        await boardSheet
          .getByText(/12 mm trim allowance and 4 mm saw kerf/)
          .waitFor();
        await boardSheet
          .getByText('Factory sample · 2440 × 1220 mm')
          .first()
          .waitFor();
        assert.equal(
          await boardSheet
            .locator('.interior-cutlist-board-piece:visible')
            .count(),
          2,
        );
        assert.equal(
          await boardSheet
            .locator(
              '.interior-cutlist-print-table:visible,.interior-cutlist-label-sheet:visible',
            )
            .count(),
          0,
        );
        await page.emulateMedia({ media: 'screen' });
        await page.evaluate(() => {
          window.dispatchEvent(new Event('afterprint'));
          delete window.print;
        });
        await boardSheet.waitFor({ state: 'hidden' });
        const rotation = page.locator(
          '#interior-step-layout:visible input[type=checkbox]',
        );
        await rotation.uncheck();
        await page.waitForFunction(() =>
          window.cutlistRows?.some(
            (row) =>
              row.state === 'draft' &&
              row.input.document.allowRotation === false,
          ),
        );
        assert.deepEqual(
          await page.evaluate(() => window.cutlistRows.map((row) => row.state)),
          ['draft'],
        );
        assert.equal(
          await page.evaluate(() =>
            Object.keys(localStorage).some((k) =>
              k.startsWith('business-os-interior-cutlist-v1:'),
            ),
          ),
          false,
        );
        for (const key of Object.keys(pickers).reverse()) {
          await page.goBack();
          await page.waitForURL(base + '/execution/cutlist/' + key);
          assert.equal(
            await page
              .locator('.interior-hub:visible')
              .getByRole('searchbox')
              .inputValue(),
            'FACTORY',
          );
        }
        await page.goBack();
        await page.waitForURL(base + path);
        for (const [prefix, id, projectName] of handoffs) {
          const href = base + prefix + encodeURIComponent(id);
          await page.evaluate((url) => {
            const a = document.createElement('a');
            a.href = url;
            document.body.append(a);
            a.click();
            a.remove();
          }, href);
          await page.waitForURL(href);
          const form = page.locator('.interior-new-project-form:visible');
          assert.equal(await form.locator('select').first().inputValue(), id);
          assert.equal(
            await form.getByLabel('Project name', { exact: true }).inputValue(),
            projectName,
          );
          await form.getByLabel('Site address').fill('Workshop 42');
          await page.waitForFunction(
            (source) =>
              window.cutlistRows.some(
                (row) =>
                  row.state === 'draft' &&
                  row.input.setupSource === source &&
                  row.input.setup.address === 'Workshop 42',
              ),
            id,
          );
          await form.getByRole('button', { name: 'Create Project' }).click();
          await page.waitForURL(/cutlist\/new#local-[a-f0-9-]{36}$/);
          const draft = page.url();
          const hero = page.locator('.interior-cutlist-hero:visible');
          await hero.getByText(projectName, { exact: false }).first().waitFor();
          await page.goBack();
          await page.waitForURL(base + path);
          await page.goForward();
          await page.waitForURL(draft);
          await hero.getByText(projectName, { exact: false }).first().waitFor();
          await page.goBack();
          await page.waitForURL(base + path);
        }
        await page.evaluate(
          (href) => {
            const a = document.createElement('a');
            a.href = href;
            document.body.append(a);
            a.click();
            a.remove();
          },
          base + '/execution/cutlist/new#local-' + customerId,
        );
        await page
          .getByText('Unable to read this phone cutlist. Check saved changes.')
          .waitFor();
        assert.equal(
          await page.locator('.interior-new-project-form:visible').count(),
          0,
        );
        await page.goBack();
        await page.waitForURL(base + path);
        await page.evaluate(() => {
          delete window.BusinessEditorStore;
        });
      }
      if (name === 'projects') {
        const openProjectRoute = async (href) => {
          await page.evaluate((href) => {
            const link = document.createElement('a');
            link.href = href;
            document.body.append(link);
            link.click();
            link.remove();
          }, href);
          await page.waitForURL(href);
          await page
            .locator('.pv2-list-page:visible')
            .getByRole('heading', {
              name: 'Fixture customer account · Projects',
              exact: true,
            })
            .waitFor();
        };
        await openProjectRoute(base + '/projects?customer=' + customerId);
        const expected = await page
          .locator('.pv2-list-page:visible')
          .innerText();
        await openProjectRoute(base + '/customers/' + customerId + '/activity');
        assert.equal(
          await page.locator('.pv2-list-page:visible').innerText(),
          expected,
        );
        assert.equal(
          await page
            .locator('.pv2-list-page:visible')
            .getByText('Fixture customer project', { exact: true })
            .count(),
          1,
        );
      }
      if (name === 'settings') {
        for (const [tab, expected] of [
          ['documents', 'Quotation PDFs and approvals'],
          ['team', 'Manage team and invitations'],
          ['preferences', 'Asia/Kolkata'],
        ]) {
          await page
            .locator('.ush-tile:visible[href$="?tab=' + tab + '"]')
            .click();
          await page.waitForURL(base + '/settings?tab=' + tab);
          await page
            .getByText(expected, { exact: true })
            .filter({ visible: true })
            .waitFor();
          await page.goBack();
          await page.waitForURL(base + path);
        }
        await page
          .locator('.ush-tile:visible[href$="#company-payment-stages"]')
          .click();
        await page.waitForURL(
          base + '/settings?tab=payments#company-payment-stages',
        );
        await page
          .getByLabel('Project workflow settings', { exact: true })
          .filter({ visible: true })
          .waitFor();
        assert.equal(
          await page.getByRole('button', { name: 'Add industry' }).count(),
          0,
        );
        await page.goBack();
        await page.waitForURL(base + path);
        await page.getByPlaceholder('Search settings...').fill('Company');
      }
      if (name === 'leads') {
        await page.goBack();
        await page.waitForURL(base + '/settings');
        assert.equal(
          await page.getByPlaceholder('Search settings...').inputValue(),
          'Company',
        );
        await page.goForward();
        await page.waitForURL(base + path);
        for (const activity of ['followups', 'visits']) {
          await page
            .locator(
              '.crm-activity-filters:visible a[href*="activity=' +
                activity +
                '&queue="]',
            )
            .first()
            .click();
          const item = page.locator('.crm-activity-item:visible');
          await item.waitFor();
          assert.equal(
            await item.locator('.crm-activity-notes').innerText(),
            'Saved ' + activity,
          );
          assert.equal(await item.locator('button').count(), 0);
          await page.goBack();
          await page.waitForURL(base + path);
        }
        await page.evaluate(() => {
          window.resultsSaved = [];
          window.businessPhoneEdit = async (change) => {
            window.resultsSaved.push(change);
            return { queued: true };
          };
        });
        await page
          .locator('.crm-activity-filters:visible a[href*="queue=overdue"]')
          .click();
        const due = page.locator('.crm-activity-item:visible');
        await due.getByRole('button', { name: 'Record outcome' }).click();
        await due.locator('textarea').fill('Synthetic call outcome');
        await due.getByRole('button', { name: 'Mark completed' }).click();
        await due
          .getByText('Saved on phone. Pending sync and server confirmation.', {
            exact: true,
          })
          .waitFor();
        assert.equal(await due.locator('button').count(), 0);
        const saved = await page.evaluate(() => {
          delete window.businessPhoneEdit;
          return window.resultsSaved;
        });
        assert.equal(saved.length, 1);
        assert.equal(saved[0].kind, 'cmd_followup_result');
        assert.deepEqual(JSON.parse(saved[0].patch.payload), {
          id: '11111111-1111-4111-8111-111111111111',
          kind: 'followup',
          status: 'completed',
          outcome: 'Synthetic call outcome',
          version: 1,
        });
        await page.goBack();
        await page.waitForURL(base + path);
      }
      assert.deepEqual(errors, [], name + JSON.stringify(errors));
      assert.ok(
        (await page.locator('#workspace').innerText()).length > 40,
        name,
      );
    }
    await page.goBack();
    await page.waitForURL(base + '/reports');
    await page.evaluate(() => {
      const a = document.createElement('a');
      a.href = '/dashboard/quotations/packages';
      document.body.append(a);
      a.click();
      a.remove();
    });
    await page.waitForURL(base + '/quotations/packages');
    await page
      .getByRole('tab', { name: /Interior & Other Packages/, selected: true })
      .waitFor();
    assert.equal(
      await page.getByLabel('Package status').inputValue(),
      'inactive',
    );
    assert.equal(
      await page.getByLabel('Search packages').inputValue(),
      'Walnut',
    );
    // Settings is now beyond both the five and eight view limits.
    await page.evaluate(() => {
      const a = document.createElement('a');
      a.href = '/dashboard/settings';
      document.body.append(a);
      a.click();
      a.remove();
    });
    await page.waitForURL(base + '/settings');
    assert.equal(
      await page.getByPlaceholder('Search settings...').inputValue(),
      'Company',
    );
    await page.evaluate(() => {
      const now = Date.now();
      Date.now = () => now + 86400001;
      window.dispatchEvent(new Event('pageshow'));
    });
    await page.getByRole('button', { name: 'Refresh access' }).waitFor();
    assert.equal(await page.getByPlaceholder('Search settings...').count(), 0);
    assert.equal(documents, 1);
    assert.deepEqual(errors, []);
    console.log(
      offline ? 'offline' : 'online',
      Object.keys(fixtures).join(', '),
      'and Back with one document',
    );
    await checkProjectWorkspace({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkProjectScheduleWorkspace({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkProjectScheduleReceipts({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkStageLifecycle({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkProjectMarketplace({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkOperationRequest({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkOperationHandover({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkOperationPlan({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkOperationStructure({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkOperationInspection({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkOperationStock({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkOperationAdmin({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkOperationWorkOrder({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkOperationSnag({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkProtectedOriginals({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkProjectProcurement({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkNotificationPreferences({
      context,
      dir,
      shell: data[base].shell,
    });
    await checkCompanySettings({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkProjectMaterial({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkProjectStageQc({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkProjectStageField({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkProjectDailyReport({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkProjectGateWorkspace({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkProjectGateWorkspace({
      context,
      offline,
      dir,
      shell: data[base].shell,
      nextEntries: true,
    });
    await checkLeadWorkspace({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkPhoneRecovery({ context, offline, dir, entries: data });
    await checkStageCancellation({ context, offline, dir, entries: data });
    await checkCutlistSettings({
      context,
      offline,
      dir,
      shell: data[base].shell,
      defaults: DEFAULT_CUTLIST_OPTIONS,
    });
    await checkCutlistLocal({
      context,
      offline,
      dir,
      shell: data[base].shell,
      defaults: DEFAULT_CUTLIST_OPTIONS,
    });
    await checkQuotationDirectory({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkQuotationStudio({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkMilestoneWorkspace({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkSiteNoteWorkspace({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    await checkTaskProgressWorkspace({
      context,
      offline,
      dir,
      shell: data[base].shell,
    });
    const chat = await context.newPage();
    chat.on('pageerror', (e) => errors.push(e.message));
    const composers = { version: 0, selected: '', rows: [] };
    await chat.exposeFunction('composerTransport', (request) => {
      if (request.action === 'composer_read')
        return { ok: true, state: structuredClone(composers) };
      if (request.action !== 'composer_save') return {};
      assert.equal(
        request.scope,
        '["org","user"]11111111-1111-4111-8111-111111111111',
      );
      assert.equal(request.version, composers.version);
      if ('selected' in request) composers.selected = request.selected;
      if ('number' in request) {
        composers.rows = composers.rows.filter(
          (row) => row.number !== request.number,
        );
        const draft = request.draft;
        if (draft.text || draft.quote || draft.attachment || draft.submission)
          composers.rows.push({ ...draft, number: request.number });
      }
      composers.version++;
      return {
        ok: true,
        version: composers.version,
        state: structuredClone(composers),
      };
    });
    const wa = {
      ...data[base],
      module: 'whatsapp',
      props: {
        cacheScope: '["org","user"]',
        canManage: true,
        canManageAccounts: false,
        connections: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            name: 'Company',
            phone: '12345678901',
            status: 'connected',
          },
        ],
      },
    };
    await chat.route('**/*', async (r) => {
      const url = new URL(r.request().url());
      if (url.pathname === '/dashboard/whatsapp')
        return r.fulfill({
          contentType: 'text/html',
          body: `<div id="workspace" data-editor-owner="fixture"></div><script id="options" type="application/json">${JSON.stringify(wa)}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
        });
      if (/^\/workspace\.(js|css)$/.test(url.pathname))
        return r.fulfill({
          body: await readFile(new URL(url.pathname.slice(1), dir)),
          contentType: url.pathname.endsWith('js')
            ? 'application/javascript'
            : 'text/css',
        });
      errors.push(url.pathname);
      return r.abort();
    });
    await chat.addInitScript(() => {
      window.messageAttempts = 0;
      window.businessComposerDrafts = true;
      window.BusinessOSAndroid = {
        onmessage: null,
        postMessage(raw) {
          const request = JSON.parse(raw);
          void window.composerTransport(request).then((response) => {
            if (response.state) window.composerSaved = response.state;
            window.BusinessOSAndroid.onmessage?.({
              data: JSON.stringify({ ...response, id: request.id }),
            });
          });
        },
      };
      window.fetch = async (input) => {
        const url = new URL(input, location.origin);
        if (url.pathname === '/api/whatsapp/messages') window.messageAttempts++;
        if (
          url.pathname === '/api/whatsapp/inbox' &&
          url.searchParams.get('section') === 'thread'
        ) {
          const wa_id = url.searchParams.get('waId');
          return Response.json({
            contact: {
              wa_id,
              name:
                wa_id === '911111111111' ? 'Saved client' : 'Test recipient',
              opted_out: false,
            },
            rows:
              wa_id === '911111111111'
                ? [
                    {
                      id: '33333333-3333-4333-8333-333333333333',
                      provider_id: '',
                      direction: 'inbound',
                      type: 'text',
                      body: 'Updated tile estimate',
                      status: 'read',
                      occurred_at: '2026-12-01T00:00:00Z',
                    },
                  ]
                : [],
          });
        }
        const rows =
          url.pathname === '/api/whatsapp/inbox'
            ? [
                {
                  id: 'first',
                  wa_id: '911111111111',
                  name: 'Saved client',
                  body: 'Estimate',
                  occurred_at: '2026-12-01T00:00:00Z',
                  status: 'read',
                  unread: false,
                },
                {
                  id: 'second',
                  wa_id: '922222222222',
                  name: 'Test recipient',
                  unread: false,
                  opted_out: false,
                  last_message_at: '2026-12-01T00:00:00Z',
                },
                {
                  id: 'third',
                  wa_id: '933333333333',
                  name: 'Blocked recipient',
                  unread: false,
                  opted_out: true,
                  last_message_at: '2026-12-01T00:00:00Z',
                },
              ]
            : [];
        return Response.json({
          rows,
          total: rows.length,
          labels: [],
          templates: [],
        });
      };
    });
    await chat.goto(base + '/whatsapp');
    await chat.waitForTimeout(400);
    assert.deepEqual(errors, []);
    const content = await chat.locator('#workspace').innerText();
    assert.match(content, /Saved client/);
    chat.setDefaultTimeout(4500);
    await chat
      .locator('.wa-chat-row')
      .filter({ hasText: 'Saved client' })
      .click();
    await chat.getByRole('button', { name: 'Forward', exact: true }).click();
    const picker = chat.getByRole('dialog', { name: 'Forward message' });
    assert.equal(await picker.getByText(/Blocked recipient/).count(), 0);
    await picker.getByRole('button', { name: /Test recipient/ }).click();
    await chat.locator('#whatsapp-reply').waitFor();
    assert.equal(
      await chat.locator('#whatsapp-reply').inputValue(),
      'Updated tile estimate',
    );
    assert.equal(await chat.evaluate(() => window.messageAttempts), 0);
    await chat.waitForFunction(() =>
      window.composerSaved?.rows.some(
        (row) =>
          row.number === '922222222222' && row.text === 'Updated tile estimate',
      ),
    );
    await chat.reload();
    await chat.locator('#whatsapp-reply').waitFor();
    assert.equal(
      await chat.locator('#whatsapp-reply').inputValue(),
      'Updated tile estimate',
    );
    assert.equal(await chat.evaluate(() => window.messageAttempts), 0);
    await chat
      .getByRole('button', { name: 'Back to chats', exact: true })
      .click();
    await chat
      .locator('.wa-chat-row')
      .filter({ hasText: 'Saved client' })
      .click();
    // At phone width the reply control is revealed by swipe or keyboard focus.
    // Use the supported keyboard action, as in the calling regression suite.
    await chat
      .getByRole('button', { name: 'Reply to this message' })
      .press('Enter');
    await chat.locator('#whatsapp-reply').fill('Use the revised estimate');
    await chat.waitForFunction(() =>
      window.composerSaved?.rows.some(
        (row) =>
          row.number === '911111111111' &&
          row.text === 'Use the revised estimate' &&
          row.quote?.id === '33333333-3333-4333-8333-333333333333',
      ),
    );
    await chat.reload();
    await chat.locator('#whatsapp-reply').waitFor();
    assert.equal(
      await chat.locator('#whatsapp-reply').inputValue(),
      'Use the revised estimate',
    );
    assert.match(
      await chat.locator('.wa-composer .wa-quote').innerText(),
      /Updated tile estimate/,
    );
    await chat
      .locator('input[type=file]')
      .first()
      .setInputFiles({
        name: 'floor-plan.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('synthetic document'),
      });
    await chat.waitForFunction(() =>
      window.composerSaved?.rows.some(
        (row) => row.attachment?.name === 'floor-plan.pdf',
      ),
    );
    await chat.reload();
    await chat.getByText(/Reattach floor-plan.pdf before sending/).waitFor();
    assert.equal(
      await chat
        .getByRole('button', { name: 'Send message', exact: true })
        .isDisabled(),
      true,
    );
    await chat
      .getByRole('button', { name: 'Remove attachment from draft' })
      .click();
    await chat.waitForFunction(() =>
      window.composerSaved?.rows.some(
        (row) => row.number === '911111111111' && row.attachment === null,
      ),
    );
    assert.equal(await chat.evaluate(() => window.messageAttempts), 0);
    await chat.evaluate(() =>
      window.dispatchEvent(new Event('business-access-revoked')),
    );
    await chat.getByRole('button', { name: 'Refresh access' }).waitFor();
    assert.equal(await chat.locator('#whatsapp-reply').count(), 0);
    assert.doesNotMatch(
      await chat.locator('#workspace').innerText(),
      /Saved client|Updated tile estimate/,
    );
    assert.deepEqual(errors, []);
    console.log(
      offline ? 'offline' : 'online',
      'shared WhatsApp inbox with simulated local data',
    );
    await context.close();
  }
} finally {
  await browser.close();
}
