import type { CutlistPanel } from './interior-cutlist';
import type { MachiningOperation } from './manufacturing-rules';

export const machiningSurfaces = ['A', 'B', 'L1', 'L2', 'W1', 'W2'] as const;
type Surface = (typeof machiningSurfaces)[number];

export type MachiningPanel = Pick<
  CutlistPanel,
  | 'code'
  | 'length'
  | 'width'
  | 'thickness'
  | 'innerLaminate'
  | 'outerLaminate'
  | 'machining'
  | 'machiningReviewed'
>;

export function panelOperations(panel: MachiningPanel) {
  type OperationPrefix = 'M' | 'D' | 'S' | 'H' | 'P' | 'F';
  const counts: Record<OperationPrefix, number> = {
    M: 0,
    D: 0,
    S: 0,
    H: 0,
    P: 0,
    F: 0,
  };
  return (panel.machining ?? []).flatMap((op, index) => {
    if (op.type === 'groove') return [{ op, index, code: `G${++counts.F}` }];
    if (op.type !== 'drill') return [];
    const prefix: OperationPrefix = /dowel/i.test(op.operation)
      ? 'D'
      : /minifix/i.test(op.operation)
        ? 'M'
        : /hinge/i.test(op.operation)
          ? 'H'
          : /shelf.?pin/i.test(op.operation)
            ? 'P'
            : /screw|fitting/i.test(op.operation)
              ? 'S'
              : 'F';
    counts[prefix] += 1;
    return [{ op, index, code: `${prefix}${counts[prefix]}` }];
  });
}

export function prepareMachiningDraft(panel: CutlistPanel): CutlistPanel {
  const operations = panelOperations(panel);
  if (!operations.length) return panel;
  const side = /^WR-(LV|RV)$/.test(panel.code);
  const top = panel.code === 'WR-TOP';
  return {
    ...panel,
    machining: panel.machining.map((op, index) => {
      if (!operations.some((entry) => entry.index === index)) return op;
      if (side && (op.type === 'drill' || op.face === 'back')) {
        return { ...op, surface: 'A', face: 'inside' };
      }
      if (top && op.type === 'drill') {
        if (
          panel.fitMode === 'outer-to-outer' &&
          /minifix connector/i.test(op.operation)
        ) {
          return { ...op, surface: 'A', face: 'inside' };
        }
        return {
          ...op,
          surface: op.x < panel.length / 2 ? 'W1' : 'W2',
          face: 'edge',
          x: op.y,
          y: panel.thickness / 2,
        };
      }
      return op;
    }),
  };
}

export function surfaceName(panel: MachiningPanel, surface: Surface) {
  if (surface === 'A')
    return `Inside face (Face A) · ${panel.innerLaminate || 'unfinished'}`;
  if (surface === 'B')
    return `Outside face (Face B) · ${panel.outerLaminate || 'unfinished'}`;
  return surface === 'L1'
    ? 'Front long edge (L1) · thickness side'
    : surface === 'L2'
      ? 'Rear long edge (L2) · thickness side'
      : surface === 'W1'
        ? 'Left short edge (W1) · thickness side'
        : 'Right short edge (W2) · thickness side';
}

export function surfaceFrame(panel: MachiningPanel, surface: Surface) {
  switch (surface) {
    case 'A':
    case 'B':
      return {
        x: panel.length,
        y: panel.width,
        depth: panel.thickness,
        origin:
          surface === 'A'
            ? 'front-left corner (W1 × L1)'
            : 'rear-left corner (W1 × L2)',
        xLabel: 'Panel length',
        yLabel: 'Panel width',
      };
    case 'L1':
    case 'L2':
      return {
        x: panel.length,
        y: panel.thickness,
        depth: panel.width,
        origin: `outside face meets ${surfaceName(panel, surface)}`,
        xLabel: 'Panel length',
        yLabel: 'Panel thickness',
      };
    default:
      return {
        x: panel.width,
        y: panel.thickness,
        depth: panel.length,
        origin: `front edge meets ${surfaceName(panel, surface)}`,
        xLabel: 'Panel width',
        yLabel: 'Panel thickness',
      };
  }
}

export function validPosition(panel: MachiningPanel, op: MachiningOperation) {
  if (!op.surface || !op.depth) return false;
  const frame = surfaceFrame(panel, op.surface);
  if (
    ![op.x, op.y, op.depth].every(Number.isFinite) ||
    op.x < 0 ||
    op.y < 0 ||
    op.depth > frame.depth
  )
    return false;
  if (op.type === 'groove') {
    const half = (op.grooveWidth ?? 0) / 2;
    const alongY = op.grooveAxis === 'Y';
    return (
      half > 0 &&
      (op.length ?? 0) > 0 &&
      (alongY
        ? op.y + (op.length ?? 0) <= frame.y &&
          op.x >= half &&
          op.x + half <= frame.x
        : op.x + (op.length ?? 0) <= frame.x &&
          op.y >= half &&
          op.y + half <= frame.y)
    );
  }
  const radius = (op.diameter ?? 0) / 2;
  return (
    radius > 0 &&
    op.x >= radius &&
    op.y >= radius &&
    op.x + radius <= frame.x &&
    op.y + radius <= frame.y
  );
}

export function machiningNeedsReview(panel: MachiningPanel) {
  const operations = panelOperations(panel);
  return (
    operations.length > 0 &&
    (!panel.machiningReviewed ||
      operations.some(({ op }) => !validPosition(panel, op)))
  );
}

export function positionText(panel: MachiningPanel, op: MachiningOperation) {
  if (!op.surface) return 'Set entry face or edge';
  const size =
    op.type === 'groove'
      ? `Groove length ${op.length ?? '—'} mm · width ${op.grooveWidth ?? '—'} mm`
      : `Hole diameter ${op.diameter ?? '—'} mm`;
  const frame = surfaceFrame(panel, op.surface);
  const location =
    op.type === 'groove'
      ? `positioned ${op.x} mm along ${frame.xLabel.toLowerCase()} and ${op.y} mm in from the ${frame.yLabel.toLowerCase()} edge`
      : `hole centre ${op.x} mm along ${frame.xLabel.toLowerCase()} and ${op.y} mm in from the ${frame.yLabel.toLowerCase()} edge`;
  const axis =
    op.type === 'groove'
      ? ` · groove runs along panel ${op.grooveAxis === 'Y' ? 'width' : 'length'}`
      : '';
  return `${surfaceName(panel, op.surface)} · ${location} · ${size}${axis} · depth ${op.depth ?? '—'} mm · zero point: ${frame.origin}`;
}

export function resizeCutlistPanel(
  panel: CutlistPanel,
  field: 'length' | 'width' | 'quantity',
  value: number,
): CutlistPanel {
  if (!Number.isFinite(value)) return panel;
  const next = {
    ...panel,
    [field]:
      field === 'quantity'
        ? Math.max(1, Math.round(value))
        : Math.max(0.01, value),
  };
  if (field === 'quantity' || panel[field] === next[field]) return next;
  if (next.edgeBanding) {
    next.edgeBanding = { ...next.edgeBanding };
    for (const side of ['L1', 'L2', 'W1', 'W2'] as const) {
      const edge = next.edgeBanding[side];
      if (edge)
        next.edgeBanding[side] = {
          ...edge,
          dimension: side.startsWith('L') ? next.length : next.width,
        };
    }
  }
  return next;
}
