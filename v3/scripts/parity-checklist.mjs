import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Each observation describes only the named behavior at its recorded revision.
// No other route, handler, editor or action inherits acceptance from a feed.
const observations = {
  project_tasks: [
    'Offline site note retains task version across reload',
    'browser',
    '51957861531',
    'Verify hosted task permissions and conflict handling',
  ],
  'operation-stock-workspaces': [
    'Offline transfer rejects identical stores after reload',
    'browser',
    '51957861531',
    'Verify stock posting, balance reconciliation and retry receipts',
  ],
  whatsapp: [
    'Inbox filtering and attachment placeholder display',
    'local',
    'apps/universal/src/data/whatsapp-presentation.test.mjs',
    'Verify authorized line access, delivery and offline replay',
  ],
  project_milestones: [
    'Current plan separated from recorded site diary work in draft reports',
    'local',
    'apps/universal/src/data/site-diary.test.mjs',
    'Verify project schedule changes, evidence uploads and signed approvals',
  ],
  projects: [
    'Local milestone plan and daily view',
    'browser',
    '51929002726',
    'Verify hosted project writes, evidence transfer and approvals',
  ],
  quotations: [
    'Separate local estimates and project links',
    'browser',
    '51929002726',
    'Verify final approval, permissions and durable server receipts',
  ],
  boq: [
    'Local floor and estimate drafts',
    'local',
    'apps/universal/src/data/floor-rows.test.mjs',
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
    'Payment draft direction and method',
    'local',
    'apps/universal/src/data/finance-draft.test.mjs',
    'Verify authorization and server confirmation',
  ],
  reports: [
    'Local unposted draft summary',
    'local',
    'apps/universal/src/data/finance-report.test.mjs',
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
