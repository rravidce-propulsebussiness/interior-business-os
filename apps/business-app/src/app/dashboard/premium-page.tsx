import Link from 'next/link';
import type { ReactNode } from 'react';
import './premium-page.css';

/*
 * Presentational building blocks for company workspace pages. They hold no
 * data access, state or permissions: pages keep their own queries and pass
 * plain values in. Hook-free, so server and client components can use them.
 */

const iconPaths = {
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4',
  zap: 'M13 2 4 14h7l-1 8 9-12h-7l1-8Z',
  work: 'M9 6V4h6v2M3 7h18v12H3zM3 12h18M10 12v2h4v-2',
  reports: 'M4 19V11M10 19V5M16 19v-9M22 19V2M2 22h20',
  box: 'M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8',
  tag: 'M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9zM7.5 7.5h.01',
  inbox: 'M3 13h5l2 3h4l2-3h5M5 5h14l2 8v6H3v-6z',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 6v6l4 2',
  alert:
    'M12 9v4M12 17h.01M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
  check: 'm4 12 5 5L20 6',
  checkCircle: 'M22 11.1V12a10 10 0 1 1-5.9-9.1M22 4 12 14l-3-3',
  calendar: 'M3 5h18v16H3zM7 2v6M17 2v6M3 10h18',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  users:
    'M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 20v-2a4 4 0 0 0-3-3.87M16 2.13a4 4 0 0 1 0 7.75',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  template: 'M4 4h16v6H4zM4 14h7v6H4zM15 14h5v6h-5z',
  file: 'M6 2h9l5 5v15H6zM15 2v6h5M9 13h7M9 17h5',
  plus: 'M12 5v14M5 12h14',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  back: 'M19 12H5M11 18l-6-6 6-6',
  chevron: 'm9 6 6 6-6 6',
  settings:
    'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  filter: 'M3 5h18l-7 8v6l-4 2v-8z',
  layers: 'm12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5',
  rupee: 'M6 4h12M6 9h12M14 20 7 13h2a4 4 0 0 0 0-9',
  store: 'M4 9h16l-1-5H5L4 9Zm0 0v11h16V9M9 20v-7h6v7',
  cart: 'M3 3h2l3 12h11l3-9H6M10 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2M19 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2',
  download: 'M12 3v12M7 10l5 5 5-5M4 21h16',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM17 17l5 5',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 16v-5M12 8h.01',
  refresh:
    'M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M3 21v-5h5',
  home: 'M3 10.5 12 3l9 7.5M5 9v12h14V9M9 21v-8h6v8',
  building:
    'M3 21h18M5 21V7l8-4v18M13 9h6v12M8 9v.01M8 12v.01M8 15v.01M16 12v.01M16 15v.01',
  calculator:
    'M6 2h12a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1ZM8 6h8v4H8zM8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01',
  sparkle:
    'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6',
} as const;

export type PremiumIconName = keyof typeof iconPaths;

export function PremiumIcon({
  name,
  size = 18,
}: {
  name: PremiumIconName;
  size?: number | undefined;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={iconPaths[name]} />
    </svg>
  );
}

export type PremiumTone =
  | 'orange'
  | 'burgundy'
  | 'green'
  | 'amber'
  | 'blue'
  | 'violet'
  | 'red'
  | 'neutral';

export function PremiumPage({
  children,
  narrow = false,
}: {
  children: ReactNode;
  narrow?: boolean | undefined;
}) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className={narrow ? 'bos-page bos-page-narrow' : 'bos-page'}
    >
      {children}
    </main>
  );
}

export type Crumb = { label: string; href?: string | undefined };

export function PageHeader({
  icon,
  eyebrow,
  title,
  description,
  crumbs,
  actions,
}: {
  icon?: PremiumIconName | undefined;
  eyebrow?: string | undefined;
  title: ReactNode;
  description?: ReactNode;
  crumbs?: Crumb[] | undefined;
  actions?: ReactNode;
}) {
  return (
    <>
      {crumbs && crumbs.length > 0 && (
        <nav aria-label="Breadcrumb" className="bos-crumbs">
          <ol>
            {crumbs.map((crumb, index) => (
              <li key={`${crumb.label}-${index}`}>
                {crumb.href ? (
                  <Link href={crumb.href}>{crumb.label}</Link>
                ) : (
                  <span aria-current="page">{crumb.label}</span>
                )}
              </li>
            ))}
          </ol>
        </nav>
      )}
      <header className="bos-header">
        <div className="bos-header-title">
          {icon && (
            <span className="bos-header-icon">
              <PremiumIcon name={icon} size={22} />
            </span>
          )}
          <div className="bos-header-text">
            {eyebrow && <span className="bos-eyebrow">{eyebrow}</span>}
            <h1>{title}</h1>
            {description && <p>{description}</p>}
          </div>
        </div>
        {actions && <div className="bos-header-actions">{actions}</div>}
      </header>
    </>
  );
}

export type SegmentItem = {
  href: string;
  label: string;
  current?: boolean | undefined;
  count?: number | undefined;
};

export function SegmentedNav({
  label,
  items,
  fit = true,
}: {
  label: string;
  items: SegmentItem[];
  fit?: boolean | undefined;
}) {
  return (
    <nav
      aria-label={label}
      className={fit ? 'bos-tabs bos-tabs-fit' : 'bos-tabs'}
    >
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className="bos-tab"
          aria-current={item.current ? 'page' : undefined}
        >
          {item.label}
          {item.count !== undefined && (
            <span className="bos-tab-count">{item.count}</span>
          )}
        </Link>
      ))}
    </nav>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="bos-stats">{children}</div>;
}

