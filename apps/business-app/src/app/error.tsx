'use client';
import Link from 'next/link';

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
      <main
        id="main-content"
        className="mx-auto flex min-h-[70vh] max-w-xl flex-col items-center justify-center gap-5 px-6 text-center"
      >
        <h1 className="text-2xl font-semibold">Connection interrupted</h1>
        <p className="text-sm leading-6">
          This page did not finish loading. Your account is still protected.
          Reload the page to request a fresh copy.
        </p>
        <button
          type="button"
          className="rounded-xl bg-sky-500 px-6 py-3 font-semibold text-slate-950"
          onClick={() => window.location.reload()}
        >
          Reload page
        </button>
      </main>
    );
  }
  // Retrying the same React segment may reuse an incomplete Flight stream
  // after a Hostinger deployment. Request fresh document HTML instead.
  // The opaque Next.js digest helps support match a server exception to logs;
  // do not expose a production error message or stack trace.
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto min-h-screen max-w-3xl px-6 py-20"
    >
      <h1 className="text-3xl font-semibold">Unable to load this page</h1>
      <p role="alert" className="my-6">
        Please try again. If your sign-in session expired, sign in again to
        reopen your business workspace.
      </p>
      {error.digest && (
        <p className="mb-5 break-all text-sm text-muted-foreground">
          Error reference: <code>{error.digest}</code>
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className="rounded-xl bg-sky-500 px-6 py-3 font-semibold text-slate-950"
          onClick={() => window.location.reload()}
        >
          Try again
        </button>
        <Link
          href="/login"
          className="rounded-xl border border-slate-300 px-6 py-3 font-semibold"
        >
          Sign in again
        </Link>
      </div>
    </main>
  );
}
