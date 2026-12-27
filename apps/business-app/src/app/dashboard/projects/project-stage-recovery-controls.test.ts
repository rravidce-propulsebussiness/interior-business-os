import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Stage, StageExecution, WorkspaceData } from './project-v2-data';
import { ProjectStageRecoveryControls } from './project-stage-recovery-controls';

vi.mock('./project-flow-controls', () => ({
  StageButton: ({
    projectId,
    stageId,
    action,
    label,
  }: {
    projectId: string;
    stageId: string;
    action: string;
    label: string;
  }) =>
    createElement(
      'button',
      {
        'data-project': projectId,
        'data-stage': stageId,
        'data-action': action,
      },
      label,
    ),
}));

const workspace = () =>
  ({
    project: { id: 'project' },
    site: { stage: 'execution', canManage: true, role: 'manager' },
  }) as unknown as Pick<WorkspaceData, 'project' | 'site'>;
const stage = (): Pick<Stage, 'id' | 'template_code' | 'status'> => ({
  id: 'stage',
  template_code: 'RCC/FIRST_FLOOR',
  status: 'in_progress',
});
const execution = (status: string): StageExecution => ({
  stageId: 'stage',
  status,
  blockers: [],
  startedAt: '2026-12-01T00:00:00Z',
  fieldFinishedAt: null,
});
const render = (
  status: string,
  data = workspace(),
  target = stage(),
  state: StageExecution | undefined = execution(status),
) =>
  renderToStaticMarkup(
    createElement(ProjectStageRecoveryControls, {
      data,
      stage: target,
      execution: state,
    }),
  );

describe('Explicit stage pause and correction recovery', () => {
  it.each([
    ['in_progress', 'pause', 'Pause stage'],
    ['on_hold', 'resume', 'Resume stage'],
    ['ready_for_qc', 'reopen', 'Reopen work for corrections'],
  ])('offers only the canonical %s transition', (status, action, label) => {
    const html = render(status);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('data-project="project"');
    expect(html).toContain('data-stage="stage"');
    expect(html).toContain('data-action="' + action + '"');
    expect(html).toContain(label);
    expect(html).not.toContain('data-action="start"');
    expect(html).not.toContain('data-action="submit_for_qc"');
  });

  it('requires project management or the exact canonical site-engineer role', () => {
    const data = workspace();
    for (const role of ['manager', 'site_engineer']) {
      data.site = { ...data.site!, canManage: false, role };
      expect(render('on_hold', data)).toContain('Resume stage');
    }
    for (const role of [
      '',
      'watchman',
      'quality_inspector',
      'procurement',
      'supervisor',
      'site_supervisor',
      'architect',
      'structural_designer',
    ]) {
      data.site = { ...data.site!, canManage: false, role };
      expect(render('on_hold', data)).toBe('');
    }
    data.site = { ...data.site!, canManage: true, role: '' };
    expect(render('on_hold', data)).toContain('Resume stage');
  });

  it('requires the live execution phase and exact stage execution record', () => {
    const data = workspace();
    for (const phase of [
      'not_started',
      'design',
      'client_approved',
      'handover',
      'completed',
    ]) {
      data.site = { ...data.site!, stage: phase };
      expect(render('on_hold', data)).toBe('');
    }
    expect(render('on_hold', { ...workspace(), site: null })).toBe('');
    expect(
      renderToStaticMarkup(
        createElement(ProjectStageRecoveryControls, {
          data: workspace(),
          stage: stage(),
          execution: undefined,
        }),
      ),
    ).toBe('');
    expect(
      render('on_hold', workspace(), stage(), {
        ...execution('on_hold'),
        stageId: 'other-stage',
      }),
    ).toBe('');
  });

  it('keeps design, agreement and quotation approvals outside stage execution', () => {
    for (const code of [
      'QUOTED_SCOPE',
      'QUOTED_SCOPE/REVISED',
      'PRECONSTRUCTION',
      'DESIGN',
      'DESIGN_APPROVAL',
      'SITE_SURVEY',
      '',
    ])
      for (const status of ['in_progress', 'on_hold', 'ready_for_qc'])
        expect(
          render(status, workspace(), { ...stage(), template_code: code }),
        ).toBe('');
  });

  it('never reopens a certified or completed stage even if another projection is stale', () => {
    for (const status of [
      'not_started',
      'certified',
      'completed',
      'skipped',
      'qc_passed',
      'unknown',
      'toString',
    ])
      expect(render(status)).toBe('');
    for (const final of ['certified', 'completed', 'skipped'])
      expect(
        render('ready_for_qc', workspace(), { ...stage(), status: final }),
      ).toBe('');
  });

  it('preserves the separate site-preparation completion path', () => {
    const preparation = { ...stage(), template_code: 'SITE_PREP' };
    expect(render('in_progress', workspace(), preparation)).toContain(
      'data-action="pause"',
    );
    expect(render('on_hold', workspace(), preparation)).toContain(
      'data-action="resume"',
    );
    expect(render('completed', workspace(), preparation)).toBe('');
    expect(render('in_progress', workspace(), preparation)).not.toContain(
      'data-action="submit_for_qc"',
    );
    expect(render('ready_for_qc', workspace(), preparation)).toContain(
      'then mark it complete.',
    );
  });
});
