import type { BoardLayout } from './board-optimizer';
import type { CutlistPanel } from './interior-cutlist';
import type { HardwareInstruction } from './manufacturing-rules';

export type FactoryLabel = {
  id: string;
  code: string;
  panel: string;
  dimensions: string;
  length: number;
  width: number;
  machiningReviewed: boolean;
  board: number;
  material: string;
  thickness: number;
  edge: string;
  edgeBanding?: CutlistPanel['edgeBanding'];
  fitMode?: CutlistPanel['fitMode'];
  construction?: CutlistPanel['construction'];
  grain: CutlistPanel['grain'];
  innerLaminate: string;
  innerLaminateThickness: number;
  outerLaminate: string;
  outerLaminateThickness: number;
  laminateApplication: CutlistPanel['laminateApplication'];
  matchLaminateSides: boolean;
  finish: string;
  machining: CutlistPanel['machining'];
  hardwareItems?: HardwareInstruction[];
};

export function buildFactoryLabels(
  layouts: readonly BoardLayout[],
): FactoryLabel[] {
  return layouts.flatMap((layout) =>
    layout.placements.map((placement) => ({
      id: placement.id,
      code: placement.code,
      panel: placement.label,
      dimensions: `${placement.panelLength} × ${placement.panelWidth} × ${placement.thickness} mm`,
      length: placement.panelLength,
      width: placement.panelWidth,
      machiningReviewed: placement.machiningReviewed,
      board: layout.board,
      material: placement.material,
      thickness: placement.thickness,
      edge: placement.edge,
      edgeBanding: placement.edgeBanding,
      fitMode: placement.fitMode,
      construction: placement.construction,
      grain: placement.grain,
      innerLaminate: placement.innerLaminate,
      innerLaminateThickness: placement.innerLaminateThickness,
      outerLaminate: placement.outerLaminate,
      outerLaminateThickness: placement.outerLaminateThickness,
      laminateApplication: placement.laminateApplication,
      matchLaminateSides: placement.matchLaminateSides,
      finish: placement.finish,
      machining: placement.machining,
      hardwareItems: placement.hardwareItems,
    })),
  );
}
