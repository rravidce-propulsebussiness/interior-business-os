import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractEditorKinds,
  extractModuleRoutes,
  extractNavigationLabels,
  extractServerActions,
  extractSimpleEditors,
  parseSource,
} from './extract-module-catalog.mjs';

test('module catalog reads canonical aliases and refuses unresolved dynamic mappings', () => {
  assert.deepEqual(
    extractModuleRoutes(
      parseSource(`const routes = {
    leads: '/dashboard/crm/leads', 'project-workspaces': '/dashboard/projects'
  };`),
    ),
    {
      leads: '/dashboard/crm/leads',
      'project-workspaces': '/dashboard/projects',
    },
  );
  for (const text of [
    `const routes = { ...other, leads: '/dashboard/crm/leads' };`,
    `const routes = { leads: computedPath() };`,
  ])
    assert.throws(() => extractModuleRoutes(parseSource(text)));
});

test('retained receipt kinds remain distinct from writing kinds', () => {
  assert.deepEqual(
    extractEditorKinds(
      parseSource(`const envelope = z.object({
    kind: z.enum(['operation-stock', 'operation-stock-receipt']),
    input: z.record(z.string(), z.unknown())
  });`),
    ),
    ['operation-stock', 'operation-stock-receipt'],
  );
});

test('editor extraction preserves dynamic schemas instead of inventing fields', () => {
  const editors = extractSimpleEditors(
    parseSource(`const name = z.string(); const editors = {
    leads: { section: 'Leads', permission: 'lead.manage', moduleKey: 'crm',
      schema: z.object({name, notes: z.string().max(2000)}).strict() },
    invoices: { section: 'Finance', permission: 'invoice.manage', moduleKey: 'billing',
      schema: z.record(z.string(), z.string()) }
  };`),
  );
  assert.deepEqual(editors[0].fields, ['name', 'notes']);
  assert.equal(editors[0].permission, 'lead.manage');
  assert.equal(editors[1].dynamicFields, true);
  assert.deepEqual(editors[1].fields, []);
});

test('only server-action exports count; nested/client functions cannot inflate coverage', () => {
  const actions = extractServerActions(
    parseSource(`'use server';
  async function privateHelper() {}
  export async function approve() {}
  export const save = async () => {};
  export { migrate } from './migration';
  `),
  );
  assert.equal(actions.length, 3);
  assert.equal(actions[0].name, 'approve');
  assert.equal(actions[0].asynchronous, true);
  assert.equal(actions[1].name, 'save');
  assert.equal(actions[2].asynchronous, null);
  assert.deepEqual(
    extractServerActions(
      parseSource(`'use client'; export async function click() {}`),
    ),
    [],
  );
});

test('navigation labels come from explicit existing paths without executing authorization code', () => {
  const source =
    parseSource(`if (has('project.view')) items.push({label:'Projects',href:'/dashboard/projects'});
    items.push({label:'Finance',href:'/dashboard/finance',children:[{label:'Invoices',href:'/dashboard/finance?tab=invoices'}]});`);
  assert.deepEqual(extractNavigationLabels(source), {
    '/dashboard/projects': 'Projects',
    '/dashboard/finance': 'Finance',
    '/dashboard/finance?tab=invoices': 'Invoices',
  });
});
