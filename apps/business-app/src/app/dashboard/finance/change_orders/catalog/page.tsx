import Link from 'next/link';
import { commercialSearchResultSchema } from '@business-os/core/commercial';
import { createQuotationRepository } from '@business-os/database/quotations';
import { financeServices } from '../../service';
import { text } from '../../presentation';
import { CatalogChangeForm } from '../../catalog-change-form';
import {
  EmptyState,
  PageHeader,
  Panel,
  PremiumIcon,
} from '../../../premium-page';
export default async function CatalogChange({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const q = await searchParams,
    s = await financeServices('change_order.create', true);
  await s.authorization.requirePermission(s.org, 'catalog.view', {
    moduleKey: 'catalog',
  });
  await s.authorization.requireEntitlement(s.org, 'pricing');
  const crumbs = [
    { label: 'Finance', href: '/dashboard/finance' },
    { label: 'Change orders', href: '/dashboard/finance/change_orders' },
    { label: 'Catalog-backed change order' },
  ];
  if (!q.contract_id)
    return (
      <main id="main-content" tabIndex={-1} className="bos-page bos-scope">
        <PageHeader
          crumbs={crumbs}
          icon="layers"
          eyebrow="Change orders"
          title="Catalog-backed change order"
        />
        <div className="bos-panel">
          <EmptyState
            icon="file"
            title="No contract selected"
            description="A catalog-backed change order is added to one accepted contract."
            action={
              <Link
                className="bos-btn bos-btn-primary"
                href="/dashboard/finance/contracts"
              >
                <PremiumIcon name="arrow" size={16} />
                Choose a contract first
              </Link>
            }
          />
        </div>
      </main>
    );
  const contract = await s.finance.detail('contracts', q.contract_id),
    page = Math.max(1, Number(q.page) || 1),
    items = commercialSearchResultSchema.parse(
      await createQuotationRepository(s.client).search(
        s.org,
        'catalog_items',
        q.q ?? '',
        page,
        'active',
      ),
    );
  const scope = await s.finance.scope(q.contract_id);
  const catalog = q.item
    ? await s.finance.configuration(q.contract_id, q.item)
    : null;
  return (
    <main id="main-content" tabIndex={-1} className="bos-page bos-scope">
      <PageHeader
        crumbs={crumbs}
        icon="layers"
        eyebrow="Change orders"
        title="Catalog-backed change order"
        description={`${text(contract, 'contract_number')} / Original accepted prices remain unchanged.`}
      />
      <Panel
        title="Catalog items"
        description="Search active catalog items, then choose one to configure."
      >
        <div className="bos-stack-sm">
          <form className="bos-toolbar">
            <input type="hidden" name="contract_id" value={q.contract_id} />
            <label className="bos-field">
              Catalog item
              <input name="q" defaultValue={q.q} />
            </label>
            <button className="bos-btn bos-btn-secondary">
              <PremiumIcon name="search" size={16} />
              Search
            </button>
          </form>
          {items.rows.length ? (
            <ul className="bos-link-list">
              {items.rows.map((i) => (
                <li key={i.id}>
                  <Link
                    className="bos-link-chip"
                    aria-current={q.item === i.id ? 'true' : undefined}
                    href={`?contract_id=${q.contract_id}&item=${i.id}`}
                  >
                    <PremiumIcon name="box" size={15} />
                    {i.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="bos-help">No active catalog items match.</p>
          )}
          {page * 25 < items.total && (
            <Link
              className="bos-btn bos-btn-secondary bos-btn-sm"
              href={`?contract_id=${q.contract_id}&q=${encodeURIComponent(q.q ?? '')}&page=${page + 1}`}
            >
              Next items
            </Link>
          )}
        </div>
      </Panel>
      {catalog && (
        <CatalogChangeForm
          org={s.org}
          contractId={q.contract_id}
          currency={text(contract, 'currency')}
          branch={text(contract, 'branch_id') || null}
          catalog={catalog}
          scope={scope
            .filter((r) => !r.already_changed)
            .map((r) => ({
              id: text(r, 'id'),
              name: text(r, 'name'),
              amount: text(r, 'contracted_amount'),
            }))}
        />
      )}
    </main>
  );
}
