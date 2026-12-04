import type { ReactNode } from 'react';
import { FinanceRouteShell } from '../../route-shell';

export default function Layout({ children }: { children: ReactNode }) {
  return <FinanceRouteShell>{children}</FinanceRouteShell>;
}
