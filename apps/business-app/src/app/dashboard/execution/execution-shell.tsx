'use client';
import { usePathname } from 'next/navigation';
import type { ComponentProps } from 'react';
import { OwnerShell } from '../owner-shell';
export function ExecutionShell(
  props: Omit<ComponentProps<typeof OwnerShell>, 'currentHref'>,
) {
  const path = usePathname();
  const currentHref = path.startsWith('/dashboard/execution/cutlist')
    ? '/dashboard/execution/cutlist'
    : path.startsWith('/dashboard/execution/boq/pricing')
      ? '/dashboard/execution/boq/pricing'
      : path.startsWith('/dashboard/execution/boq')
        ? '/dashboard/execution/boq'
        : path;
  return <OwnerShell {...props} currentHref={currentHref} />;
}
