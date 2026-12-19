import Link from 'next/link';
import { headers } from 'next/headers';
import { offlineOperations } from '../../../../../lib/mobile-form';
import { notFound } from 'next/navigation';
import {
  operationDefinitions,
  operationSourceEntity,
} from '@business-os/core/operations-command';
import { operationsServices } from '../../service';
import { OperationForm } from '../../command-form';
import { record, records, text } from '../../../execution/presentation';
import { OperationsHeader } from '../../view-header';
import { Panel, PremiumIcon } from '../../../premium-page';
export default async function CommandPage({
  params,
  searchParams,
}: {
  params: Promise<{ action: string }>;
  searchParams: Promise<{
    id?: string;
    project?: string;
    plan?: string;
    predecessor?: string;
  }>;
}) {
  const { action } = await params,
    q = await searchParams,
    definition = operationDefinitions[action];
  if (!definition) notFound();
  const s = await operationsServices(definition.permission, true);
  let initial: Record<string, unknown> = {
    ...(q.project ? { project_id: q.project } : {}),
    ...(q.plan ? { plan_id: q.plan } : {}),
    ...(q.predecessor ? { predecessor_id: q.predecessor } : {}),
    weight: '1',
    source_type: 'manual',
    scope_state: 'in_execution',
    priority: 'normal',
  };
  if (q.id) {
    const result = await s.operations.search(operationSourceEntity(action), {
        id: q.id,
      }),
      row = result.rows[0];
    if (!row) notFound();
    initial = { ...initial, ...row };
    if (action.startsWith('inspection_') || action.startsWith('handover_'))
      initial.results = records(row.checklist).map((item) => ({
        key: item.key,
        result: item.result,
        note: item.note,
      }));
    if (action === 'request_approve') {
      const all = [];
      for (let page = 1; page <= 4; page++) {
        const r = await s.operations.search(
          'material_issue_request_items',
          { request_id: q.id },
          page,
        );
        all.push(...r.rows);
        if (page * 25 >= r.total) break;
      }
      initial.items = all.map((item) => ({
        id: item.id,
        approved_quantity: item.approved_quantity ?? item.quantity,
      }));
    }
    if (definition.group === 'snag' && definition.operation === 'transition')
      initial.status = definition.fields.find((f) => f.key === 'status')
        ?.options?.[0];
  }
  if (definition.fields.some((f) => f.key === 'id') && !q.id) notFound();
  const project = text(initial.project_id) || q.project;
  const choices: Record<string, { id: string; label: string }[]> = {};
  if (
    (await headers()).get('x-business-snapshot') === 'android' &&
    s.allowed('execution.view') &&
    offlineOperations.some((op) => op === action)
  ) {
    const names = new Set<string>();
    for (const field of definition.fields) {
      if (field.reference) names.add(field.reference);
      for (const child of field.children ?? [])
        if (child.reference) names.add(child.reference);
    }
    await Promise.all(
      Array.from(names, async (name) => {
        try {
          const list = await s.operations.options(name, project, '', 1);
          choices[name] = list.rows;
        } catch {
          // A lookup failure must not prevent reopening a saved form.
        }
      }),
    );
  }
  return (
    <section className="bos-stack">
      <OperationsHeader
        project={project}
        icon={
          definition.fields.some((f) => f.key === 'id') ? 'settings' : 'plus'
        }
        title={definition.label}
        description="Fields marked * are required."
        actions={
          <Link
            className="bos-btn bos-btn-secondary"
            href={`/dashboard/operations${project ? `?project=${project}` : ''}`}
          >
            <PremiumIcon name="back" size={16} />
            Project execution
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
      <OperationForm
        action={action}
        initial={record(initial)}
        choices={choices}
        project={project}
      />
    </section>
  );
}
