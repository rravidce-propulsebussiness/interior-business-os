import type { ComponentProps } from 'react';
import { ClientAccess } from '../customers/[id]/client-access';

export type ProjectClientAccessData = ComponentProps<typeof ClientAccess>;

export function ProjectClientAccessView({
  data,
}: {
  data: ProjectClientAccessData | null;
}) {
  return data ? <ClientAccess {...data} /> : null;
}
