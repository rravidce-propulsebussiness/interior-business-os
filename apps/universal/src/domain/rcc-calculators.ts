import { parseFeet, steelKgPerMetre } from '@business-os/core/construction-boq';
import {
  columnCrossTieFormula,
  columnDevelopmentMm,
  columnLapConditionFactor,
  columnRingFormula,
  columnTensionLapMm,
  parseColumnBars,
} from '@business-os/core/column-bbs';
import {
  FOOTING_TYPES,
  footingConcreteCft,
  footingMeshPieces,
  newFootingType,
  padCount,
  pedestalConcreteCft,
  type DesignFootingType,
} from '@business-os/core/footing-takeoff';
import {
  reuseStructuralSteel,
  steelPieces,
  type SteelPiece,
} from '@business-os/core/steel-stock-procurement';
import {
  CONCRETE_GRADES,
  STEEL_GRADES,
} from '@business-os/core/structural-concrete';
import type { WorkspaceData } from '../data/workspace-types';
import type { DocumentSection, DocumentSpec } from '../platform/device-types';

export { CONCRETE_GRADES, FOOTING_TYPES, STEEL_GRADES };
export type RccMode = 'footing' | 'column' | 'steel';
export const rccModes = [
  {
    id: 'footing',
    title: 'Footing quantities',
    detail: 'Measured concrete, pedestals and explicitly entered mesh steel.',
  },
  {
    id: 'column',
    title: 'Column bar bending',
    detail:
      'Existing development, lap, rectangular ring and cross-tie formula references.',
  },
  {
    id: 'steel',
    title: 'Steel cutting',
    detail:
      'Drawing cut lengths, explicit overlaps and compatible offcut reuse.',
  },
] as const;
export type RccField = Readonly<{
  key: string;
  label: string;
  numeric?: boolean;
  placeholder?: string;
}>;
export type RccMetric = Readonly<{
  key: string;
  label: string;
  value: number;
  unit: string;
}>;
export type RccResult = Readonly<{
  version: 1;
  mode: RccMode;
  label: string;
  metrics: RccMetric[];
  sections: DocumentSection[];
  warnings: string[];
}>;
const mmPerFoot = 304.8;
const metresPerFoot = 0.3048;
const cubicMetresPerCubicFoot = metresPerFoot ** 3;

export const rccDefaults: WorkspaceData = {
  title: 'RCC calculation',
  mode: 'footing',
  result: null,
  footing: {
    label: 'F1',
    type: 'isolated',
    geometry: 'flat',
    mesh: 'none',
    pedestal: false,
  },
  column: { label: 'C1' },
  steel: { label: 'Steel schedule', rows: [{ label: 'Cut 1', kind: 'piece' }] },
};

export function rccObject(value: unknown): WorkspaceData {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as WorkspaceData)
    : {};
}
function label(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 160)
    throw new Error(`Enter ${field}, up to 160 characters.`);
  return value.trim();
}
function number(
  value: unknown,
  field: string,
  min: number,
  max: number,
  integer = false,
): number {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())
        ? Number(value)
        : NaN;
  if (
    !Number.isFinite(parsed) ||
    parsed < min ||
    parsed > max ||
    (integer && !Number.isSafeInteger(parsed))
  )
    throw new Error(
      `${field}: enter ${integer ? 'a whole number' : 'a number'} from ${min} to ${max}.`,
    );
  return parsed;
}
function feet(value: unknown, field: string, max = 250): number {
  const parsed = parseFeet(value);
  if (
    parsed === null ||
    !Number.isFinite(parsed) ||
    parsed <= 0 ||
    parsed > max
  )
    throw new Error(
      `${field}: enter a length above 0 and at most ${max} ft, using decimal feet or feet and inches.`,
    );
  return parsed;
}
function choice<T extends string>(
  value: unknown,
  options: readonly T[],
  field: string,
): T {
  if (typeof value !== 'string' || !options.includes(value as T))
    throw new Error(`Select ${field}.`);
  return value as T;
}
function display(value: number) {
  return Number(value.toFixed(3));
}
function metric(
  key: string,
  title: string,
  value: number,
  unit: string,
): RccMetric {
  if (!Number.isFinite(value))
    throw new Error('The calculation produced an invalid quantity.');
  return { key, label: title, value, unit };
}

