'use client';
import Link from 'next/link';
import { StatusScreen } from './status-screen';

export default function ErrorPage({
  error,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // #412 is React's "Connection closed" from an incomplete Flight stream.
  // A fresh HTML navigation is safer than repeatedly retrying that stream.
  const interrupted =
    error.message.includes('Connection closed') ||
    error.message.includes('error #412');
  if (interrupted) {
    return (
      <StatusScreen
        icon="refresh"
        eyebrow="Connection"
        title="Connection interrupted"
        message="This page did not finish loading. Your account is still protected. Reload the page to request a fresh copy."
      >
        <div className="status-actions">
          <button
            type="button"
            className="status-primary"
            onClick={() => window.location.reload()}
          >
            Reload page
          </button>
        </div>
      </StatusScreen>
    );
  }
  // Retrying the same React segment may reuse an incomplete Flight stream
  // after a Hostinger deployment. Request fresh document HTML instead.
  // The opaque Next.js digest helps support match a server exception to logs;
  // do not expose a production error message or stack trace.
  return (
    <StatusScreen
      icon="alert"
      eyebrow="Something went wrong"
      title="Unable to load this page"
      messageRole="alert"
      message="Please try again. If your sign-in session expired, sign in again to reopen your business workspace."
    >
      {error.digest && (
        <p className="status-reference">
          Error reference: <code>{error.digest}</code>
        </p>
      )}
      <div className="status-actions">
        <button
          type="button"
          className="status-primary"
          onClick={() => window.location.reload()}
        >
          Try again
        </button>
        <Link href="/login" className="status-secondary">
          Sign in again
        </Link>
      </div>
    </StatusScreen>
  );
}
