import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceData } from './project-v2-data';
import { ProjectMilestoneTimeline } from './project-milestone-timeline';
import { recordOnsiteStageQcItem } from './[id]/site/onsite-qc-actions';
import { linkConstructionStageRecord } from './[id]/site/stage-record-actions';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('./[id]/site/onsite-qc-actions', () => ({
  recordOnsiteStageQcItem: vi.fn(),
}));
vi.mock('./[id]/site/stage-record-actions', () => ({
  linkConstructionStageRecord: vi.fn(),
}));
vi.mock('./project-work-item-card', () => ({
  WorkItemCard: ({
    item,
    canWork,
  }: {
    item: { index: number; title: string; openMaterials: number };
    canWork: boolean;
  }) =>
    createElement(
      'article',
      {
        'data-work-index': item.index,
        'data-can-work': canWork,
        'data-open-materials': item.openMaterials,
      },
      item.title,
    ),
}));
vi.mock('./project-stage-checklist-item', () => ({
  StageChecklistItem: ({ index, title }: { index: number; title: string }) =>
    createElement('div', { 'data-check-index': index }, title),
}));
vi.mock('./project-item-schedule', () => ({ ProjectItemSchedule: () => null }));
vi.mock('./project-flow-controls', () => ({
  StageButton: ({ action, label }: { action: string; label: string }) =>
    createElement('button', { 'data-stage-action': action }, label),
}));
vi.mock('./project-rcc-substage-groups', () => ({
  RccSubstageGroups: () => null,
}));
vi.mock('./project-milestone-stage-list', () => ({
  ProjectMilestoneAutoScroll: () => null,
}));
vi.mock('./project-milestone-stage-carousel', () => ({
  ProjectMilestoneStageCarousel: ({ children }: { children: ReactNode }) =>
    createElement('div', null, children),
}));
vi.mock('./project-design-stage-workflow', () => ({
  ProjectDesignPaymentAndAgreement: () => null,
  ProjectDesignPlansWorkflow: () => null,
}));
vi.mock('./project-v2-forms', () => ({
  PrepareAgreement: () => null,
  ProjectForm: () => null,
}));
vi.mock('./project-curing-card', () => ({
  CuringRounds: () => null,
  CuringPlanForm: () => null,
}));

function workspace(): WorkspaceData {
  return {
    project: {
      id: 'project',
      createdAt: '2026-11-01T00:00:00Z',
      name: 'Customer home',
    },
    permissions: { manage: true, finance: true, payments: true },
    site: {
      stage: 'execution',
      role: 'manager',
      canManage: true,
      media: [],
      materials: [],
      memberOptions: [],
      team: [],
    },
    stages: [
      {
        id: 'stage',
        sequence: 1,
        title: 'Foundation',
        template_code: 'FOUNDATION',
        instance_code: 'FOUNDATION',
        floor_code: null,
        dependencies: [],
        activities: ['Excavate', 'Pour foundation'],
        inspectionTopics: ['Dimensions', 'Bearing test'],
      },
    ],
    links: [],
    itemPlans: [],
    stageGuidance: [
      {
        stageId: 'stage',
        materials: [],
        reports: [],
        guides: [],
        flow: [
          { kind: 'work', index: 0 },
          { kind: 'test', index: 1 },
          { kind: 'qc', index: 1 },
          { kind: 'work', index: 1 },
          { kind: 'payment', index: 0 },
        ],
      },
    ],
    stageExecution: [{ stageId: 'stage', status: 'in_progress', blockers: [] }],
    stageProgress: {
      work: [],
      checks: [
        {
          stage_id: 'stage',
          title: 'Bearing test',
          status: 'passed',
          photo_id: 'photo',
        },
      ],
    },
    stageQc: {
      canReview: true,
      isOwner: false,
      inspectorAssigned: true,
      records: [],
    },
    milestones: [
      {
        id: 'milestone',
        label: 'Foundation payment',
        amount: '100',
        currency: 'INR',
        contract_id: 'contract',
        contract_number: 'C-1',
      },
    ],
    quotePaymentTriggers: [
      {
        name: 'Foundation payment',
        percent: 25,
        stageCodes: ['FOUNDATION'],
        autoRequest: true,
        immutableBinding: true,
      },
    ],
    quotations: [],
    agreement: { contractId: 'contract', authorized: true },
    flow: {
      userId: 'user',
      optional: [],
      events: [],
      boq: [],
      curing: null,
      design: null,
    },
  } as unknown as WorkspaceData;
}
const render = (data: WorkspaceData) =>
  renderToStaticMarkup(createElement(ProjectMilestoneTimeline, { d: data }));

