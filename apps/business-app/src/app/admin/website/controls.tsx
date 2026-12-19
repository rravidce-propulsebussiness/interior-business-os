'use client';

import type { ComponentProps } from 'react';
import { WebsitePlatformControls as SharedControls } from '@business-os/ui/platform-website-controls';
import { savePlatformWebsite } from './actions';
import { OsIcon } from '../dashboard-shell';

type Props = Omit<ComponentProps<typeof SharedControls>, 'saveAction' | 'Icon'>;

export function WebsitePlatformControls(props: Props) {
  return (
    <SharedControls {...props} saveAction={savePlatformWebsite} Icon={OsIcon} />
  );
}
