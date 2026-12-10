import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
// Per-request CSP nonces require dynamic HTML, including login and error shells.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Your business workspace | Business OS',
  description:
    'An isolated workspace for your organization and its enabled modules.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Business OS',
    statusBarStyle: 'default',
  },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:block focus:p-4"
        >
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
