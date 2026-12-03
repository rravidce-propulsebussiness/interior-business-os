import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { ownerWorkspaceNavigation } from './owner-workspace-navigation';

type Context = NonNullable<Parameters<typeof ownerWorkspaceNavigation>[0]>;

function company(
  permissions: string[],
  entitlements: string[] = ['projects', 'purchasing'],
  membershipStatus = 'active',
  industryKeys: string[] = [],
): Context {
  return {
    userId: 'owner-1',
    organizationId: 'company-1',
    membershipStatus,
    entitlements,
    industryKeys,
    grants: permissions.map((permission) => ({
      permission,
      scope: { kind: 'organization' },
    })),
  } as unknown as Context;
}

function module(context: Context | null, label: string) {
  return ownerWorkspaceNavigation(context).find((item) => item.label === label);
}

function projectManagement(context: Context | null) {
  return module(context, 'Project Management');
}

function projects(context: Context | null) {
  return module(context, 'Projects');
}

function boq(context: Context | null) {
  return module(context, 'BOQ & Estimating');
}

describe('ERP uses the existing owner workspace and access policy', () => {
  it('does not expose an ERP module to unauthenticated users', () => {
    expect(ownerWorkspaceNavigation(null)).toEqual([
      { label: 'Dashboard', href: '/dashboard', icon: 'dashboard' },
    ]);
  });

  it('keeps project execution destinations inside Project Management', () => {
    expect(
      projectManagement(
        company([
          'execution.view',
          'estimate.view',
          'material.view',
          'estimate.manage_recipes',
          'purchase_order.view',
          'inventory.view',
          'inspection.view',
          'handover.view',
        ]),
      ),
    ).toEqual({
      label: 'Project Management',
      href: '/dashboard/operations',
      icon: 'projects',
      children: [
        { label: 'ERP: Site Execution', href: '/dashboard/operations' },
        {
          label: 'ERP: Procurement',
          href: '/dashboard/execution/purchase_orders',
        },
        {
          label: 'ERP: Inventory & Stock',
          href: '/dashboard/operations/stock',
        },
        {
          label: 'ERP: Quality Inspections',
          href: '/dashboard/operations/project_inspections',
        },
        {
          label: 'ERP: Handover',
          href: '/dashboard/operations/handover_records',
        },
      ],
    });
  });

  it('opens Projects directly without a one-item dropdown for project owners', () => {
    expect(projects(company(['project.view']))).toEqual({
      label: 'Projects',
      href: '/dashboard/projects',
      icon: 'projects',
    });
    expect(projectManagement(company(['project.view']))).toBeUndefined();
  });

  it('shows manual BOQ and company rates in their own menu', () => {
    const context = company([
      'estimate.view',
      'estimate.view_cost',
      'estimate.manage_recipes',
    ]);
    expect(boq(context)).toEqual({
      label: 'BOQ & Estimating',
      href: '/dashboard/execution/boq',
      icon: 'calculator',
      children: [
        {
          label: 'Construction BOQ',
          href: '/dashboard/execution/boq',
        },
        {
          label: 'Interior BOQ',
          href: '/dashboard/execution/interior',
        },
        {
          label: 'BOQ Rates',
          href: '/dashboard/execution/boq/pricing',
        },
      ],
    });
    expect(projectManagement(context)).toBeUndefined();
  });

  it('limits BOQ workflows to the company industries', () => {
    const permissions = ['estimate.view', 'estimate.view_cost'];
    expect(
      boq(company(permissions, undefined, 'active', ['interior'])),
    ).toMatchObject({
      href: '/dashboard/execution/interior',
      children: [
        { label: 'Interior BOQ', href: '/dashboard/execution/interior' },
      ],
    });
    expect(
      boq(company(permissions, undefined, 'active', ['construction'])),
    ).toMatchObject({
      href: '/dashboard/execution/boq',
      children: [
        { label: 'Construction BOQ', href: '/dashboard/execution/boq' },
        { label: 'BOQ Rates', href: '/dashboard/execution/boq/pricing' },
      ],
    });
    expect(
      boq(
        company(permissions, undefined, 'active', ['interior', 'construction']),
      )?.children,
    ).toHaveLength(3);
  });

  it('hides procurement and stock when purchasing is not entitled', () => {
    const items = projectManagement(
      company(
        ['execution.view', 'purchase_order.view', 'inventory.view'],
        ['projects'],
      ),
    );
    expect(items?.children).toEqual([
      { label: 'ERP: Site Execution', href: '/dashboard/operations' },
    ]);
  });

  it('requires the project entitlement and active membership', () => {
    expect(
      projectManagement(company(['execution.view'], ['purchasing'])),
    ).toBeUndefined();
    const inactive = company(['execution.view'], ['projects'], 'inactive');
    expect(projectManagement(inactive)).toBeUndefined();
  });

  it('never grants access merely because a module entitlement exists', () => {
    expect(
      projectManagement(company([], ['projects', 'purchasing'])),
    ).toBeUndefined();
  });

  it('shows only the operator-authorized section', () => {
    expect(projectManagement(company(['inspection.view']))?.children).toEqual([
      {
        label: 'ERP: Quality Inspections',
        href: '/dashboard/operations/project_inspections',
      },
    ]);
  });
});