describe('Milestone execution rendering', () => {
  it('mounts pause, resume and reopen controls using the saved execution status', () => {
    for (const [status, action] of [
      ['in_progress', 'pause'],
      ['on_hold', 'resume'],
      ['ready_for_qc', 'reopen'],
    ] as const) {
      const data = workspace();
      data.stageExecution[0]!.status = status;
      expect(render(data)).toContain('data-stage-action="' + action + '"');
      data.site!.canManage = false;
      data.site!.role = 'watchman';
      expect(render(data)).not.toContain('data-stage-action="' + action + '"');
    }
  });
  it('does not attribute a stage-wide legacy material request to work item zero', () => {
    const data = workspace();
    data.site!.materials = [
      { id: 'legacy', activity_index: null, status: 'requested' },
      { id: 'work-request', activity_index: 1, status: 'requested' },
    ];
    data.links = data.site!.materials.map((material) => ({
      kind: 'material',
      record_id: material.id,
      stage_id: 'stage',
    }));
    const html = render(data);
    expect(html).toMatch(/data-work-index="0"[^>]*data-open-materials="0"/);
    expect(html).toMatch(/data-work-index="1"[^>]*data-open-materials="1"/);
  });
  it('opens the saved intermediate QC checkpoint before later work without repeating the canonical check', () => {
    const html = render(workspace());
    const ordered = [
      'data-work-index="0"',
      'data-check-index="1"',
      'class="pv2-qc-review-form"',
      'data-work-index="1"',
      'View payment status in Finance',
    ];
    const positions = ordered.map((value) => html.indexOf(value));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(html.match(/data-check-index="1"/g)).toHaveLength(1);
    expect(html.match(/class="pv2-qc-review-form"/g)).toHaveLength(1);
    expect(html).toContain('name="onsite"');
    expect(html).toContain('I personally visited the project site');
    expect(html).toContain(
      '/dashboard/finance?tab=payments&amp;contract_id=contract',
    );
    expect(html).not.toContain('Link agreed payment milestone');
    expect(recordOnsiteStageQcItem).not.toHaveBeenCalled();
    expect(linkConstructionStageRecord).not.toHaveBeenCalled();
  });

  it('retains the passed-site-check gate and reviewer permission for early QC', () => {
    const data = workspace();
    data.stageProgress.checks[0]!.status = 'pending';
    expect(render(data)).not.toContain('class="pv2-qc-review-form"');
    data.stageProgress.checks[0]!.status = 'passed';
    data.stageQc.canReview = false;
    expect(render(data)).not.toContain('class="pv2-qc-review-form"');
    data.stageQc.isOwner = true;
    expect(render(data)).toContain('class="pv2-qc-review-form"');
  });

  it('does not permit early QC for a legacy unordered stage', () => {
    const data = workspace();
    data.stageGuidance[0]!.flow = [];
    expect(render(data)).not.toContain('class="pv2-qc-review-form"');
    data.stageExecution[0]!.status = 'ready_for_qc';
    expect(render(data).match(/class="pv2-qc-review-form"/g)).toHaveLength(2);
  });

  it('restores only the guarded existing-milestone linker for historical signed agreements', () => {
    const data = workspace();
    data.quotePaymentTriggers = [];
    expect(render(data)).toContain(
      'Link agreed payment milestone to this final stage',
    );
    expect(render(data)).toContain('value="milestone"');
    data.links = [
      { kind: 'payment', record_id: 'milestone', stage_id: 'stage' },
    ];
    expect(render(data)).not.toContain('Link agreed payment milestone');
    data.links = [];
    data.agreement!.authorized = false;
    expect(render(data)).not.toContain('Link agreed payment milestone');
  });

  it('keeps Finance controls and work actions unavailable to a read-only site member', () => {
    const data = workspace();
    data.permissions.manage = false;
    data.permissions.finance = false;
    data.permissions.payments = false;
    data.site!.canManage = false;
    data.site!.role = 'watchman';
    data.stageQc.canReview = false;
    const html = render(data);
    expect(html).toContain('data-can-work="false"');
    expect(html).not.toContain('View payment status in Finance');
    expect(html).not.toContain('Link agreed payment milestone');
    expect(html).not.toContain('class="pv2-qc-review-form"');
  });
});
