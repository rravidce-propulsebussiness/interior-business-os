import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Each observation describes only the named behavior at its recorded revision.
// No other route, handler, editor or action inherits acceptance from a feed.
const observations = {
  'operation-request-workspaces': [
    'Local material quantities and distinct issuing and receiving stores',
    'local',
    'apps/universal/src/data/site-quantities.test.mjs',
    'Verify approvals and stock movement receipts on staging',
  ],
  material_issue_requests: [
    'Draft approvals reject repeated items and negative quantities',
    'local',
    'apps/universal/src/data/site-quantities.test.mjs',
    'Verify request versions, approval authority and stock receipts on staging',
  ],
  'operation-work-order-workspaces': [
    'Local work measurements and accepted percentage checks',
    'local',
    'apps/universal/src/data/site-quantities.test.mjs',
    'Verify subcontractor authorization, measurement review and certification',
  ],
  subcontractor_work_orders: [
    'Local work order quantity and agreed amount checks',
    'local',
    'apps/universal/src/data/site-quantities.test.mjs',
    'Verify project scope, issuing authority and vendor access on staging',
  ],
  work_measurements: [
    'Saved measurements and review reasons stay with their source version',
    'local',
    'apps/universal/src/data/operation-source.test.mjs',
    'Verify measurement approval, rejection and certification on staging',
  ],
  project_snags: [
    'Local assignment and repair notes stay with the selected snag version',
    'local',
    'apps/universal/src/data/operation-source.test.mjs',
    'Verify assignment permissions, resolution evidence and closure on staging',
  ],
  project_inspections: [
    'Draft decision checks against the original inspection checklist',
    'local',
    'apps/universal/src/data/checklist-review.test.mjs',
    'Verify inspection permissions, evidence, reassignment and reinspection',
  ],
  handover_records: [
    'Required checklist results and commercial and material review text',
    'local',
    'apps/universal/src/data/checklist-review.test.mjs',
    'Verify readiness, warranty, acknowledgement and server approval',
  ],
  employees: [
    'Local employee attendance by date and status',
    'local',
    'apps/universal/src/data/attendance-draft.test.mjs',
    'Verify team permissions, employee identity and attendance conflicts',
  ],
  salaries: [
    'Local salary review with exact deductions and net pay',
    'local',
    'apps/universal/src/data/salary-draft.test.mjs',
    'Verify authorized salary ledger posting and payment receipts',
  ],
  dashboard: [
    'Scoped counts, pagination and workspace changes',
    'local',
    'apps/universal/src/data/dashboard-counts.test.mjs',
    'Verify hosted role-specific totals and fresh access after revocation',
  ],
  leads: [
    'Offline lead edits, local follow-up dates and notes, and linked customer draft recovery',
    'browser',
    '52097334959',
    'Verify authorized lead changes, recovery and reconnect on staging',
  ],
  cutlist: [
    'Offline laminate presets for carcass and shutters, generated panels and factory label PDFs',
    'browser',
    '52145141295',
    'Verify cut quantities, factory labels and machining on target devices',
  ],
  settings: [
    'Update eligibility, staging and activation guards',
    'local',
    'apps/universal/src/platform/update-policy.test.mjs',
    'Verify production signing, update channel and rollback on devices',
  ],
  project_tasks: [
    'Offline site note retains task version across reload',
    'browser',
    '51957861531',
    'Verify hosted task permissions and conflict handling',
  ],
  task_dependencies: [
    'Local predecessor identity and same-project review',
    'local',
    'apps/universal/src/data/operation-source.test.mjs',
    'Verify dependency cycles, current versions and receipts on staging',
  ],
  inventory_movements: [
    'Local site issue checks for approved route, lot and remaining quantity',
    'local',
    'apps/universal/src/data/stock-draft.test.mjs',
    'Verify live source balance, commit authority and receipts on staging',
  ],
  'operation-stock-workspaces': [
    'Offline transfer rejects identical stores after reload',
    'browser',
    '51957861531',
    'Verify stock posting, balance reconciliation and retry receipts',
  ],
  whatsapp: [
    'Staging inbox filters survive opening a thread and returning, with scope changes clearing the prior view',
    'browser',
    '52147404998',
    'Verify authorized line access, delivery and offline replay',
  ],
  project_milestones: [
    'Earlier unfinished milestones in the offline daily plan and recovery of completion and site diary evidence',
    'browser',
    '52140342191',
    'Verify project schedule changes, evidence uploads and signed approvals',
  ],
  projects: [
    'Offline project links, completion and diary evidence recovery, and optional agreement PDF recovery',
    'browser',
    '52140342191',
    'Verify hosted project writes, agreement and evidence transfer, and approvals',
  ],
  quotations: [
    'Separate local estimates, project links and payment stage amounts pinned to the project revision',
    'browser',
    '52140342191',
    'Verify final approval, permissions and durable server receipts',
  ],
  boq: [
    'Offline quotation-floor import, concrete mix selection, measured openings and measured or excluded room flooring',
    'browser',
    '52147041420',
    'Verify complete pricing, material and labour calculations',
  ],
  finance: [
    'Invoice draft arithmetic',
    'local',
    'apps/universal/src/data/finance-draft.test.mjs',
    'Verify authorized invoice issuance and reconciliation',
  ],
  expenses: [
    'Expense draft arithmetic',
    'local',
    'apps/universal/src/data/finance-draft.test.mjs',
    'Verify expense posting, attachments and reconciliation',
  ],
  payments: [
    'Offline payment drafts reopen from the saved project stage and retain the entered amount and method',
    'browser',
    '52145141295',
    'Verify authorization and server confirmation',
  ],
  reports: [
    'Offline expense and payment draft report with inclusive dates, party filtering and PDF totals',
    'browser',
    '52149954505',
    'Verify authorized confirmed reports separately',
  ],
};

export function checklist(inventory) {
  const rows = [];
  const ids = new Set();
  function add(kind, key, source, permission = 'pending', note) {
    const id = kind + ':' + key;
    if (!key || !source || ids.has(id)) throw Error('Invalid entry ' + id);
    ids.add(id);
    const [scope, test, reference, blocker] = note ?? [
      '',
      'unverified',
      '',
      'Review reachability, role restrictions and behavior',
    ];
    rows.push({
      id,
      source,
      permission,
      scope,
      test,
      evidence:
        test === 'browser'
          ? 'https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/' +
            reference
          : reference,
      blocker,
      acceptance: 'pending',
    });
  }
  for (const [key, route] of Object.entries(inventory.moduleRoutes))
    add('feed', key, route, 'pending', observations[key]);
  for (const key of Object.keys(observations))
    if (!ids.has('feed:' + key)) throw Error('Stale observation ' + key);
  for (const route of inventory.routes)
    add(route.kind, route.source, route.route);
  for (const action of inventory.actions)
    add('action', action.source + '#' + action.name, action.source);
  for (const key of inventory.editorKinds) add('editor', key, key);
  for (const editor of inventory.simpleEditors)
    add('simple', editor.entity, editor.moduleKey, editor.permission);
  return rows;
}

export function currentInventory() {
  const path = new URL('../module-parity.json', import.meta.url);
  return JSON.parse(readFileSync(path, 'utf8'));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const rows = checklist(currentInventory());
  console.log(JSON.stringify(rows, null, 2));
}
