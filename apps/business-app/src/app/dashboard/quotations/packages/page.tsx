import { loadPackageLibrary } from './workspace-data';
import { QuotationStudioFrame } from '../studio-frame';
import { PackageLibrary } from './package-library';

export const dynamic = 'force-dynamic';

/** Packages are tenant-owned templates. A Customized Quote is a quote mode,
 * never a global template or a separate package record. */
export default async function QuotationPackagesPage() {
  const { companyName, accountEmail, props } = await loadPackageLibrary();
  return (
    <QuotationStudioFrame companyName={companyName} accountEmail={accountEmail}>
      <PackageLibrary {...props} />
    </QuotationStudioFrame>
  );
}
