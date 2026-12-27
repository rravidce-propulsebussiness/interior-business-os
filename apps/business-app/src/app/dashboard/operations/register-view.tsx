import { OperationWorkOrderTransitions } from './operation-work-order-workspace';
import type { OperationWorkOrderWorkspaceProps } from './operation-work-order-model';
import type { OperationSnagContext } from './operation-snag-types';
import { OperationSnagRecordWorkspace } from './operation-snag-workspace';
import type { OperationInspectionWorkspaceProps } from './operation-inspection-model';
import { OperationInspectionRecordWorkspace } from './operation-inspection-workspace';
import { registerFields, relatedRecord } from './register-fields';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { text } from '../execution/presentation';
import { OperationRequestTransitions } from './operation-request-workspace';
import { OperationHandoverTransitions } from './operation-handover-workspace';
import type { OperationHandoverWorkspaceProps } from './operation-handover-model';
import { OperationStructureTransitions } from './operation-structure-workspace';
import type { OperationStructureWorkspaceProps } from './operation-structure-model';
import { OperationPlanTransitions } from './operation-plan-workspace';
import type { OperationPlanWorkspaceProps } from './operation-plan-model';
import type { OperationRequestWorkspaceProps } from './operation-request-model';
import {
  EmptyState,
  PageHeader,
  Pager,
  Panel,
  PremiumIcon,
  StatusPill,
  humanize,
  statusTone,
} from '../premium-page';

type Row = Record<string, unknown>;
function recordLabel(entity: string, row: Row) {
  if (!registerFields(entity).length) return 'Record';
  return humanize(entity) + ' · ' + text(row.id).slice(0, 8);
}

