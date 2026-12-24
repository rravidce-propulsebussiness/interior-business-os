import { loadOperationWorkOrderContext } from '../../operation-work-order-data';
import { loadOperationSnagWorkspace } from '../../mobile-operation-snag-workspace';
import { RecordView } from '../../register-view';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  operationsEntitySchema,
  operationsPermissions,
} from '@business-os/core/operations';
import { operationsServices } from '../../service';
import { SiteForm } from '../../site-form';
import { text } from '../../../execution/presentation';
import {
  operationDefinitions,
  operationSourceEntity,
} from '@business-os/core/operations-command';
import { Panel, PremiumIcon } from '../../../premium-page';
import { loadOperationInspectionContext } from '../../operation-inspection-data';
import { loadOperationRequestContext } from '../../operation-request-data';
import { loadOperationHandoverContext } from '../../operation-handover-data';
import { loadOperationStructureContext } from '../../operation-structure-data';
import { operationStructureActionSchema } from '../../operation-structure-model';
import { loadOperationPlanContext } from '../../operation-plan-data';
export default async function OperationDetail({
  params,
}: {
  params: Promise<{ entity: string; id: string }>;
}) {
  const { entity, id } = await params,
    parsed = operationsEntitySchema.safeParse(entity);
  if (!parsed.success) notFound();
  const s = await operationsServices(operationsPermissions[parsed.data], true),
    result = await s.operations.search(parsed.data, { id }),
    row = result.rows[0];
  if (!row) notFound();
  const snagWorkspace =
    entity === 'project_snags' && text(row.project_id)
      ? await loadOperationSnagWorkspace(
          s.context.userId,
          s.context.organizationId,
          text(row.project_id),
        )
      : undefined;
  const inspectionWorkspace =
    entity === 'project_inspections' && text(row.project_id)
      ? await loadOperationInspectionContext(
          s.context.organizationId,
          text(row.project_id),
        )
      : undefined;
  const structureWorkspace =
    (entity === 'work_packages' ||
      entity === 'project_milestones' ||
      entity === 'project_tasks') &&
    text(row.project_id)
      ? {
          organizationId: s.context.organizationId,
          projectId: text(row.project_id),
          ...(await loadOperationStructureContext(
            s.context.organizationId,
            text(row.project_id),
            entity,
          )),
        }
      : undefined;
  const planWorkspace =
    (entity === 'execution_plans' || entity === 'execution_plan_revisions') &&
    text(row.project_id)
      ? {
          organizationId: s.context.organizationId,
          projectId: text(row.project_id),
          ...(await loadOperationPlanContext(
            s.context.organizationId,
            text(row.project_id),
          )),
        }
      : undefined;
  const handoverWorkspace =
    entity === 'handover_records' && text(row.project_id)
      ? {
          organizationId: s.context.organizationId,
          projectId: text(row.project_id),
          ...(await loadOperationHandoverContext(
            s.context.organizationId,
            text(row.project_id),
          )),
        }
      : undefined;
  const requestWorkspace =
    entity === 'material_issue_requests' && text(row.project_id)
      ? {
          organizationId: s.context.organizationId,
          projectId: text(row.project_id),
          ...(await loadOperationRequestContext(
            s.context.organizationId,
            text(row.project_id),
          )),
        }
      : undefined;
  const workOrderWorkspace =
    ['subcontractor_work_orders', 'work_measurements'].includes(entity) &&
    text(row.project_id)
      ? {
          organizationId: s.context.organizationId,
          projectId: text(row.project_id),
          ...(await loadOperationWorkOrderContext(
            s.context.organizationId,
            text(row.project_id),
          )),
        }
      : undefined;
  const actionLinks = Object.entries(operationDefinitions).filter(
    ([action, d]) =>
      operationSourceEntity(action) === entity &&
      !operationStructureActionSchema.safeParse(action).success &&
      entity !== 'project_snags' &&
      entity !== 'project_inspections' &&
      entity !== 'material_issue_requests' &&
      !['subcontractor_work_orders', 'work_measurements'].includes(entity) &&
      entity !== 'handover_records' &&
      entity !== 'execution_plans' &&
      entity !== 'execution_plan_revisions' &&
      (d.group === 'save' || d.fields.some((f) => f.key === 'id')) &&
      s.allowed(d.permission),
  );
  const documentKind =
    entity === 'inventory_transactions'
      ? row.kind === 'issue_to_site'
        ? 'material_issue'
        : 'inventory_movement'
      : entity === 'project_inspections' && row.approved_at
        ? 'inspection'
        : entity === 'handover_records' && row.status === 'approved'
          ? 'handover'
          : entity === 'subcontractor_work_orders' && row.status !== 'draft'
            ? 'work_order'
            : undefined;
  return (
    <RecordView
      entity={entity}
      row={row}
      requestWorkspace={requestWorkspace}
      workOrderWorkspace={workOrderWorkspace}
      handoverWorkspace={handoverWorkspace}
      planWorkspace={planWorkspace}
      structureWorkspace={structureWorkspace}
      inspectionWorkspace={inspectionWorkspace}
      snagWorkspace={snagWorkspace}
      actions={
        (documentKind ||
          actionLinks.length > 0 ||
          entity === 'execution_plans') && (
          <div className="bos-inline-actions">
            {documentKind && (
              <>
                <Link
                  className="bos-btn bos-btn-secondary"
                  href={`/dashboard/operations/documents/${documentKind}/${id}/preview`}
                >
                  <PremiumIcon name="file" size={16} />
                  Preview document
                </Link>
                <Link
                  className="bos-btn bos-btn-secondary"
                  href={`/dashboard/operations/documents/${documentKind}/${id}/pdf`}
                >
                  <PremiumIcon name="download" size={16} />
                  Download PDF
                </Link>
              </>
            )}
            <nav className="bos-inline-actions" aria-label="Record actions">
              {actionLinks.map(([action, d]) => (
                <Link
                  className="bos-btn bos-btn-secondary capitalize"
                  key={action}
                  href={`/dashboard/operations/command/${action}?id=${id}${row.project_id ? `&project=${text(row.project_id)}` : ''}`}
                >
                  {d.label}
                </Link>
              ))}
              {entity === 'execution_plans' && (
                <Link
                  className="bos-btn bos-btn-secondary"
                  href={`/dashboard/operations/execution_plan_revisions?project=${text(row.project_id)}`}
                >
                  Plan revisions
                </Link>
              )}
            </nav>
          </div>
        )
      }
    >
      {entity === 'project_tasks' &&
        s.allowed('task.manage') &&
        !['done', 'cancelled'].includes(text(row.status)) && (
          <Panel title="Update progress">
            <SiteForm
              kind="task"
              id={id}
              version={Number(row.version)}
              status={text(row.status)}
              progress={text(row.completion_percentage)}
            />
          </Panel>
        )}
    </RecordView>
  );
}
