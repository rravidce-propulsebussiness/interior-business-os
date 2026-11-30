import type { BoardLayout } from './board-optimizer';
import type { CutlistPanel } from './interior-cutlist';

export type FactoryLabel = {
  id: string;
  code: string;
  panel: string;
  dimensions: string;
  board: number;
  material: string;
  thickness: number;
  edge: string;
  grain: CutlistPanel['grain'];
  innerLaminate: string;
  innerLaminateThickness: number;
  outerLaminate: string;
  outerLaminateThickness: number;
  laminateApplication: CutlistPanel['laminateApplication'];
  matchLaminateSides: boolean;
  finish: string;
  machining: CutlistPanel['machining'];
};

export function buildFactoryLabels(
  layouts: readonly BoardLayout[],
): FactoryLabel[] {
  return layouts.flatMap((layout) =>
    layout.placements.map((placement) => ({
      id: placement.id,
      code: placement.code,
      panel: placement.label,
      dimensions: `${placement.length} × ${placement.width} × ${placement.thickness} mm`,
      board: layout.board,
      material: placement.material,
      thickness: placement.thickness,
      edge: placement.edge,
      grain: placement.grain,
      innerLaminate: placement.innerLaminate,
      innerLaminateThickness: placement.innerLaminateThickness,
      outerLaminate: placement.outerLaminate,
      outerLaminateThickness: placement.outerLaminateThickness,
      laminateApplication: placement.laminateApplication,
      matchLaminateSides: placement.matchLaminateSides,
      finish: placement.finish,
      machining: placement.machining,
    })),
  );
}
