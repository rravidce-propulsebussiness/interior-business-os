'use client';

import type { ComponentProps } from 'react';
import { BrochurePlatformControls as SharedControls } from '@business-os/ui/platform-brochure-controls';
import { saveBrochurePlatform } from './actions';

type Props = Omit<ComponentProps<typeof SharedControls>, 'saveAction'>;

export function BrochurePlatformControls(props: Props) {
  return <SharedControls {...props} saveAction={saveBrochurePlatform} />;
}
