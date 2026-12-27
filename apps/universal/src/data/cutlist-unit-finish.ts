import type { UnitFinish } from '@business-os/cutlist-engine';
import type { WorkspaceData } from './workspace-types.ts';

function optionalBand(value: unknown, label: string) {
  if (value === undefined || (typeof value === 'string' && !value.trim()))
    return undefined;
  if (
    typeof value !== 'string' ||
    !/^\d+(?:\.\d{1,3})?$/.test(value.trim()) ||
    Number(value) > 10
  )
    throw new Error(`${label} must be between 0 and 10 mm.`);
  return Number(value);
}

export function cutlistUnitFinish(
  data: WorkspaceData,
  laminateShutters: boolean,
): UnitFinish {
  const edgeBandThickness = optionalBand(data.unitEdgeBand, 'Unit edge band');
  const finish: UnitFinish =
    edgeBandThickness === undefined ? {} : { edgeBandThickness };
  if (!laminateShutters) return finish;

  const shutterEdgeBandThickness = optionalBand(
    data.shutterEdgeBand,
    'Shutter edge band',
  );
  if (shutterEdgeBandThickness !== undefined)
    finish.shutterEdgeBandThickness = shutterEdgeBandThickness;
  for (const key of ['shutterLaminateIn', 'shutterLaminateOut'] as const) {
    const label = data[key];
    if (label === undefined || (typeof label === 'string' && !label.trim()))
      continue;
    if (typeof label !== 'string' || label.trim().length > 160)
      throw new Error('Enter a shutter laminate name up to 160 characters.');
    finish[key] = label.trim();
  }
  return finish;
}