export function footingFields(data: WorkspaceData): RccField[] {
  const fields: RccField[] = [
    { key: 'label', label: 'Drawing footing reference' },
    { key: 'count', label: 'Identical foundation groups', numeric: true },
    { key: 'lengthFeet', label: 'Base length (ft)', placeholder: 'e.g. 5\'6"' },
    {
      key: 'widthFeet',
      label: 'Base width (ft)',
      placeholder: 'Decimal feet or feet and inches',
    },
    {
      key: 'thicknessIn',
      label:
        data.geometry === 'sloped'
          ? 'Total centre thickness (in)'
          : 'Base thickness (in)',
      numeric: true,
    },
  ];
  if (data.geometry === 'stepped' || data.geometry === 'sloped')
    fields.push(
      { key: 'topLengthFeet', label: 'Top length (ft)' },
      { key: 'topWidthFeet', label: 'Top width (ft)' },
      {
        key:
          data.geometry === 'stepped' ? 'stepThicknessIn' : 'edgeThicknessIn',
        label:
          data.geometry === 'stepped'
            ? 'Additional step thickness (in)'
            : 'Edge thickness (in)',
        numeric: true,
      },
    );
  if (data.type === 'strap')
    fields.push(
      { key: 'padsPerGroup', label: 'Pads per group', numeric: true },
      { key: 'strapLengthFeet', label: 'Strap beam length per group (ft)' },
      { key: 'strapWidthIn', label: 'Strap beam width (in)', numeric: true },
      { key: 'strapDepthIn', label: 'Strap beam depth (in)', numeric: true },
    );
  if (data.mesh !== 'none') {
    fields.push({
      key: 'coverMm',
      label: 'Drawing mesh cover (mm)',
      numeric: true,
    });
    for (const layer of data.mesh === 'double' ? ['bottom', 'top'] : ['bottom'])
      fields.push(
        {
          key: layer + 'BarDia',
          label: `${layer === 'bottom' ? 'Bottom' : 'Top'} bar diameter (mm)`,
          numeric: true,
        },
        {
          key: layer + 'SpacingIn',
          label: `${layer === 'bottom' ? 'Bottom' : 'Top'} mesh spacing (in c/c)`,
          numeric: true,
        },
        {
          key: layer + 'BendIn',
          label: `${layer === 'bottom' ? 'Bottom' : 'Top'} extra cut length per end (in)`,
          numeric: true,
          placeholder: 'Enter 0 for a straight bar',
        },
      );
  }
  if (data.pedestal === true)
    fields.push(
      { key: 'pedestalsPerGroup', label: 'Pedestals per group', numeric: true },
      { key: 'pedestalWidthIn', label: 'Pedestal width (in)', numeric: true },
      { key: 'pedestalDepthIn', label: 'Pedestal depth (in)', numeric: true },
      { key: 'pedestalHeightFeet', label: 'Pedestal height (ft)' },
    );
  return fields;
}