export function StatCard({
  icon,
  tone = 'orange',
  label,
  value,
  hint,
  href,
  current,
}: {
  icon: PremiumIconName;
  tone?: PremiumTone | undefined;
  label: string;
  value: ReactNode;
  hint?: string | undefined;
  href?: string | undefined;
  current?: boolean | undefined;
}) {
  const body = (
    <>
      <span className={`bos-icon-tile bos-tone-${tone}`}>
        <PremiumIcon name={icon} size={20} />
      </span>
      <div>
        <span className="bos-stat-label">{label}</span>
        <strong className="bos-stat-value">{value}</strong>
        {hint && <span className="bos-stat-hint">{hint}</span>}
      </div>
    </>
  );
  return href ? (
    <Link
      href={href}
      className="bos-stat"
      aria-current={current ? 'page' : undefined}
    >
      {body}
    </Link>
  ) : (
    <article className="bos-stat">{body}</article>
  );
}

export function Panel({
  title,
  description,
  actions,
  children,
  flush = false,
  labelledBy,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean | undefined;
  labelledBy?: string | undefined;
}) {
  return (
    <section className="bos-panel" aria-labelledby={labelledBy}>
      {(title || actions) && (
        <div className="bos-panel-head">
          <div>
            {title && <h2 id={labelledBy}>{title}</h2>}
            {description && <p>{description}</p>}
          </div>
          {actions}
        </div>
      )}
      <div className={flush ? 'bos-panel-flush' : 'bos-panel-body'}>
        {children}
      </div>
    </section>
  );
}

export function EmptyState({
  icon = 'inbox',
  title,
  description,
  action,
}: {
  icon?: PremiumIconName | undefined;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="bos-empty">
      <span className="bos-empty-icon">
        <PremiumIcon name={icon} size={24} />
      </span>
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}

export type PillTone =
  'success' | 'warning' | 'danger' | 'info' | 'brand' | 'neutral';

const toneByStatus: Record<string, PillTone> = {
  active: 'success',
  approved: 'success',
  completed: 'success',
  complete: 'success',
  done: 'success',
  delivered: 'success',
  sent: 'success',
  succeeded: 'success',
  success: 'success',
  read: 'neutral',
  won: 'success',
  paid: 'success',
  issued: 'success',
  open: 'info',
  running: 'info',
  processing: 'info',
  in_progress: 'info',
  recorded: 'info',
  pending: 'warning',
  scheduled: 'warning',
  queued: 'warning',
  paused: 'warning',
  draft: 'warning',
  unread: 'brand',
  retrying: 'warning',
  high: 'warning',
  failed: 'danger',
  error: 'danger',
  overdue: 'danger',
  cancelled: 'danger',
  canceled: 'danger',
  rejected: 'danger',
  lost: 'danger',
  escalated: 'danger',
  urgent: 'danger',
  dead: 'danger',
  archived: 'neutral',
  inactive: 'neutral',
};

/** Picks a pill tone for a stored status value; unknown values stay neutral. */
export function statusTone(value: unknown): PillTone {
  return toneByStatus[String(value ?? '').toLowerCase()] ?? 'neutral';
}

/** "lead_created" → "Lead created". Display only; stored values are unchanged. */
export function humanize(value: unknown): string {
  const text = String(value ?? '')
    .replace(/[_.]+/g, ' ')
    .trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

/**
 * Formats a stored timestamp for reading. Without the company timezone the
 * zone is printed, so a server-side default is never mistaken for local time.
 */
export function formatStamp(value: unknown, timeZone?: string): string {
  if (value === null || value === undefined || value === '') return '';
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
      timeZoneName: timeZone ? undefined : 'short',
    }).format(date);
  } catch {
    return String(value);
  }
}

/** "2026-12-03" → "3 Dec 2026". Calendar dates carry no time, so no zone shift. */
export function formatDay(
  value: string,
  options: Intl.DateTimeFormatOptions = {},
): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()))
    return value;
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...options,
    timeZone: 'UTC',
  }).format(date);
}

export function StatusPill({
  tone,
  children,
}: {
  tone: PillTone;
  children: ReactNode;
}) {
  return <span className={`bos-pill bos-pill-${tone}`}>{children}</span>;
}

export function Pager({
  label,
  summary,
  previousHref,
  nextHref,
}: {
  label: string;
  summary?: ReactNode;
  previousHref?: string | undefined;
  nextHref?: string | undefined;
}) {
  if (!previousHref && !nextHref && !summary) return null;
  return (
    <nav className="bos-pager" aria-label={label}>
      <span>{summary}</span>
      <div>
        {previousHref && (
          <Link
            className="bos-btn bos-btn-secondary bos-btn-sm"
            href={previousHref}
          >
            <PremiumIcon name="back" size={15} />
            Previous
          </Link>
        )}
        {nextHref && (
          <Link
            className="bos-btn bos-btn-secondary bos-btn-sm"
            href={nextHref}
          >
            Next
            <PremiumIcon name="arrow" size={15} />
          </Link>
        )}
      </div>
    </nav>
  );
}
