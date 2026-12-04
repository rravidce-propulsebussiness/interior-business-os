import Link from 'next/link';
import { catalogPage } from '../catalog/access';
import { ConfigForm } from '../catalog/forms';
import { RateStatus } from './rate-status';
import {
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
export default async function PricingPage() {
  const { catalog, org, canManagePrice, canCost } = await catalogPage(true);
  return (
    <PremiumPage>
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Catalog', href: '/dashboard/catalog' },
          { label: 'Pricing' },
        ]}
        icon="tag"
        title="Pricing"
        description="Price books, selling rates and their revision history."
      />
      <StatGrid>
        <StatCard
          icon="layers"
          tone="burgundy"
          label="Price books"
          value={catalog.books.length}
          hint="Branch and company books"
        />
        <StatCard
          icon="tag"
          label="Rates"
          value={catalog.rates.length}
          hint="Including closed revisions"
        />
        <StatCard
          icon="checkCircle"
          tone="green"
          label="Open rates"
          value={catalog.rates.filter((r) => !r.valid_until).length}
          hint="No end date set"
        />
      </StatGrid>
      <section className="bos-feature" aria-labelledby="construction-rates">
        <span className="bos-icon-tile bos-tone-orange">
          <PremiumIcon name="building" size={20} />
        </span>
        <div>
          <span className="bos-eyebrow">Construction estimates</span>
          <h2 id="construction-rates">Material &amp; brand pricing by sq ft</h2>
          <p>
            Configure choices for steel, bricks, cement mix ratios, painting and
            other materials. Set your company&apos;s rate per sq ft of built-up
            area; authorized quotation users can select the materials and
            generate a rate-verified construction line.
          </p>
        </div>
        <Link
          href="/dashboard/pricing/construction"
          className="bos-btn bos-btn-primary"
        >
          Configure construction rates
          <PremiumIcon name="arrow" size={16} />
        </Link>
      </section>
      <Panel
        title="Price books"
        description="Selected book → branch default → organization default → item default rate. Only one active default per branch and currency is permitted."
      >
        <div className="bos-stack-sm">
          {!catalog.books.length && (
            <p className="bos-help">
              No price books configured. Item default rates can still be used.
            </p>
          )}
          {catalog.books.map((b) => (
            <details key={b.id}>
              <summary>
                <span className="bos-summary-line">
                  <span>
                    {b.name} · {b.currency}
                  </span>
                  <StatusPill tone={statusTone(b.status)}>
                    {humanize(b.status)}
                  </StatusPill>
                  {b.is_default ? (
                    <StatusPill tone="brand">Default</StatusPill>
                  ) : null}
                </span>
              </summary>
              {canManagePrice && (
                <ConfigForm
                  entity="price_books"
                  catalog={catalog}
                  org={org}
                  record={b}
                  title="Save price book"
                />
              )}
            </details>
          ))}
          {canManagePrice && (
            <details className="bos-add">
              <summary>
                <PremiumIcon name="plus" size={16} />
                Add price book
              </summary>
              <ConfigForm
                entity="price_books"
                catalog={catalog}
                org={org}
                title="Create price book"
              />
            </details>
          )}
        </div>
      </Panel>
      <Panel
        title="Rate history"
        description="Revising an open rate closes its window and creates a new revision. Existing calculation snapshots remain unchanged. Times are ISO timestamps; end dates are exclusive."
      >
        <div className="bos-stack-sm">
          {!catalog.rates.length && <p className="bos-help">No rates yet.</p>}
          {catalog.rates.map((r) => (
            <details key={r.id}>
              <summary>
                <span className="bos-summary-line">
                  <span>
                    {catalog.items.find((i) => i.id === r.item_id)?.name} ·{' '}
                    {r.base_rate} {r.currency} · {r.valid_from} →{' '}
                    {r.valid_until ?? 'open'}
                  </span>
                  <StatusPill tone={statusTone(r.status)}>
                    {humanize(r.status)}
                  </StatusPill>
                </span>
              </summary>
              <p>
                Book:{' '}
                {catalog.books.find((b) => b.id === r.price_book_id)?.name ??
                  'Item default'}{' '}
                · Minimum: {r.minimum_rate ?? 'none'}
              </p>
              {canCost && (
                <p>
                  Internal estimated cost rate:{' '}
                  {catalog.costs.find((c) => c.rate_id === r.id)
                    ?.estimated_cost_rate ?? 'Not configured'}
                </p>
              )}
              {canManagePrice && (
                <RateStatus
                  org={org}
                  id={r.id}
                  version={r.version}
                  status={r.status}
                />
              )}
              {canManagePrice && !r.valid_until && (
                <ConfigForm
                  entity="price_book_items"
                  catalog={catalog}
                  org={org}
                  record={{
                    ...r,
                    id: undefined,
                    version: 1,
                    valid_from: '',
                    valid_until: null,
                  }}
                  replace={{ id: r.id, version: r.version }}
                  title="Create replacement rate"
                />
              )}
            </details>
          ))}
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
                title="Create rate"
              />
            </details>
          )}
        </div>
      </Panel>
    </PremiumPage>
  );
}
