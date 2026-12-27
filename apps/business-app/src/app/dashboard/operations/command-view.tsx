import type { OperationWorkOrderWorkspaceProps } from './operation-work-order-model';
import type { OperationSnagContext } from './operation-snag-types';
import type { OperationStockContext } from './operation-stock-types';
import type { OperationInspectionWorkspaceProps } from './operation-inspection-model';
import Link from 'next/link';
import { operationDefinitions } from '@business-os/core/operations-command';
import { record, records, text } from '../execution/presentation';
import { Panel, PremiumIcon } from '../premium-page';
import { OperationForm } from './command-form';
import { TaskProgressForm } from './task-progress-form';
import { OperationsHeader } from './view-header';
import type { OperationCommandAccess } from './operation-draft-codecs';
import type { OperationRequestWorkspaceProps } from './operation-request-model';
import type { OperationHandoverWorkspaceProps } from './operation-handover-model';
import type { OperationStructureWorkspaceProps } from './operation-structure-model';
import type { OperationPlanWorkspaceProps } from './operation-plan-model';

/** The website and packaged workspace render the same command content. */
export function OperationCommandView({
  action,
  initial,
  choices = {},
  project,
  access,
  phoneCreation = false,
  requestWorkspace,
  workOrderWorkspace,
  handoverWorkspace,
  planWorkspace,
  structureWorkspace,
  inspectionWorkspace,
  stockWorkspace,
  snagWorkspace,
}: {
  action: string;
  phoneCreation?: boolean;
  initial: Record<string, unknown>;
  choices?: Record<string, { id: string; label: string }[]>;
  project?: string | undefined;
  access?: OperationCommandAccess | undefined;
  requestWorkspace?: OperationRequestWorkspaceProps | null | undefined;
  workOrderWorkspace?: OperationWorkOrderWorkspaceProps | null | undefined;
  handoverWorkspace?: OperationHandoverWorkspaceProps | null | undefined;
  planWorkspace?: OperationPlanWorkspaceProps | null | undefined;
  structureWorkspace?: OperationStructureWorkspaceProps | null | undefined;
  inspectionWorkspace?: OperationInspectionWorkspaceProps | null | undefined;
  stockWorkspace?: OperationStockContext | null | undefined;
  snagWorkspace?: OperationSnagContext | null | undefined;
}) {
  const definition = operationDefinitions[action];
  if (!definition || (access && access.permissions?.view !== true))
    return (
      <p role="status">This operation is not available with current access.</p>
    );
  const parent =
    action === 'milestone_progress'
      ? {
          label: 'Project milestones',
          href: '/dashboard/operations/project_milestones',
        }
      : action === 'site_note' || action === 'task_progress'
        ? {
            label: 'Project tasks',
            href: '/dashboard/operations/project_tasks',
          }
        : { label: 'Project execution', href: '/dashboard/operations' };
  const parentLink = {
    ...parent,
    href: parent.href + (project ? `?project=${project}` : ''),
  };
  return (
    <section className="bos-stack" data-operation-command={action}>
      <OperationsHeader
        project={project}
        parent={parentLink}
        icon={
          definition.fields.some((field) => field.key === 'id')
            ? 'settings'
            : 'plus'
        }
        title={definition.label}
        description="Fields marked * are required."
        actions={
          <Link className="bos-btn bos-btn-secondary" href={parentLink.href}>
            <PremiumIcon name="back" size={16} />
            {parent.label}
          </Link>
        }
      />
      {Array.isArray(initial.checklist) && (
        <Panel
          title="Checklist"
          description="Items recorded on this checklist."
        >
          <ul className="bos-gates">
            {records(initial.checklist).map((item) => (
              <li key={text(item.key)}>
                <span className="bos-icon-tile bos-icon-sm bos-tone-neutral">
                  <PremiumIcon name="check" size={16} />
                </span>
                <strong>
                  {text(item.key)}: {text(item.label)}
                </strong>
                {item.required ? (
                  <span className="bos-pill bos-pill-warning">Required</span>
                ) : null}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {action === 'task_progress' ? (
        <TaskProgressForm
          id={String(initial.id ?? '')}
          version={Number(initial.version)}
          status={String(initial.status ?? '')}
          progress={String(initial.completion_percentage ?? '')}
          access={access?.action === 'task_progress' ? access : undefined}
        />
      ) : (
        <OperationForm
          action={action}
          initial={record(initial)}
          choices={choices}
          project={project}
          access={access}
          phoneCreation={phoneCreation}
          requestWorkspace={requestWorkspace}
          workOrderWorkspace={workOrderWorkspace}
          handoverWorkspace={handoverWorkspace}
          planWorkspace={planWorkspace}
          structureWorkspace={structureWorkspace}
          inspectionWorkspace={inspectionWorkspace}
          stockWorkspace={stockWorkspace}
          snagWorkspace={snagWorkspace}
        />
      )}
    </section>
  );
}
