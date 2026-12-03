import type { ReactNode } from 'react';

// The overview owns its full-width company shell. Every deeper Operations
// route adds the shared company shell in its own layout (route-shell.tsx), so
// existing forms and tables keep their established frame inside it.
export default function OperationsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
