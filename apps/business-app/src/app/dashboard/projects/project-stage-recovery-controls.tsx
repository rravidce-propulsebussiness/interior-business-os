import { StageButton } from './project-flow-controls';
import type { Stage, StageExecution, WorkspaceData } from './project-v2-data';

const planningStages = new Set([
  'QUOTED_SCOPE',
  'PRECONSTRUCTION',
  'DESIGN',
  'DESIGN_APPROVAL',
  'SITE_SURVEY',
]);
const finalStatuses = new Set(['certified', 'completed', 'skipped']);
const controls = {
  in_progress: {
    action: 'pause',
    label: 'Pause stage',
    note: 'Pause work on this stage without stopping other active stages.',
  },
  on_hold: {
    action: 'resume',
    label: 'Resume stage',
    note: 'This stage is paused. Resume it before continuing its work items.',
  },
  ready_for_qc: {
    action: 'reopen',
    label: 'Reopen work for corrections',
    note: 'Reopen field work before correcting or adding work items. Submit the stage for QC again when corrections are complete.',
  },
} as const;

/** Recovery commands use the canonical execution status, not a derived timeline
 * badge. Planning/payment approvals and final certification remain separate.
 */
export function ProjectStageRecoveryControls({
  data,
  stage,
  execution,
}: {
  data: Pick<WorkspaceData, 'project' | 'site'>;
  stage: Pick<Stage, 'id' | 'template_code' | 'status'>;
  execution: StageExecution | undefined;
}) {
  const site = data.site;
  const code = stage.template_code.split('/')[0] ?? '';
  if (
    site?.stage !== 'execution' ||
    (!site.canManage && !['manager', 'site_engineer'].includes(site.role)) ||
    !code ||
    planningStages.has(code) ||
    !execution ||
    execution.stageId !== stage.id ||
    finalStatuses.has(stage.status) ||
    finalStatuses.has(execution.status)
  )
    return null;

  const control = Object.hasOwn(controls, execution.status)
    ? controls[execution.status as keyof typeof controls]
    : undefined;
  if (!control) return null;
  return (
    <div className="pv2-stage-recovery">
      <p className="pv2-hint">
        {code === 'SITE_PREP' && control.action === 'reopen'
          ? 'Reopen site preparation to correct work and site checks, then mark it complete.'
          : control.note}
      </p>
      <StageButton
        projectId={data.project.id}
        stageId={stage.id}
        action={control.action}
        label={control.label}
      />
    </div>
  );
}
