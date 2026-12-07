import Link from 'next/link';
import { interiorWorkspaceData } from '../data';

export const dynamic = 'force-dynamic';

export default async function InteriorCutlistRecycleBinPage() {
  await interiorWorkspaceData();
  return (
    <main className="erp-page interior-boq-home">
      <section
        className="interior-boq-home-hero"
        aria-labelledby="recycle-bin-title"
      >
        <div className="interior-boq-home-home-link">
          <span aria-hidden="true">⌂</span>
          <Link href="/dashboard/execution/cutlist">Interior BOQ home</Link>
        </div>
        <p className="boq-register-eyebrow">Interior BOQ / Recycle bin</p>
        <h1 id="recycle-bin-title">Recycle Bin</h1>
        <p>
          Removed interior cutlists will appear here for review and restore.
        </p>
      </section>
      <section className="interior-boq-home-empty" aria-live="polite">
        No removed interior cutlists yet.
      </section>
    </main>
  );
}
