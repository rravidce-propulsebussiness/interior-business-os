import Link from 'next/link';
import { pageServices } from '@business-os/auth/server';
import { catalogPage } from './access';
import { ConfigForm } from './forms';
import {
  EmptyState,
  PageHeader,
  Panel,
  PremiumIcon,
  PremiumPage,
  StatCard,
  StatGrid,
  StatusPill,
  humanize,
  statusTone,
} from '../premium-page';
export default async function CatalogPage() {
  const { catalog, org, canManage, canPrice } = await catalogPage();
  const { repository } = await pageServices(),
    industries = await repository.industries();
  return (
    <PremiumPage>
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Catalog' },
        ]}
        icon="box"
        title="Catalog"
        description="Finished-work items, categories and the units used to measure them."
        actions={
          canPrice && (
            <Link
              className="bos-btn bos-btn-secondary"
              href="/dashboard/pricing"
            >
              <PremiumIcon name="tag" size={16} />
              Pricing
            </Link>
          )
        }
      />
      <StatGrid>
        <StatCard
          icon="box"
          label="Items"
          value={catalog.items.length}
          hint="Finished-work items"
        />
        <StatCard
          icon="layers"
          tone="burgundy"
          label="Categories"
          value={catalog.categories.length}
          hint="Item groups"
        />
        <StatCard
          icon="reports"
          tone="blue"
          label="Units"
          value={catalog.units.length}
          hint="Pricing units"
        />
        <StatCard
          icon="calculator"
          tone="green"
          label="Measurement methods"
          value={catalog.methods.length}
          hint="Predefined calculations"
        />
      </StatGrid>
      <Panel
        title="Items"
        description={`${catalog.items.length} finished-work items`}
      >
        {!catalog.items.length ? (
          <EmptyState
            icon="box"
            title="No items yet"
            description="No items yet. Create your first finished-work item."
          />
        ) : (
          <ul className="bos-card-grid">
            {catalog.items.map((i) => (
              <li key={i.id} className="bos-item-card">
                <span className="bos-icon-tile bos-icon-sm bos-tone-orange">
                  <PremiumIcon name="box" size={17} />
                </span>
                <div>
                  <Link
                    className="bos-row-title"
                    href={'/dashboard/catalog/' + i.id}
                  >
                    {i.name}
                  </Link>
                  <div className="bos-row-meta">
                    <span>{i.key}</span>
                    <span>{i.unit_key}</span>
                  </div>
                </div>
                <StatusPill tone={statusTone(i.status)}>
                  {humanize(i.status)}
                </StatusPill>
              </li>
            ))}
          </ul>
        )}
        {canManage && (
          <details className="bos-add">
            <summary>
              <PremiumIcon name="plus" size={16} />
              Add item
            </summary>
            <ConfigForm
              entity="catalog_items"
              catalog={catalog}
              org={org}
              industries={industries}
              title="Create item"
            />
          </details>
        )}
      </Panel>
      <Panel
        title="Categories"
        description={`${catalog.categories.length} categories`}
      >
        <div className="bos-stack-sm">
          {!catalog.categories.length && (
            <p className="bos-help">No categories configured.</p>
          )}
          {catalog.categories.map((c) => (
            <details key={c.id}>
              <summary>
                <span className="bos-summary-line">
                  <span>
                    {c.name}
                    {c.parent_id
                      ? ' / ' +
                        catalog.categories.find((p) => p.id === c.parent_id)
                          ?.name
                      : ''}
                  </span>
                  <StatusPill tone={statusTone(c.status)}>
                    {humanize(c.status)}
                  </StatusPill>
                </span>
              </summary>
              {canManage && (
                <ConfigForm
                  entity="catalog_categories"
                  catalog={catalog}
                  org={org}
                  record={c}
                  industries={industries}
                  title="Save category"
                />
              )}
            </details>
          ))}
          {canManage && (
            <details className="bos-add">
              <summary>
                <PremiumIcon name="plus" size={16} />
                Add category
              </summary>
              <ConfigForm
                entity="catalog_categories"
                catalog={catalog}
                org={org}
                industries={industries}
                title="Create category"
              />
            </details>
          )}
        </div>
      </Panel>
      <details>
        <summary>Units and measurement methods</summary>
        <div className="bos-stack-sm">
          <p className="bos-help">
            Reference methods are safe predefined calculations. Dimensions use
            the unit system shown in each label.
          </p>
          <div className="bos-grid-2">
            <ul className="bos-ref-list">
              {catalog.units.map((u) => (
                <li key={u.key}>
                  <code>{u.key}</code>
                  <span>{u.label}</span>
                </li>
              ))}
            </ul>
            <ul className="bos-ref-list">
              {catalog.methods.map((m) => (
                <li key={m.key}>
                  <span>{m.label}</span>
                  <code>{m.fields.join(' × ') || '1'}</code>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </details>
    </PremiumPage>
  );
}
