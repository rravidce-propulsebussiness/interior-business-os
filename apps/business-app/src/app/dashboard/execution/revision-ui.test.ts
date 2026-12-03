import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
vi.mock('server-only', () => ({}));
import { ownerWorkspaceNavigation } from '../owner-workspace-navigation';
type Context = NonNullable<Parameters<typeof ownerWorkspaceNavigation>[0]>;
const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8');
const company = (permissions: string[], entitlements = ['projects']): Context =>
  ({
    userId: 'member',
    organizationId: 'company',
    membershipStatus: 'active',
    entitlements,
    grants: permissions.map((permission) => ({
      permission,
      scope: { kind: 'organization' },
    })),
  }) as unknown as Context;

describe('manual BOQ presentation', () => {
  it('replaces revision and recipe URLs with the manual BOQ workspace', () => {
    const list = read('./[entity]/page.tsx');
    const detail = read('./[entity]/[id]/page.tsx');
    const legacyRoutes = read('./legacy-boq-routes.ts');
    expect(list).toContain('legacyBoqDestination(entity)');
    expect(detail).toContain('legacyBoqDestination(entity)');
    expect(legacyRoutes).toContain("'/dashboard/execution/boq'");
    expect(legacyRoutes).toContain("'/dashboard/execution/boq/pricing'");
    expect(read('./boq-workspace.tsx')).toContain('BoqFinalFloorPricing');
    expect(read('./boq-stage-builder.tsx')).toContain('nextBoqStep');
    expect(read('./boq-wizard-flow.tsx')).toContain('Final BOQ');
    expect(read('./boq-workspace.tsx')).not.toContain(
      'Cost estimate, floor by floor',
    );
    expect(read('./boq-workspace.tsx')).not.toContain(
      'Use the structural drawing',
    );
    expect(read('./boq-calculations.ts')).toContain("kind === 'column'");
    expect(read('./boq-calculations.ts')).toContain("kind === 'wall'");
  });
  it('hides BOQ menu without grant, active project entitlement and company context', () => {
    const name = 'Project Management';
    expect(
      ownerWorkspaceNavigation(null).some((item) => item.label === name),
    ).toBe(false);
    expect(
      ownerWorkspaceNavigation(company([])).some((item) => item.label === name),
    ).toBe(false);
    expect(
      ownerWorkspaceNavigation(company(['estimate.view'], [])).some(
        (item) => item.label === name,
      ),
    ).toBe(false);
    expect(
      ownerWorkspaceNavigation(company(['estimate.view'])).some(
        (item) => item.label === name,
      ),
    ).toBe(false);
    // BOQ now has its own menu, separate from Project Management.
    const boq = 'BOQ & Estimating';
    expect(
      ownerWorkspaceNavigation(company([])).some((item) => item.label === boq),
    ).toBe(false);
    expect(
      ownerWorkspaceNavigation(company(['estimate.view'], [])).some(
        (item) => item.label === boq,
      ),
    ).toBe(false);
    expect(
      ownerWorkspaceNavigation(
        company(['estimate.view', 'estimate.view_cost']),
      ).find((item) => item.label === boq)?.children,
    ).toEqual([
      { label: 'Construction BOQ', href: '/dashboard/execution/boq' },
      { label: 'Interior BOQ', href: '/dashboard/execution/interior' },
      { label: 'BOQ Rates', href: '/dashboard/execution/boq/pricing' },
    ]);
  });
  it('uses shared navigation and scoped styles for execution routes', () => {
    const layout = read('./layout.tsx');
    expect(layout).toContain('<ExecutionShell');
    expect(read('./execution-shell.tsx')).toContain('<OwnerShell');
    expect(layout).toContain('ownerWorkspaceNavigation(context)');
    expect(layout).toContain('className="execution-workspace"');
    expect(read('./execution-premium.css')).toContain('.execution-workspace');
  });
});
