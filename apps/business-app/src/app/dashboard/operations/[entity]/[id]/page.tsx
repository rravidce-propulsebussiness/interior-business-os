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
import {
  EmptyState,
  PageHeader,
  Panel,
  PremiumIcon,
  StatusPill,
  humanize,
  statusTone,
} from '../../../premium-page';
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
  const fields = [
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
  const actionLinks = Object.entries(operationDefinitions).filter(
    ([action, d]) =>
      operationSourceEntity(action) === entity &&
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
  const projectQuery = row.project_id ? `?project=${text(row.project_id)}` : '';
  const heading =
    text(
      row.title ||
        row.name ||
        row.number ||
        row.plan_number ||
        row.request_number,
    ) || 'Execution record';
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
      {(documentKind ||
        actionLinks.length > 0 ||
        entity === 'execution_plans' ||
        (entity === 'project_inspections' &&
          ['failed', 'requires_rework'].includes(text(row.status)) &&
          s.allowed('inspection.create'))) && (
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
            {entity === 'project_inspections' &&
              ['failed', 'requires_rework'].includes(text(row.status)) &&
              s.allowed('inspection.create') && (
                <Link
                  className="bos-btn bos-btn-secondary"
                  href={`/dashboard/operations/command/inspection_create?project=${text(row.project_id)}&predecessor=${id}`}
                >
                  Reinspect
                </Link>
              )}
          </nav>
        </div>
      )}
      <Panel title="Details" flush>
        {facts.length ? (
          <dl className="bos-facts">
            {facts.map((k) => (
              <div key={k}>
                <dt>{humanize(k)}</dt>
                <dd>{text(row[k])}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <EmptyState icon="file" title="No details recorded yet." />
        )}
      </Panel>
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
    </section>
  );
}
