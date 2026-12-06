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
  let holes = 0;
  let dowels = 0;
  let grooves = 0;
  return (panel.machining ?? []).flatMap((op, index) => {
    if (op.type === 'groove') return [{ op, index, code: `G${++grooves}` }];
    if (op.type === 'drill' && /dowel/i.test(op.operation)) {
      return [{ op, index, code: `D${++dowels}` }];
    }
    if (op.type === 'drill' && /minifix/i.test(op.operation)) {
      return [{ op, index, code: `M${++holes}` }];
    }
    return [];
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
    return `Inside broad face (A) · ${panel.innerLaminate || 'unfinished'}`;
  if (surface === 'B')
    return `Outside broad face (B) · ${panel.outerLaminate || 'unfinished'}`;
  return `Edge ${surface} · thickness side`;
}

export function surfaceFrame(panel: MachiningPanel, surface: Surface) {
  switch (surface) {
    case 'A':
    case 'B':
      return {
        x: panel.length,
        y: panel.width,
        depth: panel.thickness,
        origin: surface === 'A' ? 'W1 × L1' : 'W1 × L2',
        xLabel: 'Panel length',
        yLabel: 'Panel width',
      };
    case 'L1':
    case 'L2':
      return {
        x: panel.length,
        y: panel.thickness,
        depth: panel.width,
        origin: `W1 × face B on ${surface}`,
        xLabel: 'Panel length',
        yLabel: 'Panel thickness',
      };
    default:
      return {
        x: panel.width,
        y: panel.thickness,
        depth: panel.length,
        origin: `L1 × face B on ${surface}`,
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
      ? `L ${op.length ?? '—'} · W ${op.grooveWidth ?? '—'}`
      : `Ø ${op.diameter ?? '—'}`;
  const frame = surfaceFrame(panel, op.surface);
  const axis =
    op.type === 'groove'
      ? ` · along panel ${op.grooveAxis === 'Y' ? 'width' : 'length'}`
      : '';
  return `${op.surface} · ${frame.xLabel} ${op.x} mm · ${frame.yLabel} ${op.y} mm · ${size}${axis} · depth ${op.depth ?? '—'} mm · origin: ${frame.origin}`;
}

export function resizeCutlistPanel(
  panel: CutlistPanel,
  field: 'length' | 'width' | 'quantity',
  value: number,
): CutlistPanel {
  if (!Number.isFinite(value)) return panel;
  const next = { ...panel, [field]: field === 'quantity' ? Math.max(1, Math.round(value)) : Math.max(0.01, value) };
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
  return { ...next, machiningReviewed: false };
}
