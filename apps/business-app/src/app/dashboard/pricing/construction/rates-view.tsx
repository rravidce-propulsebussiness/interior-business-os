import Link from 'next/link';
import type { ConstructionRate } from '@business-os/database/construction-rates';
import { ConstructionRatesManager } from './rates-manager';
import { PremiumIcon, PremiumPage } from '../../premium-page';

export function RatesView({
  rates,
  canManagePrice,
}: {
  rates: ConstructionRate[];
  canManagePrice: boolean;
}) {
  return (
    <PremiumPage>
      <div className="bos-header">
        <nav aria-label="Breadcrumb" className="bos-crumbs">
          <ol>
            <li>
              <Link href="/dashboard/pricing">Pricing</Link>
            </li>
            <li>
              <span aria-current="page">Construction material rates</span>
            </li>
          </ol>
        </nav>
        <Link
          href="/dashboard/quotations"
          className="bos-btn bos-btn-ghost bos-btn-sm"
        >
          Open quotations
          <PremiumIcon name="arrow" size={15} />
        </Link>
      </div>
      <ConstructionRatesManager rates={rates} canManage={canManagePrice} />
      <section className="bos-feature" aria-labelledby="package-studio">
        <span className="bos-icon-tile bos-tone-orange">
          <PremiumIcon name="layers" size={20} />
        </span>
        <div>
          <h2 id="package-studio">Construction packages</h2>
          <p>
            All package editing and PDF previews now live in one Package Studio.
          </p>
        </div>
        <Link
          href="/dashboard/quotations/packages"
          className="bos-btn bos-btn-primary"
        >
          Open Package Studio
          <PremiumIcon name="arrow" size={16} />
        </Link>
      </section>
    </PremiumPage>
  );
}
