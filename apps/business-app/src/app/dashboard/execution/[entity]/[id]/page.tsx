import Link from 'next/link';
import type { ReactNode } from 'react';
import { notFound, redirect } from 'next/navigation';
import {
  executionEntitySchema,
  executionPermissions,
  type ExecutionEntity,
} from '@business-os/core/execution';
import { executionServices } from '../../service';
import { ExecutionForm } from '../../form';
import { configurationEntities, configurationPermission } from '../../forms';
import {
  label,
  procurementCrumbs,
  records,
  RecordTable,
  text,
  titles,
} from '../../presentation';
import { legacyBoqDestination } from '../../legacy-boq-routes';
import {
  PageHeader,
  Pager,
  Panel,
  PremiumIcon,
  StatusPill,
  formatDay,
  formatStamp,
  humanize,
  statusTone,
} from '../../../premium-page';

/** Names for the related-record links; unknown keys fall back to the field name. */
const sourceLabels: Record<string, string> = {
  material_id: 'Material',
  variant_id: 'Material variant',
  vendor_id: 'Vendor',
  requisition_id: 'Purchase requisition',
  rfq_id: 'Request for quotation',
  quote_id: 'Vendor quote',
  quote_item_id: 'Quoted item',
  rfq_item_id: 'Requested item',
  item_id: 'Requisition item',
  requisition_item_id: 'Requisition item',
  po_id: 'Purchase order',
  po_item_id: 'Ordered item',
};

/** Reads stored dates and timestamps; other values print as stored. */
function factValue(key: string, value: unknown) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value))
    return formatDay(value);
  if (key.endsWith('_at')) return formatStamp(value);
  return text(value);
}

