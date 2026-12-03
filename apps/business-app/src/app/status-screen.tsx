import type { ReactNode } from 'react';
import './status-screen.css';

/*
 * Full-page status screen (error, not found, loading) in the ProPulse look.
 * Plain markup with no data access, so client error boundaries can use it.
 * No product name is shown: public company websites use these screens too.
 */
const icons = {
  alert:
    'M12 9v4M12 17h.01M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
  compass:
    'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM16.2 7.8l-2.1 6.3-6.3 2.1 2.1-6.3z',
  refresh:
    'M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M3 21v-5h5',
} as const;

export function StatusScreen({
  icon,
  eyebrow,
  title,
  message,
  messageRole,
  busy = false,
  children,
}: {
  icon?: keyof typeof icons;
  eyebrow?: string;
  title: string;
  message: ReactNode;
  messageRole?: 'alert' | 'status';
  busy?: boolean;
  children?: ReactNode;
}) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      aria-busy={busy || undefined}
      className="status-screen"
    >
      <section className="status-card">
        {busy ? (
          <span className="status-spinner" aria-hidden="true" />
        ) : (
          icon && (
            <span className="status-mark" aria-hidden="true">
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d={icons[icon]} />
              </svg>
            </span>
          )
        )}
        {eyebrow && <p className="status-eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        <p role={messageRole} className="status-message">
          {message}
        </p>
        {children}
      </section>
    </main>
  );
}
