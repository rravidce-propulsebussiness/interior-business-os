import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8');
const profile = read('./page.tsx');
const index = read('../page.tsx');
const activity = read('./activity/page.tsx');
const navigation = read('../../owner-workspace-navigation.ts');
const projects = read('../../projects/project-v2-list.tsx');
const form = read('../../projects/new-project-for-customer.tsx');
const access = read('../../projects/project-client-access-data.ts');
const view = read('../../projects/project-workspace-view.tsx');

describe('Clients workspace retired without removing customer data or client app access', () => {
  it('removes the duplicate Clients sidebar and redirects old bookmarks', () => {
    expect(navigation).not.toMatch(/label:\s*'Clients'/);
    expect(index).toContain("redirect('/dashboard/projects')");
    for (const route of [profile, activity])
      expect(route).toMatch(
        /redirect\(\s*'\/dashboard\/projects\?customer='\s*\+\s*encodeURIComponent\(id\),?\s*\)/,
      );
  });
  it('starts project setup from a quote for an existing customer', () => {
    expect(projects).toMatch(
      /<NewProjectForCustomer\s+customers=\{customers\}\s+quotesByCustomer=\{quotesByCustomer\}/,
    );
    expect(form).toContain('Select a customer');
    expect(form).toContain('Existing customer');
    expect(form).toContain('Create quotation');
    expect(form).toContain('Continue {quote.number}');
    expect(form).not.toContain('createExistingClientProject');
    expect(projects).not.toContain('/dashboard/customers/');
  });
  it('keeps client app sharing inline and locked to the active project', () => {
    expect(view).toMatch(/<summary[^>]*>\s*Share with client\s*<\/summary>/);
    expect(view).toContain('clientAccess={clientAccess}');
    expect(view).toContain('{clientAccess}</div>');
    expect(access).not.toContain('client_portal_grantable_projects');
    expect(access).toContain(".eq('status', 'active')");
    expect(access).toContain('lockedProject: true');
    expect(access).toContain('client_portal_access_list');
    expect(access).toContain(".eq('id', projectId)");
    expect(access).toContain(".eq('organization_id', context.organizationId)");
    expect(access).toContain(".eq('customer_id', customerId)");
    expect(access).toContain(".eq('removed_from_workspace', false)");
  });
});