export default async function ExecutionDetail({
  params,
  searchParams,
}: {
  params: Promise<{ entity: string; id: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { entity: raw, id } = await params,
    parsed = executionEntitySchema.safeParse(raw);
  if (!parsed.success) notFound();
  const entity = parsed.data;
  const legacyDestination = legacyBoqDestination(entity);
  if (legacyDestination) redirect(legacyDestination);
  const s = await executionServices(executionPermissions[entity], true),
    row = await s.execution.detail(entity, id),
    q = await searchParams,
    page = Math.max(1, Number(q.page) || 1);
  const childMap: Partial<Record<ExecutionEntity, [ExecutionEntity, string]>> =
    {
      material_categories: ['materials', 'category_id'],
      materials: ['material_variants', 'material_id'],
      material_variants: ['material_unit_conversions', 'variant_id'],
      vendors: ['vendor_contacts', 'vendor_id'],
      purchase_requisitions: ['purchase_requisition_items', 'requisition_id'],
      purchase_requisition_items: ['purchase_requisition_sources', 'item_id'],
      rfqs: ['rfq_items', 'rfq_id'],
      vendor_quotes: ['vendor_quote_items', 'quote_id'],
      purchase_orders: ['purchase_order_items', 'po_id'],
      goods_receipts: ['goods_receipt_items', 'receipt_id'],
    };
  const child = childMap[entity];
  const childData = child
    ? await s.execution.search(child[0], { [child[1]]: id }, page)
    : null;
  const links: Record<string, ExecutionEntity> = {
    material_id: 'materials',
    variant_id: 'material_variants',
    vendor_id: 'vendors',
    requisition_id: 'purchase_requisitions',
    rfq_id: 'rfqs',
    quote_id: 'vendor_quotes',
    quote_item_id: 'vendor_quote_items',
    rfq_item_id: 'rfq_items',
    item_id: 'purchase_requisition_items',
    requisition_item_id: 'purchase_requisition_items',
    po_id: 'purchase_orders',
    po_item_id: 'purchase_order_items',
  };
  const status = text(row.status);
  const documentPermission =
    entity === 'purchase_orders' && row.issued_at
      ? 'purchase_order.view_cost'
      : entity === 'goods_receipts'
        ? 'goods_receipt.view'
        : null;
  const recipients =
    entity === 'rfqs' && row.issued_at
      ? (await s.execution.search('rfq_vendors', { rfq_id: id })).rows
      : [];
  const version = Number(row.version);
  const action = (
    title: string,
    action: string,
    operation: string,
    permission: string,
    reason = false,
  ) =>
    s.allowed(permission) ? (
      <ExecutionForm
        key={operation}
        title={title}
        initial={
          action === 'estimate'
            ? { action, operation, input: { id, version } }
            : { action, operation, id, version }
        }
        fields={
          reason
            ? [
                {
                  key: action === 'estimate' ? 'reason' : 'reason',
                  label: 'Reason',
                  required: true,
                },
              ]
            : []
        }
      />
    ) : null;
  const comparison =
    entity === 'rfqs' && s.allowed('vendor_quote.view')
      ? await s.execution.comparison(id)
      : null;
  const costs =
    entity === 'purchase_orders' && s.allowed('purchase_order.view_cost')
      ? await s.execution.search('purchase_order_costs', { po_id: id })
      : null;
  const button = (href: string, children: ReactNode, primary = false) => (
    <Link
      key={href}
      className={`bos-btn ${primary ? 'bos-btn-primary' : 'bos-btn-secondary'}`}
      href={href}
    >
      {children}
    </Link>
  );

  // Workflow steps keep the original conditions; only their frame changed.
  const steps: ReactNode[] = [];
  if (entity === 'materials' && s.allowed('material.manage'))
    steps.push(
      button(
        '/dashboard/execution/material_variants/new',
        <>
          <PremiumIcon name="plus" size={16} />
          Add variant
        </>,
      ),
    );
  if (entity === 'material_variants') {
    if (s.allowed('material.manage'))
      steps.push(
        button(
          '/dashboard/execution/material_unit_conversions/new',
          <>
            <PremiumIcon name="plus" size={16} />
            Add explicit conversion
          </>,
        ),
      );
    if (s.allowed('material_cost.view'))
      steps.push(
        button(
          `/dashboard/execution/material_cost_revisions?variant_id=${id}`,
          <>
            <PremiumIcon name="history" size={16} />
            Cost history
          </>,
        ),
      );
  }
  if (entity === 'vendors' && s.allowed('vendor.manage'))
    steps.push(
      button(
        '/dashboard/execution/vendor_contacts/new',
        <>
          <PremiumIcon name="plus" size={16} />
          Add contact
        </>,
      ),
      button(
        '/dashboard/execution/vendor_materials/new',
        <>
          <PremiumIcon name="box" size={16} />
          Material mapping
        </>,
      ),
    );
  if (entity === 'purchase_requisitions') {
    if (status === 'draft')
      steps.push(
        action(
          'Submit requisition',
          'requisition_transition',
          'submit',
          'purchase_requisition.create',
        ),
      );
    if (status === 'submitted')
      steps.push(
        action(
          'Approve requisition',
          'requisition_transition',
          'approve',
          'purchase_requisition.approve',
        ),
      );
    if (status === 'approved' && s.allowed('rfq.create'))
      steps.push(
        button(
          `/dashboard/execution/rfqs/new?requisition=${id}`,
          <>
            <PremiumIcon name="plus" size={16} />
            Create RFQ
          </>,
          true,
        ),
      );
    if (status !== 'cancelled')
      steps.push(
        action(
          'Cancel requisition',
          'requisition_transition',
          'cancel',
          'purchase_requisition.create',
          true,
        ),
      );
  }
  if (entity === 'rfqs') {
    if (status === 'draft')
      steps.push(action('Issue RFQ', 'rfq_transition', 'issue', 'rfq.manage'));
    if (status === 'issued') {
      if (s.allowed('vendor_quote.manage'))
        steps.push(
          button(
            `/dashboard/execution/vendor_quotes/new?rfq=${id}`,
            <>
              <PremiumIcon name="plus" size={16} />
              Enter vendor quote
            </>,
            true,
          ),
        );
      steps.push(action('Close RFQ', 'rfq_transition', 'close', 'rfq.manage'));
    }
  }
  if (entity === 'vendor_quotes') {
    if (status === 'draft')
      steps.push(
        button(
          `/dashboard/execution/vendor_quotes/new?edit=${id}`,
          'Edit quote',
        ),
        action(
          'Record vendor quote',
          'quote_transition',
          'record',
          'vendor_quote.manage',
        ),
      );
    if (status === 'recorded' && s.allowed('purchase_order.create'))
      steps.push(
        button(
          `/dashboard/execution/purchase_orders/new?quote=${id}`,
          <>
            <PremiumIcon name="plus" size={16} />
            Create purchase order / split award
          </>,
          true,
        ),
      );
  }
  if (entity === 'purchase_orders') {
    if (status === 'draft')
      steps.push(
        action(
          'Issue purchase order',
          'po_transition',
          'issue',
          'purchase_order.issue',
        ),
      );
    if (
      ['issued', 'partially_received'].includes(status) &&
      s.allowed('goods_receipt.record')
    )
      steps.push(
        button(
          `/dashboard/execution/goods_receipts/new?po=${id}`,
          <>
            <PremiumIcon name="inbox" size={16} />
            Receive goods / services
          </>,
          true,
        ),
      );
    if (['draft', 'issued'].includes(status))
      steps.push(
        action(
          'Cancel purchase order',
          'po_transition',
          'cancel',
          'purchase_order.manage',
          true,
        ),
      );
    if (status === 'received')
      steps.push(
        action(
          'Close purchase order',
          'po_transition',
          'close',
          'purchase_order.manage',
          true,
        ),
      );
  }
  const visibleSteps = steps.filter(Boolean);

  const title = titles[entity] ?? humanize(entity);
  const heading = label(row);
  const listHref = `/dashboard/execution/${entity}`;
  const materialsArea = entity.startsWith('material');
  const facts = Object.entries(row).filter(
    ([key, value]) =>
      !key.endsWith('_id') &&
      ![
        'id',
        'organization_id',
        'request_hash',
        'idempotency_key',
        'created_by',
        'updated_at',
        'created_at',
        'status',
        'version',
      ].includes(key) &&
      (typeof value === 'string' || typeof value === 'number'),
  );
  const sources = Object.entries(links).filter(
    ([key, target]) =>
      key !== 'contract_id' &&
      row[key] &&
      s.allowed(executionPermissions[target]),
  );
  const contractScope = Boolean(row.contract_id) && s.allowed('estimate.view');
  const canEdit =
    (configurationEntities as readonly string[]).includes(entity) &&
    entity !== 'material_unit_conversions' &&
    s.allowed(configurationPermission(entity));
  const canRecordRate =
    entity === 'material_cost_revisions' && s.allowed('material_cost.manage');
  const documents = Boolean(
    documentPermission && s.allowed(documentPermission),
  );
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="erp-page bos-page bos-scope"
    >
      <PageHeader
        crumbs={
          materialsArea
            ? [
                { label: 'Dashboard', href: '/dashboard' },
                { label: 'BOQ & Estimating', href: '/dashboard/execution/boq' },
                { label: title, href: listHref },
                { label: heading },
              ]
            : procurementCrumbs(
                { label: title, href: listHref },
                { label: heading },
              )
        }
        icon={materialsArea ? 'box' : entity === 'vendors' ? 'store' : 'cart'}
        eyebrow={title}
        title={heading}
        description={
          status && (
            <span className="bos-header-meta">
              <StatusPill tone={statusTone(status)}>
                {humanize(status)}
              </StatusPill>
            </span>
          )
        }
        actions={
          <nav className="bos-inline-actions" aria-label="Record actions">
            {button(
              listHref,
              <>
                <PremiumIcon name="back" size={16} />
                {title}
              </>,
            )}
            {canEdit &&
              button(
                `/dashboard/execution/${entity}/new?edit=${id}`,
                <>
                  <PremiumIcon name="settings" size={16} />
                  Edit / deactivate
                </>,
                true,
              )}
            {canRecordRate &&
              button(
                `/dashboard/execution/${entity}/new?edit=${id}`,
                <>
                  <PremiumIcon name="plus" size={16} />
                  Record successor rate
                </>,
                true,
              )}
          </nav>
        }
      />
      {documents && (
        <nav className="bos-inline-actions" aria-label="Documents">
          {button(
            `/dashboard/execution/${entity}/${id}/preview`,
            <>
              <PremiumIcon name="file" size={16} />
              Document preview
            </>,
          )}
          {button(
            `/dashboard/execution/${entity}/${id}/pdf`,
            <>
              <PremiumIcon name="download" size={16} />
              Download PDF
            </>,
          )}
        </nav>
      )}
      {recipients.length > 0 && (
        <Panel
          title="RFQ documents"
          description="One request document per invited vendor."
        >
          <ul className="bos-link-list">
            {recipients.map((recipient) => (
              <li key={text(recipient.vendor_id)}>
                <Link
                  className="bos-link-chip"
                  href={`/dashboard/execution/rfqs/${id}/pdf?vendor=${text(recipient.vendor_id)}`}
                >
                  <PremiumIcon name="download" size={14} />
                  {text(
                    (recipient.vendor_snapshot as Record<string, unknown>)
                      ?.name,
                  )}{' '}
                  — Download RFQ PDF
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {costs?.rows.map((cost) => (
        <dl className="bos-metrics" key={text(cost.id)}>
          <div>
            <dt>Order total</dt>
            <dd>
              {text(cost.total)} {text(row.currency)}
            </dd>
          </div>
          <div>
            <dt>Tax</dt>
            <dd>{text(cost.tax_amount)}</dd>
          </div>
          <div>
            <dt>Freight</dt>
            <dd>{text(cost.freight)}</dd>
          </div>
        </dl>
      ))}
      <Panel title="Details" flush>
        {facts.length ? (
          <dl className="bos-facts">
            {facts.map(([key, value]) => (
              <div key={key}>
                <dt>{humanize(key)}</dt>
                <dd>{factValue(key, value) || '—'}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="bos-table-empty">No further details recorded.</p>
        )}
      </Panel>
      {(sources.length > 0 || contractScope) && (
        <nav className="bos-link-list" aria-label="Source records">
          {sources.map(([key, target]) => (
            <Link
              className="bos-link-chip"
              key={key}
              href={`/dashboard/execution/${target}/${text(row[key])}`}
            >
              <PremiumIcon name="arrow" size={14} />
              {sourceLabels[key] ?? humanize(key.replaceAll('_id', ''))}
            </Link>
          ))}
          {contractScope && (
            <Link
              className="bos-link-chip"
              href={`/dashboard/execution?contract=${text(row.contract_id)}&project=${text(row.project_id)}`}
            >
              <PremiumIcon name="arrow" size={14} />
              Contract scope
            </Link>
          )}
        </nav>
      )}
      {visibleSteps.length > 0 && (
        <Panel
          title="Next steps"
          description="Actions available for this record at its current status."
        >
          <div className="bos-workflow">{visibleSteps}</div>
        </Panel>
      )}
      {child && childData && (
        <Panel
          title={titles[child[0]] ?? humanize(child[0])}
          description={`${childData.total} records`}
          flush
        >
          <RecordTable
            rows={childData.rows}
            entity={child[0]}
            columns={[
              'coverage',
              'status',
              'cost_kind',
              'base_quantity',
              'planned_purchase_quantity',
              'quantity',
              'unit',
              'unit_price',
              'total',
              'received_quantity',
              'accepted_quantity',
              'rejected_quantity',
            ]}
          />
        </Panel>
      )}
      {child && childData && childData.total > 25 && (
        <Pager
          label={`${titles[child[0]] ?? humanize(child[0])} pages`}
          previousHref={page > 1 ? `?page=${page - 1}` : undefined}
          nextHref={
            page * 25 < childData.total ? `?page=${page + 1}` : undefined
          }
        />
      )}
      {comparison && (
        <Panel
          title="Vendor comparison"
          description="Recorded commercial terms. No ranking or automatic award."
        >
          <div className="bos-stack">
            {records(comparison.vendors).map((vendor) => (
              <article key={text(vendor.vendor_id)} className="bos-compare">
                <h3>
                  {text(vendor.vendor_name)}
                  <StatusPill tone={statusTone(vendor.response_status)}>
                    {humanize(vendor.response_status)}
                  </StatusPill>
                </h3>
                {records(vendor.quotes).map((quote) => (
                  <div className="bos-stack-sm" key={text(quote.id)}>
                    <Link
                      className="bos-row-title"
                      href={`/dashboard/execution/vendor_quotes/${text(quote.id)}`}
                    >
                      {text(quote.reference)}
                    </Link>
                    <p className="bos-help">
                      {text(quote.total)} {text(quote.currency)} · Freight{' '}
                      {text(quote.freight)} · Lead {text(quote.lead_time_days)}{' '}
                      days · Valid until {text(quote.valid_until)}
                      {quote.expired ? ' · Expired' : ''}
                    </p>
                    {text(quote.payment_terms) && (
                      <p className="bos-help">{text(quote.payment_terms)}</p>
                    )}
                    <RecordTable
                      rows={records(quote.items)}
                      entity="vendor_quote_items"
                      columns={[
                        'quantity',
                        'unit',
                        'unit_price',
                        'discount',
                        'tax_amount',
                        'minimum_order',
                        'lead_time_days',
                        'total',
                      ]}
                    />
                  </div>
                ))}
              </article>
            ))}
          </div>
        </Panel>
      )}
    </main>
  );
}
