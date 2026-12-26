import type { CutlistPanel } from './interior-cutlist';

export type BoardSize = {
  key: string;
  label: string;
  length: number;
  width: number;
};
export type BoardPlacement = {
  id: string;
  sourcePanelId: string;
  panelLength: number;
  panelWidth: number;
  machiningReviewed: boolean;
  board: number;
  x: number;
  y: number;
  length: number;
  width: number;
  rotated: boolean;
  code: string;
  label: string;
  material: string;
  thickness: number;
  edge: string;
  edgeBanding: CutlistPanel['edgeBanding'];
  fitMode: CutlistPanel['fitMode'];
  hardwareItems: CutlistPanel['hardwareItems'];
  construction: CutlistPanel['construction'];
  grain: CutlistPanel['grain'];
  innerLaminate: string;
  innerLaminateThickness: number;
  outerLaminate: string;
  outerLaminateThickness: number;
  laminateApplication: 'pre-cut' | 'post-cut';
  matchLaminateSides: boolean;
  backingThickness: number;
  finish: string;
  machining: CutlistPanel['machining'];
};
export type BoardLayout = {
  board: number;
  placements: BoardPlacement[];
  usedArea: number;
  wasteArea: number;
  wastePercent: number;
  material: string;
  thickness: number;
  innerLaminate: string;
  innerLaminateThickness: number;
  outerLaminate: string;
  outerLaminateThickness: number;
  laminateApplication: 'pre-cut' | 'post-cut';
  matchLaminateSides: boolean;
  backingThickness: number;
  finish: string;
};

export const BOARD_SIZES: readonly BoardSize[] = [
  { key: '2440x1220', label: '8 × 4 ft board', length: 2440, width: 1220 },
  { key: '2440x1830', label: '8 × 6 ft board', length: 2440, width: 1830 },
  { key: '2750x1830', label: '9 × 6 ft board', length: 2750, width: 1830 },
];

type Shelf = { y: number; height: number; used: number };
type WorkingBoard = {
  shelves: Shelf[];
  placements: BoardPlacement[];
  groupKey: string;
};
const area = (length: number, width: number) => length * width;
const groupKey = (panel: CutlistPanel | BoardLayout) =>
  JSON.stringify([
    panel.material,
    panel.thickness,
    panel.innerLaminate,
    panel.innerLaminateThickness,
    panel.outerLaminate,
    panel.outerLaminateThickness,
    panel.laminateApplication,
    panel.matchLaminateSides,
    panel.backingThickness,
    panel.finish,
  ]);

function panelOrientations(panel: CutlistPanel, allowRotation: boolean) {
  const { length, width, grain } = panel;
  const canRotate = allowRotation && grain !== 'length';
  const canUseOriginal = grain !== 'width';
  return [
    ...(canUseOriginal ? [{ length, width, rotated: false }] : []),
    ...(!canRotate || (canUseOriginal && length === width)
      ? []
      : [{ length: width, width: length, rotated: true }]),
  ];
}

export function checkBoardFit(
  panels: readonly CutlistPanel[],
  board: BoardSize,
  trim: number,
) {
  const fits = (panel: CutlistPanel, sheet: BoardSize) =>
    panelOrientations(panel, true).some(
      ({ length, width }) =>
        length <= sheet.length - trim * 2 && width <= sheet.width - trim * 2,
    );
  const missing = panels.filter((panel) => !fits(panel, board));
  if (!missing.length) return;
  const alternative = BOARD_SIZES.find((sheet) =>
    panels.every((panel) => fits(panel, sheet)),
  );
  const codes = missing.slice(0, 5).map((panel) => panel.code);
  const extra =
    missing.length > 5 ? ' and ' + (missing.length - 5) + ' more' : '';
  const advice = alternative
    ? `Select the ${alternative.label} in Board optimization to fit all panels.`
    : 'No listed board fits all panels. Check trim, grain and panel dimensions.';
  throw Error('Unplaced panels: ' + codes.join(', ') + extra + '. ' + advice);
}