export function calculateFooting(data: WorkspaceData): RccResult {
  const type = choice(data.type, FOOTING_TYPES, 'footing type');
  const geometry = choice(
    data.geometry,
    ['flat', 'stepped', 'sloped'],
    'footing geometry',
  );
  const mesh = choice(data.mesh, ['none', 'single', 'double'], 'mesh layers');
  const footing: DesignFootingType = {
    ...newFootingType(0),
    label: label(data.label, 'the drawing reference'),
    type,
    geometry,
    count: number(data.count, 'Foundation groups', 1, 200, true),
    lengthFeet: feet(data.lengthFeet, 'Base length'),
    widthFeet: feet(data.widthFeet, 'Base width'),
    thicknessIn: number(data.thicknessIn, 'Footing thickness', 0.01, 120),
    mesh: mesh === 'double' ? 'double' : 'single',
    // Explicit bend entries below prevent the legacy full-depth estimate.
    bottomBendIn: 0,
    topBendIn: 0,
    pedestal: data.pedestal === true,
  };
  if (geometry !== 'flat') {
    footing.topLengthFeet = feet(
      data.topLengthFeet,
      'Top length',
      footing.lengthFeet,
    );
    footing.topWidthFeet = feet(
      data.topWidthFeet,
      'Top width',
      footing.widthFeet,
    );
    if (geometry === 'stepped')
      footing.stepThicknessIn = number(
        data.stepThicknessIn,
        'Step thickness',
        0.01,
        120,
      );
    else
      footing.edgeThicknessIn = number(
        data.edgeThicknessIn,
        'Edge thickness',
        0,
        footing.thicknessIn,
      );
  }
  if (type === 'strap') {
    footing.padsPerGroup = number(
      data.padsPerGroup,
      'Pads per group',
      2,
      30,
      true,
    );
    footing.strapLengthFeet = feet(data.strapLengthFeet, 'Strap beam length');
    footing.strapWidthIn = number(
      data.strapWidthIn,
      'Strap beam width',
      0.01,
      96,
    );
    footing.strapDepthIn = number(
      data.strapDepthIn,
      'Strap beam depth',
      0.01,
      96,
    );
  }
  let coverMm = 0;
  if (mesh !== 'none') {
    coverMm = number(data.coverMm, 'Drawing mesh cover', 0, 75);
    if (
      (2 * coverMm) / mmPerFoot >=
        Math.min(footing.lengthFeet, footing.widthFeet) ||
      2 * coverMm >= footing.thicknessIn * 25.4
    )
      throw new Error(
        'Mesh cover leaves no usable footing dimension. Check the drawing measurements.',
      );
    footing.bottomBarDia = number(
      data.bottomBarDia,
      'Bottom bar diameter',
      6,
      40,
    );
    footing.bottomSpacingIn = number(
      data.bottomSpacingIn,
      'Bottom mesh spacing',
      2,
      24,
    );
    footing.bottomBendIn = number(
      data.bottomBendIn,
      'Bottom extra cut length per end',
      0,
      120,
    );
    if (mesh === 'double') {
      footing.topBarDia = number(data.topBarDia, 'Top bar diameter', 6, 40);
      footing.topSpacingIn = number(
        data.topSpacingIn,
        'Top mesh spacing',
        2,
        24,
      );
      footing.topBendIn = number(
        data.topBendIn,
        'Top extra cut length per end',
        0,
        120,
      );
    }
  }
  if (footing.pedestal) {
    footing.pedestalsPerGroup = number(
      data.pedestalsPerGroup,
      'Pedestals per group',
      1,
      30,
      true,
    );
    footing.pedestalWidthIn = number(
      data.pedestalWidthIn,
      'Pedestal width',
      0.01,
      96,
    );
    footing.pedestalDepthIn = number(
      data.pedestalDepthIn,
      'Pedestal depth',
      0.01,
      96,
    );
    footing.pedestalHeightFeet = feet(
      data.pedestalHeightFeet,
      'Pedestal height',
      40,
    );
  }
  const concrete = footingConcreteCft(footing);
  const pedestals = pedestalConcreteCft(footing);
  const pieces =
    mesh === 'none' ? [] : footingMeshPieces(footing, coverMm / mmPerFoot);
  const steelKg = pieces.reduce(
    (sum, piece) =>
      sum +
      piece.pieces *
        piece.lengthFeet *
        metresPerFoot *
        steelKgPerMetre(piece.diameter),
    0,
  );
  const warnings = [
    'Quantities use entered drawing dimensions. No structural reinforcement design is inferred.',
  ];
  if (geometry === 'sloped')
    warnings.push(
      'Sloped footing volume uses the existing core prismoidal approximation.',
    );
  if (mesh === 'none')
    warnings.push(
      'No footing mesh schedule entered; no reinforcement quantity is included.',
    );
  if (type === 'strap')
    warnings.push(
      'Strap beam concrete is included. Strap beam reinforcement is not specified by this mesh workflow.',
    );
  if (type === 'pile_cap')
    warnings.push(
      'Only the pile cap is measured here. Piles, drilling and pile reinforcement are separate schedules.',
    );
  if (footing.pedestal)
    warnings.push(
      'Pedestal concrete is included; pedestal reinforcement is a separate drawing schedule.',
    );
  const sections: DocumentSection[] = [
    {
      heading: 'Drawing parameters',
      columns: ['Parameter', 'Entered value'],
      rows: [
        ['Footing type', type],
        ['Geometry', geometry],
        ['Mesh', mesh],
        ...footingFields(data).map((field) => [
          field.label,
          String(data[field.key] ?? ''),
        ]),
      ],
    },
  ];
  if (pieces.length)
    sections.push({
      heading: 'Mesh cutting quantities',
      columns: [
        'Layer',
        'Diameter mm',
        'Pieces',
        'Cut length ft',
        'Cut length mm',
        'Net kg',
      ],
      rows: pieces.map((piece) => [
        piece.layer,
        piece.diameter,
        piece.pieces,
        display(piece.lengthFeet),
        display(piece.lengthFeet * mmPerFoot),
        display(
          piece.pieces *
            piece.lengthFeet *
            metresPerFoot *
            steelKgPerMetre(piece.diameter),
        ),
      ]),
    });
  return {
    version: 1,
    mode: 'footing',
    label: footing.label,
    warnings,
    sections,
    metrics: [
      metric('pads', 'Foundation pads', padCount(footing), 'pads'),
      metric('footingCft', 'Footing and strap concrete', concrete, 'ft³'),
      metric('pedestalCft', 'Pedestal concrete', pedestals, 'ft³'),
      metric(
        'totalM3',
        'Total measured concrete',
        (concrete + pedestals) * cubicMetresPerCubicFoot,
        'm³',
      ),
      metric('meshKg', 'Entered mesh steel', steelKg, 'kg'),
    ],
  };
}