export function RegisterView({
  entity,
  project,
  result,
  createActions = [],
  children,
}: {
  entity: string;
  project?: string | undefined;
  result: { rows: Row[]; total: number; page: number };
  createActions?: [string, { label: string }][];
  children?: ReactNode;
}) {
  const columns = [
    ...registerFields(entity).filter(
      (key) => !key.endsWith('_id') && key !== 'label' && key !== 'note',
    ),
    'status',
    'completion_percentage',
    'quantity',
    'unit',
    'kind',
    'planned_end',
    'priority',
  ].filter((k) => result.rows.some((r) => r[k] != null));
  const projectQuery = project ? `?project=${project}` : '';
  const title = humanize(entity);
  return (
    <section className="bos-stack">
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          {
            label: 'Project execution',
            href: `/dashboard/operations${projectQuery}`,
          },
          { label: title },
        ]}
        icon="layers"
        eyebrow="Project execution"
        title={title}
        description={
          project
            ? 'Records for the selected project.'
            : 'Records across your company projects.'
        }
        actions={
          createActions.length > 0 && (
            <nav
              className="bos-inline-actions"
              aria-label="Create or record actions"
            >
              {createActions.map(([action, d], index) => (
                <Link
                  className={`bos-btn ${
                    index === 0 ? 'bos-btn-primary' : 'bos-btn-secondary'
                  } capitalize`}
                  key={action}
                  href={`/dashboard/operations/command/${action}${['save_inventory_locations', 'save_vendor_execution_profiles', 'save_inspection_templates', 'save_handover_templates'].includes(action) ? '' : projectQuery}`}
                >
                  <PremiumIcon name="plus" size={16} />
                  {d.label}
                </Link>
              ))}
            </nav>
          )
        }
      />
      {[
        'project_execution_members',
        'inventory_locations',
        'vendor_execution_profiles',
        'inspection_templates',
        'handover_templates',
      ].includes(entity) && (
        <Link
          className="bos-btn bos-btn-secondary"
          href="/dashboard/operations/administration-saved"
        >
          Saved administration preparations and receipts
        </Link>
      )}
      <Panel title="Records" description={`${result.total} records`} flush>
        {result.rows.length ? (
          <div className="bos-table-wrap">
            <table className="bos-table">
              <thead>
                <tr>
                  <th>Record</th>
                  {columns.map((k) => (
                    <th key={k}>{humanize(k)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr key={text(row.id)}>
                    <td>
                      <Link
                        className="bos-row-title"
                        href={`/dashboard/operations/${entity}/${text(row.id)}`}
                      >
                        {text(
                          row.name ||
                            row.title ||
                            row.number ||
                            row.plan_number ||
                            row.request_number ||
                            row.label,
                        ) || recordLabel(entity, row)}
                      </Link>
                    </td>
                    {columns.map((k) => (
                      <td key={k}>
                        {k === 'status' ? (
                          <StatusPill tone={statusTone(row[k])}>
                            {humanize(row[k])}
                          </StatusPill>
                        ) : (
                          text(row[k]).replaceAll('_', ' ')
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon="inbox"
            title="No records yet."
            description={
              createActions.length
                ? 'Use the buttons above to add the first one.'
                : 'Records appear here once they are added to a project.'
            }
          />
        )}
      </Panel>
      {children}
      <Pager
        label="Pagination"
        summary={`${result.total} records`}
        previousHref={
          result.page > 1
            ? `?page=${result.page - 1}${project ? `&project=${project}` : ''}`
            : undefined
        }
        nextHref={
          result.page * 25 < result.total
            ? `?page=${result.page + 1}${project ? `&project=${project}` : ''}`
            : undefined
        }
      />
    </section>
  );
}

export function RecordView({
  entity,
  row,
  actions,
  children,
  requestWorkspace,
  workOrderWorkspace,
  handoverWorkspace,
  planWorkspace,
  structureWorkspace,
  inspectionWorkspace,
  snagWorkspace,
}: {
  entity: string;
  row: Row;
  actions?: ReactNode;
  children?: ReactNode;
  requestWorkspace?: OperationRequestWorkspaceProps | null | undefined;
  workOrderWorkspace?: OperationWorkOrderWorkspaceProps | null | undefined;
  handoverWorkspace?: OperationHandoverWorkspaceProps | null | undefined;
  planWorkspace?: OperationPlanWorkspaceProps | null | undefined;
  structureWorkspace?: OperationStructureWorkspaceProps | null | undefined;
  inspectionWorkspace?: OperationInspectionWorkspaceProps | null | undefined;
  snagWorkspace?: OperationSnagContext | null | undefined;
}) {
  const fields = [
    ...registerFields(entity),
    'status',
    'description',
    'kind',
    'quantity',
    'unit',
    'completion_percentage',
    'planned_start',
    'planned_end',
    'actual_start',
    'actual_end',
    'priority',
    'block_reason',
    'reason',
    'notes',
    'resolution',
    'verification',
    'created_at',
  ];
  const projectQuery = row.project_id ? `?project=${text(row.project_id)}` : '';
  const heading =
    text(
      row.title ||
        row.name ||
        row.number ||
        row.plan_number ||
        row.request_number ||
        row.label,
    ) || recordLabel(entity, row);
  const facts = fields.filter((k) => text(row[k]));
  return (
    <section className="bos-stack">
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          {
            label: 'Project execution',
            href: `/dashboard/operations${projectQuery}`,
          },
          {
            label: humanize(entity),
            href: `/dashboard/operations/${entity}${projectQuery}`,
          },
          { label: heading },
        ]}
        icon="file"
        eyebrow={humanize(entity)}
        title={heading}
        description={
          text(row.status) ? (
            <StatusPill tone={statusTone(row.status)}>
              {humanize(row.status)}
            </StatusPill>
          ) : undefined
        }
        actions={
          <Link
            className="bos-btn bos-btn-secondary"
            href={`/dashboard/operations/${entity}${projectQuery}`}
          >
            <PremiumIcon name="back" size={16} />
            Back to records
          </Link>
        }
      />
      {actions}
      {entity === 'project_snags' && (
        <OperationSnagRecordWorkspace
          context={snagWorkspace}
          recordId={text(row.id)}
        />
      )}
      {entity === 'project_inspections' && (
        <OperationInspectionRecordWorkspace
          inspectionWorkspace={inspectionWorkspace}
          projectId={text(row.project_id)}
          recordId={text(row.id)}
        />
      )}
      {entity === 'material_issue_requests' && (
        <OperationRequestTransitions
          requestWorkspace={requestWorkspace}
          requestId={text(row.id)}
        />
      )}
      {['subcontractor_work_orders', 'work_measurements'].includes(entity) && (
        <OperationWorkOrderTransitions
          workOrderWorkspace={workOrderWorkspace}
          targetId={text(row.id)}
        />
      )}
      {entity === 'handover_records' && (
        <OperationHandoverTransitions
          handoverWorkspace={handoverWorkspace}
          handoverId={text(row.id)}
        />
      )}
      {(entity === 'execution_plans' ||
        entity === 'execution_plan_revisions') && (
        <OperationPlanTransitions
          planWorkspace={planWorkspace}
          entity={entity}
          recordId={String(row.id ?? '')}
        />
      )}
      {(entity === 'work_packages' ||
        entity === 'project_milestones' ||
        entity === 'project_tasks') && (
        <OperationStructureTransitions
          structureWorkspace={structureWorkspace}
          entity={entity}
          projectId={text(row.project_id)}
          planId={text(row.plan_id)}
          recordId={text(row.id)}
        />
      )}
      <Panel title="Details" flush>
        {facts.length ? (
          <dl className="bos-facts">
            {facts.map((k) => {
              const value = text(row[k]);
              const href = relatedRecord(entity, k, value);
              return (
                <div key={k}>
                  <dt>{humanize(k)}</dt>
                  <dd>
                    {href ? (
                      <Link className="bos-row-title" href={href}>
                        {value}
                      </Link>
                    ) : (
                      value
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        ) : (
          <EmptyState icon="file" title="No details recorded yet." />
        )}
      </Panel>
      {children}
    </section>
  );
}
