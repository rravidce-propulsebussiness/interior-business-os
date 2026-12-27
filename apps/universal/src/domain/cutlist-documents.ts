import { labelMachining } from '../data/cutlist-batch';
import {
  cutlistCsv,
  type CutlistPanel,
  type MachiningOperation,
} from '@business-os/cutlist-engine';
import type { DocumentSpec } from '../platform/device-types';

export function machiningText(operation: MachiningOperation): string {
  const size =
    operation.diameter === undefined ? '' : ` Ø${operation.diameter}`;
  const depth =
    operation.depth === undefined ? '' : ` depth ${operation.depth}`;
  const groove =
    operation.length === undefined
      ? ''
      : ` run ${operation.length} along ${operation.grooveAxis === 'Y' ? 'W' : 'L'}`;
  return `${operation.surface ?? operation.face}: ${operation.operation} · L ${operation.x} / W ${operation.y}${size}${depth}${groove}${operation.grooveWidth === undefined ? '' : ` groove ${operation.grooveWidth}`}`;
}

export function panelEdges(panel: CutlistPanel): string {
  return (['L1', 'L2', 'W1', 'W2'] as const)
    .map((side) => {
      const edge = panel.edgeBanding[side];
      return `${side} ${edge.material || 'none'} ${edge.thickness}mm`;
    })
    .join(' · ');
}

export function factoryCsv(panels: readonly CutlistPanel[]): string {
  const headers = [
    'Code',
    'Unit',
    'Panel',
    'Length mm',
    'Width mm',
    'Quantity',
    'Board',
    'Thickness mm',
    'Grain',
    'Fit mode',
    'Face A inner',
    'Face A mm',
    'Face B outer',
    'Face B mm',
    'L1 edge',
    'L2 edge',
    'W1 edge',
    'W2 edge',
    'Machining',
    'Hardware',
    'Machining reviewed',
  ];
  return cutlistCsv([
    headers,
    ...panels.map((panel) => [
      panel.code,
      panel.item,
      panel.panel,
      String(panel.length),
      String(panel.width),
      String(panel.quantity),
      panel.material,
      String(panel.thickness),
      panel.grain,
      panel.fitMode,
      panel.innerLaminate,
      String(panel.innerLaminateThickness),
      panel.outerLaminate,
      String(panel.outerLaminateThickness),
      ...(['L1', 'L2', 'W1', 'W2'] as const).map(
        (side) =>
          `${panel.edgeBanding[side].material} ${panel.edgeBanding[side].thickness}mm`,
      ),
      panel.machining.map(machiningText).join('; '),
      panel.hardwareItems
        .map((item) => `${item.name} × ${item.quantity}`)
        .join('; '),
      panel.machiningReviewed ? 'yes' : 'review required',
    ]),
  ]);
}

export function factoryMachiningSheet(
  panels: readonly CutlistPanel[],
  batch: string,
  range: string,
): DocumentSpec {
  return {
    title: batch + ' · Machining sheet',
    subtitle: 'DRAFT · ' + range + ' · Dimensions in mm',
    sections: [
      {
        heading: 'Panel machining',
        columns: ['Panel', 'Review', 'Operation and coordinates'],
        rows: panels.flatMap(({ code, machining, machiningReviewed }) =>
          machining.length
            ? machining.map((operation) => [
                code,
                machiningReviewed ? 'Reviewed' : 'Review required',
                machiningText(operation),
              ])
            : [[code, '', 'No machining specified']],
        ),
      },
      {
        heading: 'Panel hardware',
        columns: ['Panel', 'Hardware', 'Quantity'],
        rows: panels.flatMap(({ code, hardwareItems }) =>
          hardwareItems.length
            ? hardwareItems.map((item) => [code, item.name, item.quantity])
            : [[code, 'None specified', '']],
        ),
      },
    ],
    footer: 'DRAFT · Verify machining and hardware before manufacture.',
  };
}

export function factoryLabels(
  panels: readonly CutlistPanel[],
  page: number,
  widthMm: number,
  heightMm: number,
  batch = '',
): {
  document: DocumentSpec;
  total: number;
  first: number;
  last: number;
  page: number;
} {
  if (
    !Number.isFinite(widthMm) ||
    !Number.isFinite(heightMm) ||
    widthMm < 30 ||
    widthMm > 150 ||
    heightMm < 20 ||
    heightMm > 150
  )
    throw new Error(
      'Label width must be 30–150 mm and height must be 20–150 mm.',
    );
  const total = panels.reduce((sum, panel) => sum + panel.quantity, 0);
  if (!Number.isSafeInteger(total) || total < 1 || total > 5000)
    throw new Error('Print labels for a valid batch of at most 5,000 pieces.');
  const current = Math.min(
    Math.max(0, Math.floor(page)),
    Math.floor((total - 1) / 100),
  );
  const first = current * 100;
  const last = Math.min(first + 100, total);
  const rows: string[][] = [];
  let position = 0;
  for (const panel of panels) {
    if (!Number.isSafeInteger(panel.quantity) || panel.quantity < 1)
      throw new Error('Every label quantity must be a positive whole number.');
    for (let copy = 0; copy < panel.quantity; copy++, position++) {
      if (position < first || position >= last) continue;
      rows.push([
        (batch ? batch + ' · ' : '') +
          `${panel.code} · ${panel.panel} · ${copy + 1}/${panel.quantity}`,
        `${panel.length} × ${panel.width} × ${panel.thickness} mm · grain ${panel.grain}`,
        `A ${panel.innerLaminate} / B ${panel.outerLaminate}`,
        panelEdges(panel),
        labelMachining(
          panel.machining.map(machiningText),
          !!panel.machiningReviewed,
        ),
        panel.hardwareItems.length
          ? panel.hardwareItems
              .map((item) => `${item.name} ×${item.quantity}`)
              .join('; ')
          : 'None specified',
      ]);
    }
  }
  if (
    rows.some(
      (row) => row.join('').length > Math.floor((widthMm * heightMm) / 3),
    )
  )
    throw new Error(
      'Increase label height to fit these machining instructions.',
    );
  return {
    total,
    first: first + 1,
    last,
    page: current,
    document: {
      title: 'Factory labels · DRAFT' + (batch ? ' · ' + batch : ''),
      labels: { widthMm, heightMm },
      sections: [
        {
          heading: 'Panel labels',
          columns: ['Panel', 'Size', 'Faces', 'Edges', 'Machining', 'Hardware'],
          rows,
        },
      ],
      footer: 'DRAFT · Verify machining before manufacture',
    },
  };
}