/** Rotation-aware largest-first nesting with trim and saw-kerf allowances. */
export function optimizeBoardLayout(
  panels: readonly CutlistPanel[],
  board: BoardSize,
  trim = 10,
  kerf = 3,
  allowRotation = true,
): BoardLayout[] {
  const usableLength = Math.max(0, board.length - trim * 2);
  const usableWidth = Math.max(0, board.width - trim * 2);
  const boards: WorkingBoard[] = [];
  const pieces = panels.flatMap((panel) =>
    Array.from({ length: Math.max(0, panel.quantity) }, (_, copy) => ({
      panel,
      copy,
      area: area(panel.length, panel.width),
    })),
  );
  pieces.sort((a, b) => b.area - a.area);
  const orientations = (panel: CutlistPanel) =>
    panelOrientations(panel, allowRotation);

  for (const piece of pieces) {
    const key = groupKey(piece.panel);
    let placed = false;
    for (
      let boardIndex = 0;
      boardIndex < boards.length && !placed;
      boardIndex += 1
    ) {
      const target = boards[boardIndex]!;
      if (target.groupKey !== key) continue;
      for (const shelf of target.shelves) {
        for (const orientation of orientations(piece.panel)) {
          if (
            orientation.length + shelf.used <= usableLength &&
            orientation.width <= shelf.height
          ) {
            target.placements.push({
              id: `${piece.panel.id}-${piece.copy}`,
              sourcePanelId: piece.panel.id,
              panelLength: piece.panel.length,
              panelWidth: piece.panel.width,
              machiningReviewed: piece.panel.machiningReviewed ?? false,
              board: boardIndex + 1,
              x: trim + shelf.used,
              y: trim + shelf.y,
              length: orientation.length,
              width: orientation.width,
              rotated: orientation.rotated,
              code: piece.panel.code,
              label: piece.panel.panel,
              material: piece.panel.material,
              thickness: piece.panel.thickness,
              edge: piece.panel.edge,
              edgeBanding: piece.panel.edgeBanding,
              fitMode: piece.panel.fitMode,
              hardwareItems: piece.panel.hardwareItems,
              construction: piece.panel.construction,
              grain: piece.panel.grain,
              innerLaminate: piece.panel.innerLaminate,
              innerLaminateThickness: piece.panel.innerLaminateThickness,
              outerLaminate: piece.panel.outerLaminate,
              outerLaminateThickness: piece.panel.outerLaminateThickness,
              laminateApplication: piece.panel.laminateApplication,
              matchLaminateSides: piece.panel.matchLaminateSides,
              backingThickness: piece.panel.backingThickness,
              finish: piece.panel.finish,
              machining: piece.panel.machining,
            });
            shelf.used += orientation.length + kerf;
            placed = true;
            break;
          }
        }
        if (placed) break;
      }
      if (placed) continue;
      const y = target.shelves.reduce(
        (max, shelf) => Math.max(max, shelf.y + shelf.height + kerf),
        0,
      );
      for (const orientation of orientations(piece.panel)) {
        if (
          orientation.length <= usableLength &&
          y + orientation.width <= usableWidth
        ) {
          target.shelves.push({
            y,
            height: orientation.width,
            used: orientation.length + kerf,
          });
          target.placements.push({
            id: `${piece.panel.id}-${piece.copy}`,
            sourcePanelId: piece.panel.id,
            panelLength: piece.panel.length,
            panelWidth: piece.panel.width,
            machiningReviewed: piece.panel.machiningReviewed ?? false,
            board: boardIndex + 1,
            x: trim,
            y: trim + y,
            length: orientation.length,
            width: orientation.width,
            rotated: orientation.rotated,
            code: piece.panel.code,
            label: piece.panel.panel,
            material: piece.panel.material,
            thickness: piece.panel.thickness,
            edge: piece.panel.edge,
            edgeBanding: piece.panel.edgeBanding,
            fitMode: piece.panel.fitMode,
            hardwareItems: piece.panel.hardwareItems,
            construction: piece.panel.construction,
            grain: piece.panel.grain,
            innerLaminate: piece.panel.innerLaminate,
            innerLaminateThickness: piece.panel.innerLaminateThickness,
            outerLaminate: piece.panel.outerLaminate,
            outerLaminateThickness: piece.panel.outerLaminateThickness,
            laminateApplication: piece.panel.laminateApplication,
            matchLaminateSides: piece.panel.matchLaminateSides,
            backingThickness: piece.panel.backingThickness,
            finish: piece.panel.finish,
            machining: piece.panel.machining,
          });
          placed = true;
          break;
        }
      }
    }
    if (!placed) {
      const created = orientations(piece.panel).find(
        (orientation) =>
          orientation.length <= usableLength &&
          orientation.width <= usableWidth,
      );
      if (!created) continue;
      const next: WorkingBoard = {
        shelves: [],
        placements: [],
        groupKey: key,
      };
      boards.push(next);
      next.shelves.push({
        y: 0,
        height: created.width,
        used: created.length + kerf,
      });
      next.placements.push({
        id: `${piece.panel.id}-${piece.copy}`,
        sourcePanelId: piece.panel.id,
        panelLength: piece.panel.length,
        panelWidth: piece.panel.width,
        machiningReviewed: piece.panel.machiningReviewed ?? false,
        board: boards.length,
        x: trim,
        y: trim,
        length: created.length,
        width: created.width,
        rotated: created.rotated,
        code: piece.panel.code,
        label: piece.panel.panel,
        material: piece.panel.material,
        thickness: piece.panel.thickness,
        edge: piece.panel.edge,
        edgeBanding: piece.panel.edgeBanding,
        fitMode: piece.panel.fitMode,
        hardwareItems: piece.panel.hardwareItems,
        construction: piece.panel.construction,
        grain: piece.panel.grain,
        innerLaminate: piece.panel.innerLaminate,
        innerLaminateThickness: piece.panel.innerLaminateThickness,
        outerLaminate: piece.panel.outerLaminate,
        outerLaminateThickness: piece.panel.outerLaminateThickness,
        laminateApplication: piece.panel.laminateApplication,
        matchLaminateSides: piece.panel.matchLaminateSides,
        backingThickness: piece.panel.backingThickness,
        finish: piece.panel.finish,
        machining: piece.panel.machining,
      });
    }
  }

  const boardArea = area(board.length, board.width);
  return boards.map((entry, index) => {
    const usedArea = entry.placements.reduce(
      (sum, placement) => sum + area(placement.length, placement.width),
      0,
    );
    const wasteArea = Math.max(0, boardArea - usedArea);
    return {
      board: index + 1,
      placements: entry.placements,
      usedArea,
      wasteArea,
      wastePercent: boardArea ? (wasteArea / boardArea) * 100 : 0,
      material: entry.placements[0]?.material ?? 'Unassigned',
      thickness: entry.placements[0]?.thickness ?? 0,
      innerLaminate: entry.placements[0]?.innerLaminate ?? '',
      innerLaminateThickness: entry.placements[0]?.innerLaminateThickness ?? 0,
      outerLaminate: entry.placements[0]?.outerLaminate ?? '',
      outerLaminateThickness: entry.placements[0]?.outerLaminateThickness ?? 0,
      laminateApplication:
        entry.placements[0]?.laminateApplication ?? 'pre-cut',
      matchLaminateSides: entry.placements[0]?.matchLaminateSides ?? false,
      backingThickness: entry.placements[0]?.backingThickness ?? 0,
      finish: entry.placements[0]?.finish ?? '',
    };
  });
}

export function boardOrder(layouts: readonly BoardLayout[]) {
  const groups = new Map<
    string,
    { stock: BoardLayout; sheets: number; pieces: number }
  >();
  for (const layout of layouts) {
    const key = groupKey(layout);
    const group = groups.get(key) ?? { stock: layout, sheets: 0, pieces: 0 };
    group.sheets++;
    group.pieces += layout.placements.length;
    groups.set(key, group);
  }
  return Array.from(groups.values());
}
