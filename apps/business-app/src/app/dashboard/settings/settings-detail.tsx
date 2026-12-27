import Link from 'next/link';
type Tab =
  | 'company'
  | 'branding'
  | 'invoice'
  | 'documents'
  | 'payments'
  | 'team'
  | 'preferences';
export const tabs: { id: Tab; label: string; icon: string }[] = [
  { id: 'company', label: 'Company Details', icon: '▣' },
  { id: 'branding', label: 'Branding', icon: '◈' },
  { id: 'invoice', label: 'Invoice & GST', icon: '▤' },
  { id: 'documents', label: 'Documents', icon: '▧' },
  { id: 'payments', label: 'Workflow', icon: '♧' },
  { id: 'team', label: 'Team & Access', icon: '♙' },
  { id: 'preferences', label: 'Preferences', icon: '⚙' },
];
export function Header({
  icon,
  title,
  detail,
  extra,
}: {
  icon: string;
  title: string;
  detail: string;
  extra?: React.ReactNode;
}) {
  return (
    <div className="us-card-heading">
      <span className="us-card-icon">{icon}</span>
      <div>
        <h2>{title}</h2>
        <p>{detail}</p>
      </div>
      {extra && <div className="us-extra">{extra}</div>}
    </div>
  );
}
function Cards({ items }: { items: { label: string; href: string }[] }) {
  return (
    <div className="us-link-cards">
      {items.map((i) => (
        <Link key={i.href} href={i.href}>
          <span>{i.label}</span>
          <b aria-hidden="true">→</b>
        </Link>
      ))}
    </div>
  );
}

export function SettingsHeading({ tab }: { tab: Tab }) {
  return (
    <div className="ush-detail-heading">
      <Link
        href="/dashboard/settings"
        className="ush-back"
        aria-label="Back to all settings"
      >
        ← <span>All Settings</span>
      </Link>
      <div className="ush-detail-current">
        <span>Settings</span>
        <span aria-hidden="true">›</span>
        <strong>{tabs.find((item) => item.id === tab)?.label}</strong>
      </div>
    </div>
  );
}
export function SettingsDetail({
  tab,
  preferences,
}: {
  tab: 'team' | 'documents' | 'preferences';
  preferences?: {
    currency: string | null;
    timeZone: string | null;
    status: string | null;
    connected: boolean;
  };
}) {
  return (
    <>
      {tab === 'documents' && (
        <section className="us-card us-wide">
          <Header
            icon="▧"
            title="Documents & Records"
            detail="Secure company documents remain in their existing modules."
          />
          <Cards
            items={[
              {
                label: 'Quotation PDFs and approvals',
                href: '/dashboard/quotations',
              },
              {
                label: 'Invoices and purchase bills',
                href: '/dashboard/finance',
              },
              {
                label: 'Project plans, contracts and attachments',
                href: '/dashboard/projects',
              },
            ]}
          />
          <p className="us-info">
            No duplicate document store or permission bypass is created in
            Settings.
          </p>
        </section>
      )}
      {tab === 'team' && (
        <section className="us-card us-wide">
          <Header
            icon="♙"
            title="Team & Access"
            detail="Manage employees, roles and permissions."
          />
          <Cards
            items={[
              {
                label: 'Manage team and invitations',
                href: '/dashboard/company/team',
              },
            ]}
          />
        </section>
      )}
      {tab === 'preferences' && preferences && (
        <section className="us-card us-wide">
          <Header
            icon="⚙"
            title="Workspace Preferences"
            detail="Your current company defaults."
          />
          <div className="us-grid">
            <div className="us-field">
              <span>Currency</span>
              <div className="us-readonly">{preferences.currency}</div>
            </div>
            <div className="us-field">
              <span>Time zone</span>
              <div className="us-readonly">{preferences.timeZone}</div>
            </div>
            <div className="us-field">
              <span>Workspace status</span>
              <div className="us-readonly">{preferences.status}</div>
            </div>
            <div className="us-field">
              <span>ProPulse connection</span>
              <div className="us-readonly">
                {preferences.connected ? 'Connected' : 'Not connected'}
              </div>
            </div>
          </div>
          <Cards
            items={[
              {
                label: 'Automation settings',
                href: '/dashboard/automations/settings',
              },
              { label: 'Website studio', href: '/dashboard/website' },
            ]}
          />
        </section>
      )}
    </>
  );
}
