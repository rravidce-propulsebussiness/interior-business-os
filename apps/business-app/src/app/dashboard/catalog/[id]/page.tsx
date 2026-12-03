import Link from 'next/link';
import { notFound } from 'next/navigation';
import { pageServices } from '@business-os/auth/server';
import { catalogPage } from '../access';
import { ConfigForm } from '../forms';
import { PricePreview } from '../preview';
import {
  PageHeader,
  Panel,
  PremiumIcon,
  PremiumPage,
  StatusPill,
  humanize,
  statusTone,
} from '../../premium-page';
export default async function ItemPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params,
    { catalog, org, canManage, canPrice, canManagePrice, canCost } =
      await catalogPage();
  const item = catalog.items.find((i) => i.id === id);
  if (!item) notFound();
  const { repository } = await pageServices(),
    industries = await repository.industries();
  return (
    <PremiumPage>
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Catalog', href: '/dashboard/catalog' },
          { label: item.name },
        ]}
        icon="box"
        eyebrow="Catalog item"
        title={item.name}
        description={[item.key, item.unit_key, item.method_key]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <>
            <StatusPill tone={statusTone(item.status)}>
              {humanize(item.status)}
            </StatusPill>
            {canPrice && (
              <Link
                className="bos-btn bos-btn-secondary"
                href="/dashboard/pricing"
              >
                <PremiumIcon name="tag" size={16} />
                Price books and rate revisions
              </Link>
            )}
          </>
        }
      />
      <details>
        <summary>Item settings</summary>
        {canManage ? (
          <ConfigForm
            entity="catalog_items"
            catalog={catalog}
            org={org}
            record={item}
            industries={industries}
            title="Save item"
          />
        ) : (
          <p>
            {item.description} · {item.unit_key} · {item.method_key}
          </p>
        )}
      </details>
      <Panel
        title="Questions and options"
        description="Questions, options and display conditions for this item."
      >
        <div className="bos-stack-sm">
          {!catalog.attributes.some((a) => a.item_id === id) && (
            <p className="bos-help">No questions configured.</p>
          )}
          {catalog.attributes
            .filter((a) => a.item_id === id)
            .sort((a, b) => a.sort_order - b.sort_order)
            .map((a) => (
              <details key={a.id}>
                <summary>
                  <span className="bos-summary-line">
                    <span>{a.label}</span>
                    <span className="bos-muted">{humanize(a.input_type)}</span>
                    <StatusPill tone={statusTone(a.status)}>
                      {humanize(a.status)}
                    </StatusPill>
                  </span>
                </summary>
                {canManage && (
                  <ConfigForm
                    entity="catalog_item_attributes"
                    catalog={catalog}
                    org={org}
                    itemId={id}
                    record={a}
                    title="Save question"
                  />
                )}
                {catalog.options
                  .filter((o) => o.attribute_id === a.id)
                  .map((o) => (
                    <details key={o.id}>
                      <summary>
                        <span className="bos-summary-line">
                          <span>{o.label}</span>
                          <StatusPill tone={statusTone(o.status)}>
                            {humanize(o.status)}
                          </StatusPill>
                        </span>
                      </summary>
                      {canManage && (
                        <ConfigForm
                          entity="catalog_attribute_options"
                          catalog={catalog}
                          org={org}
                          itemId={id}
                          record={o}
                          title="Save option"
                        />
                      )}
                    </details>
                  ))}
                {canManage &&
                  ['select', 'multi_select'].includes(a.input_type) && (
                    <details className="bos-add">
                      <summary>
                        <PremiumIcon name="plus" size={16} />
                        Add option
                      </summary>
                      <ConfigForm
                        entity="catalog_attribute_options"
                        catalog={catalog}
                        org={org}
                        itemId={id}
                        record={{ attribute_id: a.id }}
                        title="Create option"
                      />
                    </details>
                  )}
              </details>
            ))}
          {canManage && (
            <details className="bos-add">
              <summary>
                <PremiumIcon name="plus" size={16} />
                Add question
              </summary>
              <ConfigForm
                entity="catalog_item_attributes"
                catalog={catalog}
                org={org}
                itemId={id}
                title="Create question"
              />
            </details>
          )}
        </div>
      </Panel>
      {canPrice && (
        <Panel
          title="Selling rates and modifiers"
          description="Rates, internal costs and modifiers for this item."
        >
          <div className="bos-stack-sm">
            <ul className="bos-ref-list">
              {catalog.rates
                .filter((r) => r.item_id === id)
                .map((r) => (
                  <li key={r.id}>
                    <span>
                      <strong>
                        {r.base_rate} {r.currency}
                      </strong>{' '}
                      / {item.unit_key} · minimum {r.minimum_rate ?? 'none'} ·{' '}
                      {r.valid_from} → {r.valid_until ?? 'open'}
                    </span>
                    <StatusPill tone={statusTone(r.status)}>
                      {humanize(r.status)}
                    </StatusPill>
                  </li>
                ))}
            </ul>
            {canManagePrice && (
              <details className="bos-add">
                <summary>
                  <PremiumIcon name="plus" size={16} />
                  Add rate
                </summary>
                <ConfigForm
                  entity="price_book_items"
                  catalog={catalog}
                  org={org}
                  itemId={id}
                  title="Create rate"
                />
              </details>
            )}
            {canManagePrice && canCost && (
              <details className="bos-add">
                <summary>
                  <PremiumIcon name="plus" size={16} />
                  Add internal estimated cost
                </summary>
                <ConfigForm
                  entity="pricing_costs"
                  catalog={{
                    ...catalog,
                    rates: catalog.rates.filter((r) => r.item_id === id),
                  }}
                  org={org}
                  canCost
                  title="Save internal cost"
                />
              </details>
            )}
            {catalog.modifiers
              .filter((m) => m.item_id === id)
              .map((m) => (
                <details key={m.id}>
                  <summary>
                    <span className="bos-summary-line">
                      <span>
                        {m.label}: {m.value} ({m.kind})
                      </span>
                      <StatusPill tone={statusTone(m.status)}>
                        {humanize(m.status)}
                      </StatusPill>
                    </span>
                  </summary>
                  {canManagePrice && (
                    <ConfigForm
                      entity="pricing_modifiers"
                      catalog={catalog}
                      org={org}
                      itemId={id}
                      record={m}
                      title="Save modifier"
                    />
                  )}
                </details>
              ))}
            {canManagePrice && (
              <details className="bos-add">
                <summary>
                  <PremiumIcon name="plus" size={16} />
                  Add modifier
                </summary>
                <ConfigForm
                  entity="pricing_modifiers"
                  catalog={catalog}
                  org={org}
                  itemId={id}
                  title="Create modifier"
                />
              </details>
            )}
          </div>
        </Panel>
      )}
      {canPrice && <PricePreview catalog={catalog} org={org} itemId={id} />}
    </PremiumPage>
  );
}