export const columnFields: readonly RccField[] = [
  { key: 'label', label: 'Drawing column reference' },
  { key: 'widthMm', label: 'Column width (mm)', numeric: true },
  { key: 'depthMm', label: 'Column depth (mm)', numeric: true },
  { key: 'coverMm', label: 'Cover to outer ring (mm)', numeric: true },
  { key: 'ringDia', label: 'Ring diameter (mm)', numeric: true },
  {
    key: 'bars',
    label: 'Main bars from drawing',
    placeholder: 'e.g. 4-16+2-12',
  },
  { key: 'mainCoverMm', label: 'Minimum main-bar cover (mm)', numeric: true },
  {
    key: 'ringCutOverrideMm',
    label: 'Drawing ring cut override (mm)',
    numeric: true,
    placeholder: 'Optional; otherwise formula preview',
  },
  {
    key: 'crossTieCountOverride',
    label: 'Drawing cross-ties per level',
    numeric: true,
    placeholder: 'Optional whole number, including 0',
  },
  {
    key: 'crossTieCutOverrideMm',
    label: 'Drawing cross-tie cut override (mm)',
    numeric: true,
    placeholder: 'Optional; otherwise formula preview',
  },
];

export function calculateColumn(data: WorkspaceData): RccResult {
  const name = label(data.label, 'the drawing reference');
  const width = number(data.widthMm, 'Column width', 152.4, 1524);
  const depth = number(data.depthMm, 'Column depth', 152.4, 1524);
  const cover = number(data.coverMm, 'Cover to outer ring', 0, 75);
  const ringDia = number(data.ringDia, 'Ring diameter', 6, 16);
  const mainCover = number(
    data.mainCoverMm,
    'Minimum main-bar cover',
    0,
    Math.min(width, depth) / 2,
  );
  const barsText = label(data.bars, 'main bars');
  const groups = barsText.split(/[+,]/);
  if (
    groups.length > 20 ||
    groups.some(
      (group) => !/^\s*\d+\s*(?:no\.?s?)?\s*[-×x*#]\s*\d+\s*$/i.test(group),
    )
  )
    throw new Error('Enter complete main-bar groups such as 4-16+2-12.');
  const bars = parseColumnBars(barsText);
  if (bars.length !== groups.length)
    throw new Error('Each bar group needs 1–40 bars with diameter 6–40 mm.');
  const grade = number(data.concreteGrade, 'Concrete grade', 20, 60, true);
  if (!(CONCRETE_GRADES as readonly number[]).includes(grade))
    throw new Error('Select a supported concrete grade.');
  const steelGrade = choice(
    data.steelGrade,
    STEEL_GRADES,
    'the specified steel grade',
  );
  const fy = Number(steelGrade.match(/\d+/)![0]);
  const condition = number(
    data.lapConditionFactor,
    'Drawing lap condition factor',
    1,
    2,
  );
  if (![1, 1.4, 2].includes(condition))
    throw new Error('Select drawing lap condition factor 1, 1.4 or 2.');
  const ring = columnRingFormula(width, depth, cover, ringDia);
  if (!ring.valid)
    throw new Error(
      'Column dimensions and cover leave no valid rectangular ring centreline.',
    );
  const cross = columnCrossTieFormula(width, depth, cover, ringDia, bars);
  const present = (value: unknown) =>
    value !== undefined && value !== null && value !== '';
  const ringCut = present(data.ringCutOverrideMm)
    ? number(data.ringCutOverrideMm, 'Drawing ring cut', 1, 20000)
    : ring.cutLengthMm;
  const crossCount = present(data.crossTieCountOverride)
    ? number(data.crossTieCountOverride, 'Drawing cross-tie count', 0, 40, true)
    : cross?.count;
  const crossCut = present(data.crossTieCutOverrideMm)
    ? number(data.crossTieCutOverrideMm, 'Drawing cross-tie cut', 1, 20000)
    : cross?.cutLengthMm;
  if (crossCount !== undefined && crossCount > 0 && crossCut === undefined)
    throw new Error(
      'Enter the drawing cross-tie cut length for this non-symmetric layout.',
    );
  const lapRows = bars.map((bar) => {
    const development = columnDevelopmentMm(bar.dia, grade, fy);
    const lap = columnTensionLapMm(bar.dia, grade, fy, mainCover, condition);
    if (development === undefined || lap === undefined)
      throw new Error(
        'The existing column formula does not support these inputs.',
      );
    return [
      bar.dia,
      bar.count,
      development,
      lap,
      columnLapConditionFactor(bar.dia, mainCover, condition),
    ];
  });
  const warnings = [
    'This is a formula reference, not a complete column bar-bending schedule or a structural design approval.',
    'Development and lap lengths use the existing core tension formulas; compression reduction is not applied.',
    'Ring and cross-tie formulas are preliminary rectangular geometry. Drawing counts and cutting shapes take precedence.',
  ];
  if (!cross)
    warnings.push(
      'The symmetric cross-tie layout cannot be inferred from these bars. Use the approved drawing schedule.',
    );
  return {
    version: 1,
    mode: 'column',
    label: name,
    warnings,
    metrics: [
      metric(
        'mainBars',
        'Entered main bars',
        bars.reduce((sum, bar) => sum + bar.count, 0),
        'bars',
      ),
      metric(
        'ringCutMm',
        present(data.ringCutOverrideMm)
          ? 'Drawing ring cut'
          : 'Formula ring cut',
        ringCut,
        'mm',
      ),
      ...(crossCount === undefined
        ? []
        : [
            metric(
              'crossTieCount',
              present(data.crossTieCountOverride)
                ? 'Drawing cross-ties per level'
                : 'Formula cross-ties per level',
              crossCount,
              'ties',
            ),
          ]),
      ...(crossCut === undefined || crossCount === 0
        ? []
        : [
            metric(
              'crossTieCutMm',
              present(data.crossTieCutOverrideMm)
                ? 'Drawing cross-tie cut'
                : 'Formula cross-tie cut',
              crossCut,
              'mm',
            ),
          ]),
    ],
    sections: [
      {
        heading: 'Drawing parameters',
        columns: ['Parameter', 'Entered value'],
        rows: [
          ...columnFields.map((field) => [
            field.label,
            String(data[field.key] ?? ''),
          ]),
          ['Concrete grade', 'M' + grade],
          ['Steel grade', steelGrade],
          ['Drawing lap condition factor', condition],
        ],
      },
      {
        heading: 'Tension development and lap reference',
        columns: [
          'Bar mm',
          'Count',
          'Development mm',
          'Lap mm',
          'Applied condition factor',
        ],
        rows: lapRows,
      },
      {
        heading: 'Rectangular formula geometry',
        columns: ['Parameter', 'Value mm'],
        rows: [
          ['Ring centreline width', display(ring.centreW)],
          ['Ring centreline depth', display(ring.centreD)],
          ['Hook allowance per end', ring.hookMm],
          ['Formula ring cut before drawing override', ring.cutLengthMm],
        ],
      },
    ],
  };
}

export const steelFields: readonly RccField[] = [
  { key: 'label', label: 'Drawing schedule reference' },
  { key: 'stockLengthMm', label: 'Supplier stock length (mm)', numeric: true },
  {
    key: 'cutLossMm',
    label: 'Cutting loss per piece (mm)',
    numeric: true,
    placeholder: 'Enter 0 if no cutting loss is specified',
  },
];
export const steelRowFields: readonly RccField[] = [
  { key: 'label', label: 'Member / bar mark' },
  { key: 'diameterMm', label: 'Diameter (mm)', numeric: true },
  {
    key: 'lengthMm',
    label: 'Drawing cut / continuous run length (mm)',
    numeric: true,
  },
  { key: 'count', label: 'Pieces / runs', numeric: true },
];

export function calculateSteel(data: WorkspaceData): RccResult {
  const name = label(data.label, 'the drawing schedule reference');
  const stockLengthMm = number(
    data.stockLengthMm,
    'Supplier stock length',
    100,
    30000,
  );
  const cutLossMm = number(
    data.cutLossMm,
    'Cutting loss',
    0,
    Math.min(100, stockLengthMm - 1),
  );
  if (
    !Array.isArray(data.rows) ||
    data.rows.length < 1 ||
    data.rows.length > 100
  )
    throw new Error('Enter 1–100 drawing cut rows.');
  type Output = {
    name: string;
    material: string;
    diameter: number;
    quantity: number;
    unit: string;
    stockLengthMm: number;
    steelCutLossMm: number;
    steelCuts: SteelPiece[];
    source: string;
    weightKg?: number;
    installedWeightKg?: number;
    rods?: number;
    order?: string;
  };
  let count = 0;
  const inputRows: (string | number)[][] = [];
  const lines = data.rows.map((raw, index) => {
    const row = rccObject(raw);
    const member = label(row.label, `bar mark ${index + 1}`);
    const diameter = number(row.diameterMm, `${member} diameter`, 6, 40);
    const lengthMm = number(row.lengthMm, `${member} length`, 1, 300000);
    const quantity = number(row.count, `${member} quantity`, 1, 10000, true);
    const kind = choice(row.kind, ['piece', 'run'], `${member} cut type`);
    const lapMm =
      kind === 'run'
        ? number(
            row.lapMm,
            `${member} approved overlap`,
            1,
            stockLengthMm - cutLossMm - 1,
          )
        : 0;
    if (kind === 'piece' && lengthMm + cutLossMm > stockLengthMm + 0.001)
      throw new Error(
        `${member}: this single drawing cut exceeds usable stock. Enter the approved cut schedule or explicitly choose a spliceable run with its drawing overlap.`,
      );
    const cuts = steelPieces(
      lengthMm,
      quantity,
      stockLengthMm - cutLossMm,
      lapMm,
    );
    count += cuts.reduce((sum, cut) => sum + cut.count, 0);
    if (count > 10000)
      throw new Error(
        'Split procurement into batches of at most 10,000 physical cuts.',
      );
    inputRows.push([
      member,
      kind === 'piece' ? 'Single drawing cut' : 'Explicitly spliceable run',
      diameter,
      lengthMm,
      quantity,
      lapMm,
    ]);
    const output: Output = {
      name: member,
      material: 'steel',
      diameter,
      quantity: 0,
      unit: 'rod',
      stockLengthMm,
      steelCutLossMm: cutLossMm,
      steelCuts: cuts,
      source: 'Entered drawing cutting schedule',
    };
    // Only fixed physical cuts are passed to reuseStructuralSteel. Its optional
    // additional-splice optimization is not authorized by this drawing form.
    return { section: 'Drawing schedule', outputs: [output] };
  });
  const result = reuseStructuralSteel(lines, ['Drawing schedule']);
  const outputs = result.flatMap((line) => line.outputs);
  return {
    version: 1,
    mode: 'steel',
    label: name,
    warnings: [
      'Cut lengths must already include every drawing bend, hook and anchorage allowance.',
      'Only explicitly selected continuous runs may be split with the entered overlap. Offcut reuse adds no extra splice.',
      'A zero-purchase row may use compatible remnants from another row. Purchase quantities are charged once per rod.',
    ],
    metrics: [
      metric(
        'rods',
        'New stock rods',
        outputs.reduce((sum, output) => sum + output.quantity, 0),
        'rods',
      ),
      metric(
        'purchasedKg',
        'Purchased steel',
        outputs.reduce((sum, output) => sum + (output.weightKg ?? 0), 0),
        'kg',
      ),
      metric(
        'installedKg',
        'Lap-inclusive cut steel',
        outputs.reduce(
          (sum, output) => sum + (output.installedWeightKg ?? 0),
          0,
        ),
        'kg',
      ),
      metric('physicalCuts', 'Physical cuts', count, 'pieces'),
    ],
    sections: [
      {
        heading: 'Supplier stock',
        columns: ['Parameter', 'Value mm'],
        rows: [
          ['Stock length', stockLengthMm],
          ['Cutting loss per piece', cutLossMm],
        ],
      },
      {
        heading: 'Entered drawing schedule',
        columns: [
          'Bar mark',
          'Type',
          'Dia mm',
          'Length mm',
          'Count',
          'Overlap mm',
        ],
        rows: inputRows,
      },
      {
        heading: 'Procurement allocation',
        columns: ['Bar mark', 'Dia mm', 'New rods', 'Purchased kg', 'Cut kg'],
        rows: outputs.map((output) => [
          output.name,
          output.diameter,
          output.quantity,
          output.weightKg ?? 0,
          output.installedWeightKg ?? 0,
        ]),
      },
      {
        heading: 'Physical cutting schedule',
        columns: ['Bar mark', 'Dia mm', 'Cut length mm', 'Pieces'],
        rows: outputs.flatMap((output) =>
          output.steelCuts.map((cut) => [
            output.name,
            output.diameter,
            display(cut.lengthMm),
            cut.count,
          ]),
        ),
      },
      {
        heading: 'Offcut accounting',
        columns: ['Bar mark', 'Core allocation detail'],
        rows: outputs.map((output) => [output.name, output.source]),
      },
    ],
  };
}

export function calculateRcc(data: WorkspaceData): RccResult {
  const mode = choice(
    data.mode,
    ['footing', 'column', 'steel'],
    'a calculation',
  );
  const input = rccObject(data[mode]);
  if (mode === 'footing') return calculateFooting(input);
  if (mode === 'column') return calculateColumn(input);
  return calculateSteel(input);
}

export function readRccResult(
  value: unknown,
  expectedMode?: RccMode,
): RccResult | null {
  const result = rccObject(value);
  if (
    result.version !== 1 ||
    !rccModes.some((item) => item.id === result.mode) ||
    (expectedMode !== undefined && result.mode !== expectedMode) ||
    typeof result.label !== 'string' ||
    !Array.isArray(result.metrics) ||
    !Array.isArray(result.sections) ||
    !Array.isArray(result.warnings)
  )
    return null;
  if (
    result.metrics.some((raw) => {
      const metric = rccObject(raw);
      return (
        typeof metric.key !== 'string' ||
        typeof metric.label !== 'string' ||
        typeof metric.value !== 'number' ||
        !Number.isFinite(metric.value) ||
        typeof metric.unit !== 'string'
      );
    })
  )
    return null;
  if (result.warnings.some((warning) => typeof warning !== 'string'))
    return null;
  if (
    result.sections.some((raw) => {
      const section = rccObject(raw);
      const { columns, rows } = section;
      return (
        typeof section.heading !== 'string' ||
        !Array.isArray(columns) ||
        !columns.length ||
        columns.some((column) => typeof column !== 'string') ||
        !Array.isArray(rows) ||
        rows.some(
          (row) =>
            !Array.isArray(row) ||
            row.length !== columns.length ||
            row.some(
              (cell) =>
                typeof cell !== 'string' &&
                (typeof cell !== 'number' || !Number.isFinite(cell)),
            ),
        )
      );
    })
  )
    return null;
  return result as unknown as RccResult;
}

export function rccDocument(result: RccResult, title: string): DocumentSpec {
  return {
    title: title.trim() || 'RCC calculation draft',
    subtitle:
      result.label +
      ' · ' +
      rccModes.find((mode) => mode.id === result.mode)!.title,
    sections: [
      {
        heading: 'Calculated quantities',
        columns: ['Quantity', 'Value', 'Unit'],
        rows: result.metrics.map((metric) => [
          metric.label,
          display(metric.value),
          metric.unit,
        ]),
      },
      ...result.sections,
      {
        heading: 'Scope and drawing checks',
        columns: ['Check'],
        rows: result.warnings.map((warning) => [warning]),
      },
    ],
    footer:
      'Local calculation draft. Verify dimensions and cutting details against the approved structural drawing before procurement or execution.',
  };
}
