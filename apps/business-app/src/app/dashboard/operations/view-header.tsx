import type { ReactNode } from 'react';
import { PageHeader, type PremiumIconName } from '../premium-page';

/** Header shared by the project-scoped Operations views. */
export function OperationsHeader({
  project,
  icon,
  title,
  description,
  actions,
  parent,
}: {
  project?: string | undefined;
  icon: PremiumIconName;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  parent?: { label: string; href: string };
}) {
  return (
    <PageHeader
      crumbs={[
        { label: 'Dashboard', href: '/dashboard' },
        parent ?? {
          label: 'Project execution',
          href: `/dashboard/operations${project ? `?project=${project}` : ''}`,
        },
        { label: title },
      ]}
      icon={icon}
      eyebrow="Project execution"
      title={title}
      description={description}
      actions={actions}
    />
  );
}
