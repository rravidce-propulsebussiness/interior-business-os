import type { ReactNode } from 'react';
import { OperationsRouteShell } from '../route-shell';

export default function Layout({ children }: { children: ReactNode }) {
  return <OperationsRouteShell>{children}</OperationsRouteShell>;
}
