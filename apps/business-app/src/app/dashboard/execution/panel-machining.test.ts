import { describe, expect, it } from 'vitest';
import { optimizeBoardLayout } from './board-optimizer';
import { buildFactoryLabels } from './factory-labels';
import { CUTLIST_ITEMS, cutlistPanels } from './interior-cutlist';
import { interiorPanelSchema } from './interior-project-schema';
import {
  machiningNeedsReview,
  panelOperations,
  positionText,
  prepareMachiningDraft,
  resizeCutlistPanel,
  validPosition,
} from './panel-machining';

const wardrobe = CUTLIST_ITEMS.find(({ key }) => key === 'wardrobe')!;
const size = { width: 1200, height: 2100, depth: 450 };

describe('factory machining review', () => {
  it('proposes white-side drilling for both wardrobe verticals and flags it for review', () => {
    const rows = cutlistPanels(wardrobe, size, 1, {
      includeMachining: true,
      panelFitMode: 'outer-to-outer',
    });
    for (const code of ['WR-LV', 'WR-RV']) {
      const panel = prepareMachiningDraft(
        rows.find((row) => row.code === code)!,
      );
      const holes = panelOperations(panel);
      expect(holes.map(({ code }) => code)).toEqual(['M1', 'M2', 'M3', 'M4']);
      expect(
        holes.every(({ op }) => op.surface === 'A' && validPosition(panel, op)),
      ).toBe(true);
      expect(machiningNeedsReview(panel)).toBe(true);
    }
  });

  it('distinguishes top-panel thickness-edge holes and underside holes', () => {
    const top = (fitMode: 'inner-to-inner' | 'outer-to-outer') =>
      prepareMachiningDraft(
        cutlistPanels(wardrobe, size, 1, {
          panelFitMode: fitMode,
          includeMachining: true,
        }).find((row) => row.code === 'WR-TOP')!,
      );
    const innerHoles = panelOperations(top('inner-to-inner'));
    expect(innerHoles.map(({ code }) => code)).toEqual([
      'M1',
      'M2',
      'D1',
      'D2',
      'D3',
      'D4',
    ]);
    expect(innerHoles.map(({ op }) => op.surface)).toEqual([
      'W1',
      'W2',
      'W1',
      'W1',
      'W2',
      'W2',
    ]);
    expect(
      innerHoles.filter(({ op }) => /dowel/i.test(op.operation)),
    ).toHaveLength(4);
    expect(
      top('inner-to-inner').hardwareItems.find((item) => item.type === 'dowel')
        ?.quantity,
    ).toBe(4);
    expect(
      panelOperations(top('outer-to-outer')).map(({ op }) => op.surface),
    ).toEqual(['A', 'A', 'W1', 'W1', 'W2', 'W2']);
  });

  it('round-trips the reviewed position and preserves its axes on a rotated board label', () => {
    const panel = prepareMachiningDraft(
      cutlistPanels(wardrobe, size, 1, { includeMachining: true }).find(
        ({ code }) => code === 'WR-LV',
      )!,
    );
    const reviewed = interiorPanelSchema.parse({
      ...panel,
      grain: 'free',
      machiningReviewed: true,
    });
    const board = { key: 'test', label: 'Test', length: 500, width: 2200 };
    const layouts = optimizeBoardLayout([reviewed], board);
    expect(layouts[0]?.placements[0]?.rotated).toBe(true);
    const [label] = buildFactoryLabels(layouts);
    expect(label?.dimensions).toBe('2100 × 450 × 18 mm');
    expect(machiningNeedsReview(label!)).toBe(false);
    const position = positionText(label!, label!.machining[0]!);
    expect(position).toContain('Inside face (Face A)');
    expect(position).toContain(
      'hole centre 80 mm along panel length and 80 mm in from the panel width edge',
    );
    expect(position).toContain('zero point: front-left corner (W1 × L1)');
    // Since #664 a resize keeps the reviewed state; only holes that fall off
    // the resized panel send it back for review.
    const resized = resizeCutlistPanel(reviewed, 'length', 2050.5);
    expect(machiningNeedsReview(resized)).toBe(false);
    expect(resized.edgeBanding.L1.dimension).toBe(2050.5);
    expect(
      machiningNeedsReview(resizeCutlistPanel(reviewed, 'length', 2000)),
    ).toBe(true);
  });
});
