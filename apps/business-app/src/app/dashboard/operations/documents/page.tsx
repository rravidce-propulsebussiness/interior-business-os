import Link from 'next/link';
import { operationsServices } from '../service';
import { ProjectRequired } from '../project-required';
import { OperationsHeader } from '../view-header';
import { Panel, PremiumIcon, humanize } from '../../premium-page';
export default async function Documents({
  searchParams,
}: {
  searchParams: Promise<{ project?: string }>;
}) {
  const { project } = await searchParams,
    s = await operationsServices('execution.view', true);
  if (!project) return <ProjectRequired view="Project documents" />;
  const reports = [
    ['consumption', 'Material consumption', 'inventory.view'],
    ['snag', 'Snag / punch list', 'snag.view'],
    ['completion', 'Internal completion review', 'execution.view'],
  ] as const;
  const locations = s.allowed('inventory.view')
    ? await s.operations.options('inventory_locations', project)
    : { rows: [] };
  const materials = s.allowed('inventory.view')
    ? await s.operations.options('material_variants', project)
    : { rows: [] };
  return (
    <section className="bos-stack">
      <OperationsHeader
        project={project}
        icon="file"
        title="Project documents"
        description="Download project reports as PDF."
      />
      <Panel
        title="Project reports"
        description="Generated from the latest recorded data."
      >
        <nav className="bos-link-list" aria-label="Project reports">
          {reports
            .filter(([, , permission]) => s.allowed(permission))
            .map(([kind, label]) => (
              <Link
                key={kind}
                className="bos-link-chip"
                href={`/dashboard/operations/documents/${kind}/${project}/pdf`}
              >
                <PremiumIcon name="download" size={14} />
                {label} PDF
              </Link>
            ))}
        </nav>
      </Panel>
      {s.allowed('inventory.view') && (
        <Panel
          title="Inventory movement report"
          description="Filter stock movements, then download them as PDF."
        >
          <form
            action={`/dashboard/operations/documents/movement_report/${project}/pdf`}
            className="bos-form-grid"
          >
            <label className="bos-field">
              Location
              <select name="location_id">
                <option value="">All locations</option>
                {locations.rows.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="bos-field">
              Material
              <select name="variant_id">
                <option value="">All materials</option>
                {materials.rows.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="bos-field">
              From
              <input type="date" name="from" />
            </label>
            <label className="bos-field">
              Until
              <input type="date" name="until" />
            </label>
            <label className="bos-field">
              Movement
              <select name="kind">
                <option value="">All movements</option>
                {[
                  'purchase_receipt',
                  'transfer',
                  'issue_to_site',
                  'return_from_site',
                  'consumption',
                  'scrap',
                  'damage',
                  'adjustment',
                  'count',
                  'reversal',
                ].map((k) => (
                  <option key={k} value={k}>
                    {k.replaceAll('_', ' ')}
                  </option>
                ))}
              </select>
            </label>
            <button className="bos-btn bos-btn-primary" type="submit">
              <PremiumIcon name="download" size={16} />
              Download movement PDF
            </button>
          </form>
        </Panel>
      )}
      <Panel
        title="Record documents"
        description="Issue slips, inspection reports, work orders and handovers are available from their finalized record. Historical records preserve their approved or issued data."
      >
        <nav className="bos-link-list" aria-label="Record lists">
          {[
            'execution_estimate_revisions',
            'purchase_orders',
            'goods_receipts',
          ].map((e) => (
            <Link
              className="bos-link-chip"
              key={e}
              href={`/dashboard/execution/${e}?project=${project}`}
            >
              <PremiumIcon name="arrow" size={14} />
              {humanize(e)}
            </Link>
          ))}
        </nav>
      </Panel>
    </section>
  );
}
