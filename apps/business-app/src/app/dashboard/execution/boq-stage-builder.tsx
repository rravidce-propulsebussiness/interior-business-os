'use client';

import { Fragment, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  BoqAdvanced,
  BoqEditorUnits,
  BoqRemove,
  editorUnit,
  useBoqEditorUnit,
} from './boq-compact-editor';
import { NumberField } from './boq-number-field';
import type { Rate } from './boq-pricing';
import { isAutoPlasterQuantity } from './boq-plaster-guards';
import {
  BoqFloorProjectSetup,
  BoqWizardProgress,
  BOQ_WIZARD_STEPS,
  nextBoqStep,
  previousBoqStep,
  wizardStep,
} from './boq-wizard-flow';
import type {
  BoqCounts,
  BoqFloor,
  DesignBeamType,
  DesignPlinthBeamType,
  DesignColumnType,
  DesignSlabPanel,
  DesignStairType,
  DesignSettingKey,
  StructuralDesign,
  StructuralSettings,
  WallMeasure,
} from '@business-os/core/construction-boq';
import {
  measuredVolume,
  standardShelfTakeoff,
  displayMeasuredVolume,
  FEET_PER_METRE,
  type MeasuredDimensions,
  type MeasuredKind,
  readMeasuredSteelSets,
} from './boq-stage-measurements';
import { BoqFootingEditor } from './boq-footing-editor';
import {
  BoqSlabScheduleEditor,
  BoqStaircaseScheduleEditor,
  BoqSmallRccSteelEditor,
} from './boq-structural-schedule-editors';
import { BarsPicker } from './boq-design-schedule';
import { beamTotalRunAfterCountChange } from './boq-beam-run-calculation';
import {
  MEASURED_SERVICE_FIELDS,
  parseBars,
  mixRecipe,
  usedConcreteGrades,
  rmcGradeForMaterial,
  type ConcreteMix,
  type ConcreteGrade,
  BOQ_COLUMN_STOCK_MM,
  columnCutKey,
  columnStageName,
  stageColumnHeightMm,
  stageColumnAutomatic,
  type ColumnStageIssue,
  type ColumnStageSplice,
  type ColumnCut,
  normalizeStructuralSettings,
  gradeForMember,
  steelKgPerMetre,
  type SteelSpecification,
} from '@business-os/core/construction-boq';
import { BoqStructuralConcreteCard } from './boq-structural-concrete-card';
import {
  copyExteriorWallsToFullFloors,
  isPenthouseFloor,
} from './boq-floor-scopes';

export type StageBoqOutput = {
  name: string;
  quantity: number;
  unit: string;
  material?: string;
  rate?: number;
  quotedRate?: number;
  weightKg?: number;
  installedWeightKg?: number;
  diameter?: number;
  steelCuts?: { lengthMm: number; count: number }[];
  steelRuns?: { lengthMm: number; count: number; lapMm: number }[];
  order?: string;
  source?: string;
};
export type StageBoqLine = {
  id: string;
  name: string;
  section: string;
  kind: string;
  unit?: string;
  origin?: string;
  inputs: Record<string, string | number | boolean>;
  outputs: StageBoqOutput[];
  issues?: ColumnStageIssue[];
  columnCuts?: ColumnCut[];
  columnSplices?: ColumnStageSplice[];
  notes?: string;
};
type Category = { key: string; label: string; icon: string };
type Entry = {
  line: StageBoqLine;
  lineIndex: number;
  output: StageBoqOutput;
  outputIndex: number;
};
type Props = {
  floors: BoqFloor[];
  lines: StageBoqLine[];
  projectId: string;
  projects: { id: string; name: string; eligible: boolean }[];
  onProjectChange: (id: string) => void;
  title: string;
  onTitleChange: (value: string) => void;
  quoteLabel: string;
  steelSpecificationHref?: string;
  design: StructuralDesign | null;
  onDesignChange: (next: StructuralDesign) => void;
  counts: BoqCounts;
  legacyCountsNeedReview?: boolean;
  onCountsChange: (next: BoqCounts) => void;
  structuralSettings: StructuralSettings;
  materialRates?: readonly Rate[];
  concreteMix: ConcreteMix;
  onConcreteMixChange: (mix: ConcreteMix) => void;
  steelSpec: SteelSpecification | null;
  rmcRateForGrade: (grade: ConcreteGrade) => number;
  structuralRmcEnabled: boolean;
  structuralRmcRate: number;
  onStructuralRmcToggle: (enabled: boolean) => void;
  onStructuralRmcRateChange: (grade: ConcreteGrade, rate: number) => void;
  onAddGeometry: (
    stage: string,
    kind: MeasuredKind,
    name: string,
    dimensions: MeasuredDimensions,
  ) => void;
  onUpdateGeometry: (
    lineIndex: number,
    dimensions: MeasuredDimensions,
    name: string,
  ) => void;
  onFloorChange: (floors: BoqFloor[]) => void;
  repeatFrom: Record<string, string>;
  onRepeatFloors: (floors: string[], repeat: boolean) => void;
  onCustomizeFloor: (floor: string) => void;
  onUpdateQuantity: (
    lineIndex: number,
    outputIndex: number,
    quantity: number,
  ) => void;
  onResetQuantity: (lineIndex: number, outputIndex: number) => void;
  onUpdateRate: (lineIndex: number, outputIndex: number, rate: number) => void;
  rateFor: (output: StageBoqOutput) => number;
  onAddManual: (
    stage: string,
    category: string,
    quantity: number,
    unit: string,
    rate: number,
    itemName: string,
  ) => void;
  onRemoveManual: (lineIndex: number) => void;
  onUpdateMiscellaneous: (
    lineIndex: number,
    changes: { name: string; quantity: number; unit: string; rate: number },
  ) => void;
  onSave: () => void;
  onDetailedBoq: () => void;
  labourContent?: ReactNode;
  isLabourOutput?: (output: StageBoqOutput) => boolean;
  isUnpricedOutput?: (output: StageBoqOutput) => boolean;
  projectLabourCost?: number;
  projectMaterialCost?: number;
  calculating?: boolean;
  /** Used by render tests and deep-link recovery; new BOQs open floor setup. */
  initialStep?: number;
  initialEditor?: { stage: string; category: string };
  initialDimensionUnit?: 'ft' | 'm';
  initialStagePreview?: boolean;
  canOpenDetailed: boolean;
  canViewCost: boolean;
  busy: boolean;
  canSave: boolean;
  autoSaveLabel?: string | undefined;
  message?: string;
  newDocument: boolean;
  /** Allocated contract labour for this stage, not a second per-item charge. */
  labourStageCosts?: Record<string, number> | undefined;
  projectTotalCost?: number | undefined;
  isOldLabourOutput?: ((output: StageBoqOutput) => boolean) | undefined;
};

const foundation: Category[] = [
  { key: 'excavation', label: 'Excavation', icon: '♢' },
  { key: 'soil', label: 'Soil Filling', icon: '▱' },
  { key: 'pcc', label: 'PCC Bed', icon: '▤' },
  { key: 'footings', label: 'Footings', icon: '⌑' },
  { key: 'columns', label: 'Columns', icon: '▥' },
  { key: 'plinth', label: 'Plinth Beam', icon: '▰' },
];
const standard: Category[] = [
  { key: 'compound', label: 'Compound Wall', icon: '▦' },
  { key: 'columns', label: 'Columns', icon: '▥' },
  { key: 'beams', label: 'Beams', icon: '⌑' },
  { key: 'slab', label: 'Slab', icon: '▱' },
  { key: 'staircase', label: 'Staircase', icon: '▰' },
  { key: 'brickwork', label: 'Brickwork', icon: '▦' },
  { key: 'sajjas', label: 'Sajjas / Sunshades', icon: '▱' },
  { key: 'shelves', label: 'RCC Shelves', icon: '▤' },
  { key: 'plaster', label: 'Plastering', icon: '◩' },
  { key: 'painting', label: 'Painting', icon: '▤' },
  { key: 'tiles', label: 'Tiles', icon: '▦' },
  { key: 'electrical', label: 'Electrical', icon: 'ϟ' },
  { key: 'plumbing', label: 'Plumbing', icon: '♧' },
  { key: 'doors', label: 'Doors & Windows', icon: '▯' },
];
const terrace: Category[] = [
  ...standard,
  { key: 'penthouse', label: 'Penthouse / Headroom', icon: '⌂' },
  { key: 'parapet', label: 'Parapet Wall', icon: '▥' },
  { key: 'waterproofing', label: 'Waterproofing', icon: '♧' },
];
const money = (amount: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
const number = (amount: number) =>
  amount.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const cutLength = (amount: number) =>
  amount.toLocaleString('en-IN', { maximumFractionDigits: 6 });
const blankDesign = (): StructuralDesign => ({
  footings: [],
  columns: [],
  beams: [],
  plinthRunFeet: 0,
  settings: {},
});
const newColumn = (n: number, stage = 'Foundation'): DesignColumnType => ({
  stage,
  label: 'C' + (n + 1),
  count: 0,
  floors: 0,
  widthIn: 9,
  depthIn: 12,
  bars: '',
  tieDia: 8,
  tieSpacingIn: 6,
  footingLengthFeet: 5,
  footingWidthFeet: 5,
  footingThicknessIn: 12,
  footingBarDia: 12,
  footingBarSpacingIn: 6,
});
/** Display the same concrete height used by the stage takeoff, without asking twice. */
export function columnEntryHeightFeet(
  input: Parameters<typeof stageColumnAutomatic>[0],
  column: DesignColumnType,
) {
  const auto = stageColumnAutomatic(input, column);
  if (
    column.heightFeet === undefined &&
    columnStageName(column) === 'Foundation' &&
    (!auto.footing || auto.invalid)
  )
    return undefined;
  const height = stageColumnHeightMm(input, column, auto) / 304.8;
  return height > 0 ? height : undefined;
}

function columnCutDisplay(mark: string, stage: string) {
  const prefix = `${stage}:`;
  const match = mark.startsWith(prefix)
    ? /^(.*)-B([12])-(G(\d+)|R2?|X)$/.exec(mark.slice(prefix.length))
    : null;
  if (!match) return { column: mark };
  const [, column, batch, kind, group] = match;
  const reinforcement = group
    ? `Main bars · Splice group ${group}`
    : kind === 'X'
      ? 'Cross-ties'
      : kind === 'R2'
        ? 'Ring 2'
        : 'Ring 1';
  return {
    column: column ?? mark,
    description: `${reinforcement} · Batch ${batch}`,
  };
}

const newBeam = (n: number, count: number): DesignBeamType => ({
  label: 'B' + (n + 1),
  widthIn: 9,
  depthIn: 15,
  bars: '',
  stirrupDia: 8,
  stirrupSpacingIn: 6,
  runFeet: Array.from({ length: count }, () => 0),
});
const isMeasuredFooting = (design: StructuralDesign | null) =>
  Boolean(
    design?.footings?.some(
      (row) =>
        row.count > 0 &&
        row.lengthFeet > 0 &&
        row.widthFeet > 0 &&
        row.thicknessIn > 0,
    ),
  );
const isMeasuredColumn = (design: StructuralDesign | null, stage: string) =>
  Boolean(
    design?.columns.some(
      (col) =>
        columnStageName(col) === stage &&
        col.count > 0 &&
        /[0-9]+\s*[-×x*#]\s*[0-9]+/.test(col.bars),
    ),
  );
const isMeasuredBeam = (design: StructuralDesign | null, floorIndex: number) =>
  Boolean(
    design?.beams.some(
      (beam) =>
        (beam.runFeet[floorIndex] ?? 0) > 0 &&
        /[0-9]+\s*[-×x*#]\s*[0-9]+/.test(beam.bars),
    ),
  );
const manualCategory = (line: StageBoqLine) =>
  String(line.inputs.stageCategory || '').toLowerCase();

/** Generated quantities come from window or wall schedules; only rate can
 * be overridden. Removing a cost material without changing the source
 * dimensions would silently understate the estimate.
 */
export function isDerivedQuantityReadOnly(kind: string, name: string) {
  return (
    kind === 'quote-window-sajjas' ||
    isAutoPlasterQuantity(kind, name) ||
    name === 'Binding wire' ||
    ([
      'quote-footings',
      'quote-columns',
      'quote-beams',
      'quote-slab',
      'quote-plinth-beam',
      'quote-staircase',
      'quote-pedestals',
    ].includes(kind) &&
      /\bTMT\b/.test(name)) ||
    (kind === 'quote-columns' && name === 'Column BBS — review required')
  );
}

export function categoryFor(
  line: StageBoqLine,
  output: StageBoqOutput,
): string {
  const kind = line.kind.toLowerCase();
  const name = (line.name + ' ' + output.name).toLowerCase();
  // Manual extras belong to one stage-level Miscellaneous area, even if
  // a saved BOQ previously attached them to Footings, Painting, etc.
  if (kind === 'manual') return 'miscellaneous';
  const specified = manualCategory(line);
  if (specified) return specified;
  if (kind === 'quote-foundation') {
    if (/excavat|earthwork/i.test(output.name)) return 'excavation';
    // Legacy Foundation lines contain PCC first, then the footing concrete
    // and its site-mix materials. Generic "Cement"/"Sand" names occur in
    // both groups; classify by the member boundary, not material name alone.
    const footingStart = line.outputs.findIndex((item) =>
      /^Footing (?:concrete|M\d+ mix)/i.test(item.name),
    );
    const outputIndex = line.outputs.indexOf(output);
    if (footingStart >= 0 && outputIndex >= footingStart) return 'footings';
    if (/pcc|cement|sand|aggregate/i.test(output.name)) return 'pcc';
    return 'footings';
  }
  if (kind === 'quote-footings') return 'footings';
  if (kind === 'quote-columns') return 'columns';
  if (kind === 'quote-window-sajjas') return 'doors';
  if (kind === 'quote-pedestals') return 'footings';
  if (kind === 'quote-plinth-beam') return 'plinth';
  if (kind === 'quote-beams') return 'beams';
  if (kind === 'quote-slab') return 'slab';
  if (kind === 'quote-staircase' || kind === 'quote-railings')
    return 'staircase';
  if (kind === 'quote-flooring' && /staircase granite/i.test(output.name))
    return 'staircase';
  if (kind === 'quote-kitchen')
    return /sink/i.test(output.name) ? 'plumbing' : 'tiles';
  if (kind === 'quote-masonry')
    return /^(?:Internal|External) plaster(?:\s|$)|\(plaster\)/i.test(
      output.name,
    )
      ? 'plaster'
      : 'brickwork';
  if (kind === 'quote-parapet') {
    return /waterproof|membrane|coat|sealant/i.test(output.name)
      ? 'waterproofing'
      : 'parapet';
  }
  if (kind === 'quote-compound-wall') return 'compound';
  if (kind === 'quote-binding-wire')
    return line.section === 'Foundation' ? 'footings' : 'slab';
  if (/soil fill|backfill|earth fill/i.test(name)) return 'soil';
  if (/excavat/i.test(name)) return 'excavation';
  if (/footing/i.test(name)) return 'footings';
  if (/plinth/i.test(name)) return 'plinth';
  if (/column/i.test(name)) return 'columns';
  if (/beam/i.test(name)) return 'beams';
  if (/slab/i.test(name)) return 'slab';
  if (/stair/i.test(name)) return 'staircase';
  if (/compound|boundary wall/i.test(name)) return 'compound';
  if (/parapet/i.test(name)) return 'parapet';
  if (/waterproof|membrane/i.test(name)) return 'waterproofing';
  if (/paint|primer|putty/i.test(name)) return 'painting';
  if (/plaster/i.test(name)) return 'plaster';
  if (/tile|granite|marble|skirting/i.test(name)) return 'tiles';
  if (/electrical|wiring|switch|socket|fan|light|cable/i.test(name))
    return 'electrical';
  if (/plumb|pipe|sanitary|fitting|tap|water line/i.test(name))
    return 'plumbing';
  if (/door|window|ventilator|shutter/i.test(name)) return 'doors';
  if (/brick|masonry|block/i.test(name)) return 'brickwork';
  return 'extra';
}

export const incompleteColumnEstimate = (
  lines: StageBoqLine[],
  stage: string,
) =>
  lines.some(
    (line) =>
      line.section === stage &&
      line.kind === 'quote-columns' &&
      line.issues?.some((issue) => issue.severity === 'error'),
  );

export const provisionalColumnEstimate = (
  lines: StageBoqLine[],
  stage: string,
) =>
  lines.some(
    (line) =>
      line.section === stage &&
      line.kind === 'quote-columns' &&
      line.columnCuts?.some((cut) => cut.estimated),
  );

function stageFor(line: StageBoqLine, floors: BoqFloor[]) {
  const found = floors.find((f) => f.name === line.section);
  if (found) return found.name;
  if (line.section === 'Foundation' || /foundation/i.test(line.section))
    return 'Foundation';
  if (/parapet|waterproof/i.test(line.name) && floors.length)
    return floors[floors.length - 1]!.name;
  if (line.kind === 'quote-compound-wall' && floors.length)
    return floors[0]!.name;
  // Retain all unscoped quotation allowances in the project total.
  return floors[0]?.name ?? 'Foundation';
}

/** Values shown in the slab editor until the drawing's own are entered. */
export const SLAB_FIELD_DEFAULTS = {
  slabThicknessIn: 5,
  slabMainDia: 10,
  slabMainSpacingIn: 6,
  slabDistDia: 8,
  slabDistSpacingIn: 8,
} as const;

/** A slab counts as measured only when its whole bar schedule is stored, so
 * editing one slab field records the values shown for all of them. */
export function withSlabSchedule(
  settings: Partial<Record<DesignSettingKey, number>> | undefined,
  key?: DesignSettingKey,
  value?: number,
): Partial<Record<DesignSettingKey, number>> {
  const next: Partial<Record<DesignSettingKey, number>> = { ...settings };
  if (key === undefined || key in SLAB_FIELD_DEFAULTS)
    for (const [name, fallback] of Object.entries(SLAB_FIELD_DEFAULTS))
      next[name as DesignSettingKey] ??= fallback;
  if (key !== undefined && value !== undefined) next[key] = value;
  return next;
}

export function InputNumber({
  label,
  value,
  onChange,
  unit,
  min = 0,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  unit?: string;
  min?: number;
}) {
  const selected = useBoqEditorUnit();
  const display = editorUnit(unit, selected);
  return (
    <label className="boq-stage-field">
      <span>
        {label}
        {display.unit ? ' (' + display.unit + ')' : ''}
      </span>
      {/* Feet boxes read drawing sizes (5'4" = 5.33 ft). A number box
          silently turned 5'4" into 54 and the excavation into 899 m³. */}
      <NumberField
        key={display.unit}
        label={label + (display.unit ? ' (' + display.unit + ')' : '')}
        value={Number((value * display.factor).toFixed(6))}
        min={min * display.factor}
        feet={display.unit === 'ft'}
        onChange={(n) => onChange(n / display.factor)}
      />
    </label>
  );
}
function InputText({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="boq-stage-field">
      <span>{label}</span>
      <input
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

export function BoqStageBuilder(props: Props) {
  const [activeTab, setActiveTab] = useState(
    props.initialEditor?.stage ??
      ((props.initialStep ?? 2) >= 7 && (props.initialStep ?? 2) <= 11
        ? (props.floors[0]?.name ?? 'Foundation')
        : 'Foundation'),
  );
  const [guidedStep, setGuidedStep] = useState(props.initialStep ?? 2);
  const [reviewedSteps, setReviewedSteps] = useState<number[]>([]);
  const [showReview, setShowReview] = useState(false);
  const [stagePreview, setStagePreview] = useState(
    props.initialStagePreview ?? false,
  );
  const [editing, setEditing] = useState<{
    stage: string;
    category: string;
  } | null>(props.initialEditor ?? null);
  // The full price report now lives in one final Detailed BOQ view.
  const preview = false;
  const [manualQuantity, setManualQuantity] = useState(0);
  const [manualRate, setManualRate] = useState(0);
  const [manualName, setManualName] = useState('');
  const [manualUnit, setManualUnit] = useState('sqft');
  const [miscellaneousStage, setMiscellaneousStage] = useState<string | null>(
    null,
  );
  const [dimensionUnit, setDimensionUnit] = useState<'ft' | 'm'>(
    props.initialDimensionUnit ?? 'ft',
  );
  const [wallDraft, setWallDraft] = useState<WallMeasure>({
    id: 'new',
    name: '',
    location: 'external',
    count: 1,
    lengthFeet: 0,
    heightFeet: 0,
    thicknessIn: 9,
  });
  const last = props.floors[props.floors.length - 1]?.name ?? '';
  const isPenthouse = isPenthouseFloor;
  const standardFloors = props.floors
    .slice(1)
    .filter((floor) => !isPenthouse(floor));
  const syncFocusUrl = (next: { stage: string; category: string } | null) => {
    const url = new URL(window.location.href);
    url.searchParams.delete('stagePreview');
    if (next) {
      url.searchParams.set('stage', next.stage);
      url.searchParams.set('work', next.category);
    } else {
      url.searchParams.delete('stage');
      url.searchParams.delete('work');
    }
    window.history.pushState({}, '', url.pathname + url.search + url.hash);
  };
  useEffect(() => {
    const sync = () => {
      const url = new URL(window.location.href);
      setStagePreview(url.searchParams.get('stagePreview') === '1');
      const stage = url.searchParams.get('stage');
      const category = url.searchParams.get('work');
      if (stage && category) {
        const matchingStep = BOQ_WIZARD_STEPS.find(
          (step) =>
            step.scope === (stage === 'Foundation' ? 'foundation' : 'floors') &&
            step.categories.includes(category),
        );
        if (matchingStep) setGuidedStep(matchingStep.number);
        setEditing({ stage, category });
        setActiveTab(stage);
      } else {
        setEditing(null);
        const requested = Number(url.searchParams.get('step'));
        const next = BOQ_WIZARD_STEPS.find(
          (step) => step.number === requested && step.scope !== 'final',
        );
        if (next) {
          setGuidedStep(next.number);
          setActiveTab(
            next.scope === 'floors'
              ? (props.floors.find((floor) => floor.name === stage)?.name ??
                  props.floors[0]?.name ??
                  'Foundation')
              : 'Foundation',
          );
        }
      }
    };
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Restore saved route on mount and browser navigation.
  }, []);
  const openStagePreview = () => {
    const url = new URL(window.location.href);
    url.searchParams.set('step', String(guidedStep));
    url.searchParams.set('stage', activeTab);
    window.history.replaceState(window.history.state, '', url);
    url.searchParams.set('stagePreview', '1');
    window.history.pushState({ boqPreviewFromEditor: true }, '', url);
    setShowReview(false);
    setStagePreview(true);
    window.scrollTo({ top: 0, left: 0 });
  };
  const closeStagePreview = () => {
    if (window.history.state?.boqPreviewFromEditor) {
      window.history.back();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete('stagePreview');
    window.history.replaceState({}, '', url);
    setStagePreview(false);
  };
  const sections = ['Foundation', ...props.floors.map((f) => f.name)];
  const selectedWizard = wizardStep(guidedStep);
  const measurementScreen = guidedStep >= 4 && guidedStep <= 11;
  const stepPosition =
    BOQ_WIZARD_STEPS.findIndex((step) => step.number === guidedStep) + 1;
  // No second structural schedule: these screens only filter existing editors.
  const guidedSections =
    selectedWizard.scope === 'foundation'
      ? ['Foundation']
      : guidedStep >= 7 && guidedStep <= 11
        ? sections.filter((section) => section !== 'Foundation')
        : sections;
  const goToWizard = (step: number) => {
    if (step === 14) {
      props.onDetailedBoq();
      return;
    }
    setGuidedStep(step);
    setEditing(null);
    setMiscellaneousStage(null);
    setShowReview(false);
    const url = new URL(window.location.href);
    url.searchParams.set('step', String(step));
    url.searchParams.delete('stage');
    url.searchParams.delete('work');
    window.history.pushState({}, '', url.pathname + url.search + url.hash);
    const stage =
      step <= 6
        ? 'Foundation'
        : props.floors.some((floor) => floor.name === activeTab)
          ? activeTab
          : (props.floors[0]?.name ?? 'Foundation');
    setActiveTab(stage);
  };
  const priced = (output: StageBoqOutput) =>
    props.canViewCost ? output.quantity * props.rateFor(output) : 0;
  const unmeasured = (stage: string, key: string) => {
    const incompleteGeometry = props.lines.some(
      (line) =>
        line.section === stage &&
        line.kind === 'measured-geometry' &&
        line.inputs.stageCategory === key &&
        !line.outputs.some((output) => output.quantity > 0),
    );
    if (incompleteGeometry) return true;
    const enteredManual = props.lines.some(
      (line) =>
        line.section === stage &&
        !line.origin &&
        line.inputs.stageCategory === key,
    );
    if (enteredManual) return false;
    if (key === 'footings') return !isMeasuredFooting(props.design);
    if (key === 'columns') return !isMeasuredColumn(props.design, stage);
    if (key === 'plinth')
      return !(props.design?.plinthBeams?.length
        ? props.design.plinthBeams.some(
            (beam) =>
              beam.count > 0 &&
              beam.lengthFeet > 0 &&
              parseBars(beam.bars).length > 0,
          )
        : props.design?.plinthRunFeet && props.design.plinthRunFeet > 0);
    if (key === 'beams')
      return !isMeasuredBeam(
        props.design,
        Math.max(
          0,
          props.floors.findIndex((floor) => floor.name === stage),
        ),
      );
    if (key === 'slab') {
      const panels = props.design?.slabPanels?.filter((p) => p.floor === stage);
      if (panels?.length)
        return !panels.some(
          (p) =>
            p.count > 0 &&
            p.lengthFeet > 0 &&
            p.widthFeet > 0 &&
            p.thicknessIn > 0,
        );
      return !Boolean(
        props.design?.settings?.slabMainDia &&
        props.design?.settings?.slabDistDia &&
        props.design?.settings?.slabThicknessIn,
      );
    }
    if (key === 'staircase') {
      const stairs = props.design?.staircases?.filter((p) => p.floor === stage);
      if (stairs?.length)
        return !stairs.some((p) => p.count > 0 && p.widthFeet > 0);
    }
    return false;
  };
  const mapped: Entry[] = [];
  props.lines.forEach((line, lineIndex) =>
    line.outputs.forEach((output, outputIndex) => {
      if (output.material === 'column_bbs_pending') return;
      mapped.push({ line, lineIndex, output, outputIndex });
    }),
  );
  const entriesFor = (stage: string, category: string): Entry[] =>
    mapped.filter((entry) => {
      const matchedStage = stageFor(entry.line, props.floors);
      const matchedCategory = categoryFor(entry.line, entry.output);
      const supported =
        stage === 'Foundation'
          ? foundation
          : stage === props.floors.at(-1)?.name
            ? terrace
            : standard;
      const bucket =
        matchedCategory === 'miscellaneous'
          ? 'miscellaneous'
          : supported.some((item) => item.key === matchedCategory)
            ? matchedCategory
            : 'extra';
      return matchedStage === stage && category === bucket;
    });
  const visibleCost = (stage: string, category: string) =>
    entriesFor(stage, category).reduce(
      (sum, entry) => sum + priced(entry.output),
      0,
    );
  const openEditor = (stage: string, category: string) => {
    if (preview) return;
    if (editing?.stage === stage && editing.category === category) {
      setEditing(null);
      syncFocusUrl(null);
      return;
    }
    syncFocusUrl({ stage, category });
    if (props.repeatFrom[stage]) props.onCustomizeFloor(stage);
    setMiscellaneousStage(null);
    setManualName('');
    setManualQuantity(0);
    setManualRate(0);
    setEditing({ stage, category });
  };
  const toggleMiscellaneous = (stage: string) => {
    if (preview) return;
    if (miscellaneousStage === stage) {
      setMiscellaneousStage(null);
      return;
    }
    if (props.repeatFrom[stage]) props.onCustomizeFloor(stage);
    setEditing(null);
    setManualName('');
    setManualQuantity(0);
    setManualRate(0);
    setManualUnit('sqft');
    setMiscellaneousStage(stage);
  };
  const drawing = props.design ?? blankDesign();
  const isGeometry = (key: string): key is MeasuredKind =>
    ['excavation', 'soil', 'pcc', 'sajjas', 'shelves'].includes(key);
  const setColumns = (columns: DesignColumnType[]) =>
    props.onDesignChange({ ...drawing, columns });
  const setFootings = (footings: StructuralDesign['footings']) =>
    props.onDesignChange({ ...drawing, footings, legacyFootings: false });
  const setBeams = (beams: DesignBeamType[]) =>
    props.onDesignChange({ ...drawing, beams });
  const setSlabPanels = (floor: string, panels: DesignSlabPanel[]) =>
    props.onDesignChange({
      ...drawing,
      slabPanels: [
        ...(drawing.slabPanels ?? []).filter((panel) => panel.floor !== floor),
        ...panels,
      ],
    });
  const setStairs = (floor: string, staircases: DesignStairType[]) =>
    props.onDesignChange({
      ...drawing,
      staircases: [
        ...(drawing.staircases ?? []).filter((stair) => stair.floor !== floor),
        ...staircases,
      ],
    });
  // A new plinth schedule supersedes the legacy single total; no doubling.
  const setPlinthBeams = (plinthBeams: DesignPlinthBeamType[]) =>
    props.onDesignChange({ ...drawing, plinthBeams, plinthRunFeet: 0 });
  const setSetting = (key: DesignSettingKey, value: number) =>
    props.onDesignChange({
      ...drawing,
      settings: withSlabSchedule(drawing.settings, key, value),
    });
  const shownSlabSettings = () => withSlabSchedule(drawing.settings);
  const slabConfirmed = Object.keys(SLAB_FIELD_DEFAULTS).every(
    (name) => drawing.settings?.[name as DesignSettingKey] !== undefined,
  );
  const fieldFor = (
    key: DesignSettingKey,
    label: string,
    fallback: number,
    unit = 'in',
  ) => (
    <InputNumber
      key={key}
      label={label}
      value={drawing.settings?.[key] ?? fallback}
      unit={unit}
      onChange={(value) => setSetting(key, value)}
    />
  );
  const repeatAll =
    standardFloors.length > 0 &&
    standardFloors.every((floor) => Boolean(props.repeatFrom[floor.name]));

  const renderEditPanel = (stage: string, category: Category) => {
    if (
      editing?.stage !== stage ||
      editing.category !== category.key ||
      preview
    )
      return null;
    const foundEntries = entriesFor(stage, category.key);
    const dimensionRows = props.lines
      .map((line, lineIndex) => ({ line, lineIndex }))
      .filter(
        ({ line }) =>
          line.section === stage &&
          line.kind === 'measured-geometry' &&
          line.inputs.stageCategory === category.key,
      );
    const isStandardShelves = category.key === 'shelves';
    const displayFactor = dimensionUnit === 'm' ? 1 / FEET_PER_METRE : 1;
    const geometryRows = dimensionRows.map(({ line, lineIndex }) => {
      const dims: MeasuredDimensions = {
        count: Number(line.inputs.count) || 0,
        lengthFeet: Number(line.inputs.lengthFeet) || 0,
        widthFeet: Number(line.inputs.widthFeet) || 0,
        depthFeet: Number(line.inputs.depthFeet) || 0,
        shelfStandard: line.inputs.shelfStandard === true,
        steelSets: readMeasuredSteelSets(line.inputs.steelSetsJson),
      };
      const shelf =
        isStandardShelves && dims.shelfStandard
          ? standardShelfTakeoff(dims.lengthFeet, dims.widthFeet, dims.count)
          : null;
      const volume =
        isStandardShelves && dims.shelfStandard
          ? { cft: shelf?.volumeCft ?? 0, m3: shelf?.volumeM3 ?? 0 }
          : measuredVolume(dims);
      const amount = line.outputs.reduce(
        (sum, output) => sum + priced(output),
        0,
      );
      const direct = category.key === 'excavation' || category.key === 'soil';
      const baseOutput = direct
        ? line.outputs.find((output) => output.unit === 'm³')
        : undefined;
      const baseRate =
        direct && props.canViewCost
          ? props.rateFor(
              baseOutput ?? {
                name: category.label,
                material:
                  category.key === 'excavation'
                    ? 'excavation'
                    : /moorum|murrum|morrum|gravel|red soil|supplied/i.test(
                          line.name,
                        )
                      ? 'moorum_filling'
                      : 'soil_filling',
                quantity: 0,
                unit: 'm³',
              },
            )
          : undefined;
      const display = displayMeasuredVolume(
        volume,
        amount,
        dimensionUnit,
        baseRate,
      );
      return { line, lineIndex, dims, volume, display };
    });
    const quantityUnit = dimensionUnit === 'ft' ? 'CFT' : 'm³';
    const totalGeometryQuantity = geometryRows.reduce(
      (sum, row) => sum + row.display.quantity,
      0,
    );
    const totalGeometryCost = geometryRows.reduce(
      (sum, row) => sum + row.display.amount,
      0,
    );
    const showDepth =
      !isStandardShelves || geometryRows.some((row) => !row.dims.shelfStandard);
    const displayRate = (rate: number) =>
      rate.toLocaleString('en-IN', {
        style: 'currency',
        currency: 'INR',
        minimumFractionDigits: 0,
        maximumFractionDigits: dimensionUnit === 'ft' ? 4 : 2,
      });
    const walls = props.counts.walls?.[stage] ?? [];
    const updateWalls = (rows: WallMeasure[]) =>
      props.onCountsChange({
        ...props.counts,
        walls: { ...props.counts.walls, [stage]: rows },
      });
    const index = props.floors.findIndex((f) => f.name === stage);
    const floor = props.floors[index];
    const current = floor ? props.counts.floors[floor.name] : null;
    const finishes = props.counts.finishes?.[stage];
    const finishDefaults = props.structuralSettings;
    const changeFinishes = (values: Record<string, unknown>) => {
      if (!floor) return;
      props.onCountsChange({
        ...props.counts,
        finishes: {
          ...props.counts.finishes,
          [stage]: {
            rooms: [],
            bathroomLengthFeet: 0,
            bathroomWidthFeet: 0,
            kitchenPlatformFeet: 0,
            railingFeet: 0,
            ...finishes,
            ...values,
          },
        },
      });
    };
    const measuredKitchens =
      finishes?.kitchenMeasurements ??
      Array.from({ length: current?.kitchens ?? 0 }, (_, i) => ({
        id: 'kitchen-default-' + i,
        name: 'Kitchen ' + (i + 1),
        platformFeet: 0,
        platformDepthFeet: 0,
        wallTileFeet: 0,
        wallTileHeightFeet: 0,
      }));
    const updateKitchens = (rows: typeof measuredKitchens) => {
      if (!current) return;
      props.onCountsChange({
        ...props.counts,
        floors: {
          ...props.counts.floors,
          [stage]: { ...current, kitchens: rows.length },
        },
        finishes: {
          ...props.counts.finishes,
          [stage]: {
            rooms: [],
            bathroomLengthFeet: 0,
            bathroomWidthFeet: 0,
            kitchenPlatformFeet: 0,
            railingFeet: 0,
            ...finishes,
            kitchenMeasurements: rows,
          },
        },
      });
    };
    const changeCount = (
      key: keyof NonNullable<typeof current>,
      value: number,
    ) => {
      if (!floor || !current) return;
      props.onCountsChange({
        ...props.counts,
        floors: {
          ...props.counts.floors,
          [floor.name]: { ...current, [key]: Math.round(value) },
        },
      });
    };
    const updateCol = (index: number, patch: Partial<DesignColumnType>) =>
      setColumns(
        drawing.columns.map((col, i) =>
          i === index ? { ...col, ...patch } : col,
        ),
      );
    const updateBeam = (index: number, patch: Partial<DesignBeamType>) =>
      setBeams(
        drawing.beams.map((beam, i) =>
          i === index ? { ...beam, ...patch } : beam,
        ),
      );
    const plinthRows: DesignPlinthBeamType[] = drawing.plinthBeams?.length
      ? drawing.plinthBeams
      : drawing.plinthRunFeet > 0
        ? [
            {
              label: 'PB1',
              count: 1,
              lengthFeet: drawing.plinthRunFeet,
              widthIn:
                drawing.settings?.plinthBeamWidthIn ??
                props.structuralSettings.plinthBeamWidthIn ??
                9,
              depthIn:
                drawing.settings?.plinthBeamDepthIn ??
                props.structuralSettings.plinthBeamDepthIn ??
                12,
              bars: `${drawing.settings?.plinthBeamBarCount ?? props.structuralSettings.plinthBeamBarCount ?? 6}-${drawing.settings?.plinthBeamBarDia ?? props.structuralSettings.plinthBeamBarDia ?? 12}`,
              stirrupDia:
                drawing.settings?.plinthBeamStirrupDia ||
                props.structuralSettings.plinthBeamStirrupDia ||
                props.structuralSettings.beamStirrupDia ||
                8,
              stirrupSpacingIn:
                drawing.settings?.plinthBeamStirrupSpacingIn ||
                props.structuralSettings.plinthBeamStirrupSpacingIn ||
                props.structuralSettings.beamStirrupSpacingIn ||
                6,
            },
          ]
        : [];
    const updatePlinth = (
      rowIndex: number,
      patch: Partial<DesignPlinthBeamType>,
    ) =>
      setPlinthBeams(
        plinthRows.map((row, i) =>
          i === rowIndex ? { ...row, ...patch } : row,
        ),
      );
    const geometryColumnCount =
      7 + Number(showDepth) + (props.canViewCost ? 2 : 0);
    const isColumns = category.key === 'columns';
    const columnCutUnit = editorUnit('ft', dimensionUnit);
    const columnCutFactor = columnCutUnit.factor / 304.8;
    const columnRows = drawing.columns
      .map((col, ci) => ({ col, ci }))
      .filter(({ col }) => columnStageName(col) === stage);
    const columnLines = new Map(
      foundEntries.map(({ line }) => [line.id, line]),
    );
    const columnSchedules = new Map(
      isColumns
        ? [...columnLines.values()].map(
            (line) =>
              [
                line.id,
                (line.columnCuts ?? []).map((cut) => {
                  const matches = columnRows.filter(({ col }) =>
                    columnCutKey(cut, col),
                  );
                  const row = matches.length === 1 ? matches[0] : undefined;
                  const key = row ? columnCutKey(cut, row.col) : '';
                  const override = row?.col.cutOverrides?.[key];
                  return {
                    cut,
                    row,
                    key,
                    override,
                    count: override?.count ?? cut.count,
                    lengthMm: override?.lengthMm ?? cut.lengthMm,
                  };
                }),
              ] as const,
          )
        : [],
    );
    const previousColumnStage =
      stage === props.floors[0]?.name
        ? 'Foundation'
        : props.floors[
            Math.max(0, props.floors.findIndex((f) => f.name === stage) - 1)
          ]?.name;
    const previousColumnRows = drawing.columns.filter(
      (col) => columnStageName(col) === previousColumnStage,
    );
    const stageColumnInput = {
      columns: drawing.columns,
      floors: props.floors,
      footings: drawing.footings ?? [],
      beams: drawing.beams ?? [],
      settings: normalizeStructuralSettings({
        ...props.structuralSettings,
        ...drawing.settings,
      }),
      concreteMix: props.concreteMix,
      steelGrade: props.steelSpec?.grade,
    };

    const isFootings = category.key === 'footings';
    const isBeams = category.key === 'beams';
    const unitControl = (
      <select
        className="boq-editor-unit"
        aria-label="Dimension unit"
        value={dimensionUnit}
        onChange={(event) =>
          setDimensionUnit(event.target.value === 'm' ? 'm' : 'ft')
        }
      >
        <option value="ft">Feet (ft)</option>
        <option value="m">Metres (m)</option>
      </select>
    );
    const hasScheduleToolbar =
      isFootings ||
      isColumns ||
      isBeams ||
      ['plinth', 'slab', 'staircase'].includes(category.key) ||
      (category.key === 'brickwork' && !!floor) ||
      (category.key === 'tiles' && !!current);
    return (
      <BoqEditorUnits unit={dimensionUnit}>
        <div
          className="boq-stage-edit boq-compact-editor"
          key={stage + ':' + category.key}
        >
          {!isGeometry(category.key) && !hasScheduleToolbar && (
            <div className="boq-volume-toolbar">{unitControl}</div>
          )}
          <div className="boq-stage-edit-head">
            <div>
              <strong>Edit {category.label}</strong>
              <small>{stage}</small>
            </div>
            <button
              type="button"
              className="boq-stage-close"
              onClick={() => {
                setEditing(null);
                syncFocusUrl(null);
              }}
              aria-label="Close editor"
            >
              ×
            </button>
          </div>
          {floor &&
            props.legacyCountsNeedReview &&
            !finishes?.countsConfirmed &&
            ['doors', 'electrical', 'plumbing', 'tiles'].includes(
              category.key,
            ) && (
              <label className="boq-stage-scope-toggle">
                <input
                  type="checkbox"
                  checked={false}
                  onChange={() => changeFinishes({ countsConfirmed: true })}
                />
                Confirm existing floor counts against drawings
              </label>
            )}
          {isGeometry(category.key) && (
            <div className="boq-stage-dimensions boq-volume-editor">
              <div className="boq-volume-toolbar">
                {unitControl}
                <button
                  type="button"
                  className="boq-volume-add"
                  disabled={props.busy || props.lines.length >= 500}
                  onClick={() =>
                    props.onAddGeometry(
                      stage,
                      category.key as MeasuredKind,
                      category.label + ' ' + (dimensionRows.length + 1),
                      {
                        count: 1,
                        lengthFeet: 0,
                        widthFeet: 0,
                        depthFeet: 0,
                        ...(isStandardShelves ? { shelfStandard: true } : {}),
                      },
                    )
                  }
                >
                  + Add Item
                </button>
              </div>
              <div className="boq-volume-scroll">
                <table
                  className="boq-volume-table"
                  aria-label={category.label + ' measured items'}
                >
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Description / Location</th>
                      <th>Count</th>
                      <th>
                        {isStandardShelves ? 'Width' : 'Length'} (
                        {dimensionUnit})
                      </th>
                      <th>
                        {isStandardShelves ? 'Height' : 'Width'} (
                        {dimensionUnit})
                      </th>
                      {showDepth && <th>Depth ({dimensionUnit})</th>}
                      <th>Quantity ({quantityUnit})</th>
                      {props.canViewCost && (
                        <>
                          <th>
                            {category.key === 'excavation' ||
                            category.key === 'soil'
                              ? 'Rate'
                              : 'Effective rate'}{' '}
                            / {quantityUnit}
                          </th>
                          <th>Amount</th>
                        </>
                      )}
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {geometryRows.map(
                      (
                        { line, lineIndex, dims, volume, display },
                        rowIndex,
                      ) => {
                        const change = (
                          field:
                            'count' | 'lengthFeet' | 'widthFeet' | 'depthFeet',
                          value: number,
                        ) =>
                          props.onUpdateGeometry(
                            lineIndex,
                            {
                              ...dims,
                              [field]:
                                field === 'count'
                                  ? Math.round(value)
                                  : value / displayFactor,
                            },
                            line.name,
                          );
                        const dimension = (
                          field: 'lengthFeet' | 'widthFeet' | 'depthFeet',
                        ) => (
                          <NumberField
                            key={field + dimensionUnit}
                            label={
                              line.name +
                              ' ' +
                              field +
                              ' (' +
                              dimensionUnit +
                              ')'
                            }
                            feet={dimensionUnit === 'ft'}
                            value={Number(
                              (dims[field] * displayFactor).toFixed(6),
                            )}
                            onChange={(value) => change(field, value)}
                            blankZero
                          />
                        );
                        return (
                          <Fragment key={line.id}>
                            <tr>
                              <td>{rowIndex + 1}</td>
                              <td>
                                <input
                                  aria-label={
                                    category.label +
                                    ' item ' +
                                    (rowIndex + 1) +
                                    ' description'
                                  }
                                  value={line.name}
                                  maxLength={200}
                                  onChange={(event) =>
                                    props.onUpdateGeometry(
                                      lineIndex,
                                      dims,
                                      event.target.value,
                                    )
                                  }
                                />
                              </td>
                              <td>
                                <NumberField
                                  label={line.name + ' count'}
                                  integer
                                  value={dims.count}
                                  onChange={(value) => change('count', value)}
                                />
                              </td>
                              <td>{dimension('lengthFeet')}</td>
                              <td>{dimension('widthFeet')}</td>
                              {showDepth && (
                                <td>
                                  {isStandardShelves && dims.shelfStandard
                                    ? '—'
                                    : dimension('depthFeet')}
                                </td>
                              )}
                              <td>
                                <strong className="boq-volume-qty">
                                  {number(display.quantity)}
                                </strong>
                              </td>
                              {props.canViewCost && (
                                <>
                                  <td className="boq-volume-rate">
                                    {displayRate(display.rate)}
                                  </td>
                                  <td>
                                    <strong className="boq-volume-amount">
                                      {money(display.amount)}
                                    </strong>
                                  </td>
                                </>
                              )}
                              <td>
                                <button
                                  type="button"
                                  className="boq-volume-remove"
                                  aria-label={'Remove ' + line.name}
                                  title={'Remove ' + line.name}
                                  onClick={() =>
                                    props.onRemoveManual(lineIndex)
                                  }
                                >
                                  <svg
                                    viewBox="0 0 24 24"
                                    width="16"
                                    height="16"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.8"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                  >
                                    <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" />
                                  </svg>
                                </button>
                              </td>
                            </tr>
                            {volume.m3 > 0 &&
                              category.key !== 'excavation' &&
                              category.key !== 'soil' && (
                                <tr className="boq-volume-detail">
                                  <td colSpan={geometryColumnCount}>
                                    <details>
                                      <summary>Materials & labour</summary>
                                      <div className="boq-volume-materials">
                                        {line.outputs
                                          .filter((output) => output.material)
                                          .map((output, index) => (
                                            <div key={index}>
                                              <span>{output.name}</span>
                                              <span>
                                                {number(output.quantity)}{' '}
                                                {output.unit}
                                              </span>
                                              {props.canViewCost && (
                                                <strong>
                                                  {money(priced(output))}
                                                </strong>
                                              )}
                                            </div>
                                          ))}
                                      </div>
                                    </details>
                                    {['sajjas', 'shelves'].includes(
                                      category.key,
                                    ) &&
                                      !dims.shelfStandard && (
                                        <BoqSmallRccSteelEditor
                                          rows={dims.steelSets ?? []}
                                          onChange={(steelSets) =>
                                            props.onUpdateGeometry(
                                              lineIndex,
                                              { ...dims, steelSets },
                                              line.name,
                                            )
                                          }
                                        />
                                      )}
                                  </td>
                                </tr>
                              )}
                          </Fragment>
                        );
                      },
                    )}
                    {!geometryRows.length && (
                      <tr>
                        <td
                          colSpan={geometryColumnCount}
                          className="boq-volume-empty"
                        >
                          No measured items
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="boq-volume-total">
                <strong>Total {category.label}</strong>
                <span>
                  {number(totalGeometryQuantity)} {quantityUnit}
                </span>
                {props.canViewCost && <b>{money(totalGeometryCost)}</b>}
              </div>
            </div>
          )}
          {category.key === 'brickwork' && floor && (
            <div className="boq-stage-dimensions">
              <div className="boq-volume-toolbar">
                {unitControl}
                <button
                  className="boq-volume-add"
                  type="button"
                  disabled={
                    !(
                      wallDraft.lengthFeet > 0 &&
                      wallDraft.heightFeet > 0 &&
                      wallDraft.count > 0
                    )
                  }
                  onClick={() => {
                    updateWalls([
                      ...walls,
                      {
                        ...wallDraft,
                        id: 'wall-' + Date.now().toString(36),
                        name:
                          wallDraft.name.trim() || 'Wall ' + (walls.length + 1),
                      },
                    ]);
                    setWallDraft({
                      id: 'new',
                      name: '',
                      location: 'external',
                      count: 1,
                      lengthFeet: 0,
                      heightFeet: 0,
                      thicknessIn: 9,
                    });
                  }}
                >
                  + Add Item
                </button>
              </div>
              {walls.some((wall) => wall.location === 'external') &&
                props.floors.some(
                  (floor) => floor.name !== stage && !isPenthouseFloor(floor),
                ) && (
                  <button
                    type="button"
                    className="boq-stage-outline"
                    onClick={() =>
                      props.onCountsChange({
                        ...props.counts,
                        walls: copyExteriorWallsToFullFloors(
                          props.floors,
                          props.counts.walls,
                          stage,
                        ),
                      })
                    }
                  >
                    Copy measured external walls to other full floors
                  </button>
                )}
              <div className="boq-stage-subcard">
                <div className="boq-stage-subhead">
                  <strong>New wall</strong>
                </div>
                <div className="boq-stage-input-grid">
                  <InputText
                    label="Wall reference"
                    value={wallDraft.name}
                    placeholder="W1, internal room 2"
                    onChange={(v) =>
                      setWallDraft((prior) => ({ ...prior, name: v }))
                    }
                  />
                  <label className="boq-stage-field">
                    <span>Wall location</span>
                    <select
                      value={wallDraft.location}
                      onChange={(e) =>
                        setWallDraft((prior) => ({
                          ...prior,
                          location:
                            e.target.value === 'internal'
                              ? 'internal'
                              : 'external',
                          thicknessIn: e.target.value === 'internal' ? 4.5 : 9,
                        }))
                      }
                    >
                      <option value="external">External</option>
                      <option value="internal">Internal</option>
                    </select>
                  </label>
                  <InputNumber
                    label="Same walls (nos)"
                    value={wallDraft.count}
                    onChange={(v) =>
                      setWallDraft((prior) => ({
                        ...prior,
                        count: Math.round(v),
                      }))
                    }
                  />
                  <InputNumber
                    label="Length"
                    unit="ft"
                    value={wallDraft.lengthFeet}
                    onChange={(v) =>
                      setWallDraft((prior) => ({ ...prior, lengthFeet: v }))
                    }
                  />
                  <InputNumber
                    label="Height"
                    unit="ft"
                    value={wallDraft.heightFeet}
                    onChange={(v) =>
                      setWallDraft((prior) => ({ ...prior, heightFeet: v }))
                    }
                  />
                  <InputNumber
                    label="Thickness"
                    unit="in"
                    value={wallDraft.thicknessIn}
                    onChange={(v) =>
                      setWallDraft((prior) => ({ ...prior, thicknessIn: v }))
                    }
                  />
                </div>
              </div>
              <div className="boq-volume-scroll">
                <table
                  className="boq-volume-table boq-wall-table"
                  aria-label="Measured walls"
                >
                  <thead>
                    <tr>
                      <th>Wall</th>
                      <th>Location</th>
                      <th>Count</th>
                      <th>Length ({dimensionUnit})</th>
                      <th>Height ({dimensionUnit})</th>
                      <th>
                        Thickness ({editorUnit('in', dimensionUnit).unit})
                      </th>
                      <th>
                        Gross area ({editorUnit('sqft', dimensionUnit).unit})
                      </th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {walls.map((wall, wallIndex) => {
                      const update = (patch: Partial<WallMeasure>) =>
                        updateWalls(
                          walls.map((row, i) =>
                            i === wallIndex ? { ...row, ...patch } : row,
                          ),
                        );
                      const factor = editorUnit('ft', dimensionUnit).factor;
                      return (
                        <tr key={wall.id}>
                          <td>
                            <input
                              aria-label={
                                'Wall ' + (wallIndex + 1) + ' reference'
                              }
                              value={wall.name}
                              onChange={(event) =>
                                update({ name: event.target.value })
                              }
                            />
                          </td>
                          <td>
                            <select
                              aria-label={wall.name + ' location'}
                              value={wall.location}
                              onChange={(event) =>
                                update({
                                  location:
                                    event.target.value === 'internal'
                                      ? 'internal'
                                      : 'external',
                                })
                              }
                            >
                              <option value="external">External</option>
                              <option value="internal">Internal</option>
                            </select>
                          </td>
                          <td>
                            <NumberField
                              label={wall.name + ' count'}
                              value={wall.count}
                              integer
                              onChange={(count) => update({ count })}
                            />
                          </td>
                          <td>
                            <NumberField
                              key={'length' + dimensionUnit}
                              label={wall.name + ' length'}
                              value={Number(
                                (wall.lengthFeet * factor).toFixed(6),
                              )}
                              feet={dimensionUnit === 'ft'}
                              onChange={(value) =>
                                update({ lengthFeet: value / factor })
                              }
                            />
                          </td>
                          <td>
                            <NumberField
                              key={'height' + dimensionUnit}
                              label={wall.name + ' height'}
                              value={Number(
                                (wall.heightFeet * factor).toFixed(6),
                              )}
                              feet={dimensionUnit === 'ft'}
                              onChange={(value) =>
                                update({ heightFeet: value / factor })
                              }
                            />
                          </td>
                          <td>
                            <NumberField
                              key={'thickness' + dimensionUnit}
                              label={
                                wall.name +
                                ' thickness (' +
                                editorUnit('in', dimensionUnit).unit +
                                ')'
                              }
                              value={Number(
                                (
                                  wall.thicknessIn *
                                  editorUnit('in', dimensionUnit).factor
                                ).toFixed(6),
                              )}
                              onChange={(value) =>
                                update({
                                  thicknessIn:
                                    value /
                                    editorUnit('in', dimensionUnit).factor,
                                })
                              }
                            />
                          </td>
                          <td>
                            <strong className="boq-volume-qty">
                              {number(
                                wall.count *
                                  wall.lengthFeet *
                                  wall.heightFeet *
                                  editorUnit('sqft', dimensionUnit).factor,
                              )}
                            </strong>
                          </td>
                          <td>
                            <BoqRemove
                              label={'Remove ' + wall.name}
                              onClick={() =>
                                updateWalls(
                                  walls.filter((_, i) => i !== wallIndex),
                                )
                              }
                            />
                          </td>
                        </tr>
                      );
                    })}
                    {!walls.length && (
                      <tr>
                        <td colSpan={8} className="boq-volume-empty">
                          No measured walls
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {isFootings && (
            <BoqFootingEditor
              unitControl={unitControl}
              footings={drawing.footings ?? []}
              coverMm={
                drawing.settings?.coverFootingMm ||
                drawing.settings?.coverMm ||
                props.structuralSettings.coverFootingMm ||
                props.structuralSettings.coverMm
              }
              stockFeet={
                drawing.settings?.stockBarFeet ??
                props.structuralSettings.stockBarFeet
              }
              onCoverChange={(value) => setSetting('coverFootingMm', value)}
              onStockChange={(value) => setSetting('stockBarFeet', value)}
              columnLabels={drawing.columns.map((col) => col.label)}
              onChange={setFootings}
            />
          )}
          {isColumns && (
            <>
              <div className="boq-volume-toolbar">
                {unitControl}
                <button
                  type="button"
                  className="boq-volume-add"
                  disabled={columnRows.length >= 20}
                  onClick={() =>
                    setColumns([
                      ...drawing.columns,
                      newColumn(columnRows.length, stage),
                    ])
                  }
                >
                  + Add column type
                </button>
              </div>
              <div className="boq-column-defaults">
                <div className="boq-column-spec">
                  <strong>Column defaults</strong>
                  <span>
                    M{gradeForMember(props.concreteMix, 'Column')} ·{' '}
                    {props.steelSpec?.grade || 'Steel grade pending'}
                  </span>
                </div>
                <InputNumber
                  label="Column concrete cover"
                  unit="mm"
                  value={
                    drawing.settings?.coverColumnMm ||
                    drawing.settings?.coverMm ||
                    props.structuralSettings.coverColumnMm ||
                    props.structuralSettings.coverMm
                  }
                  onChange={(value) => setSetting('coverColumnMm', value)}
                />
              </div>
              {stage !== 'Foundation' &&
                !columnRows.length &&
                previousColumnRows.length > 0 && (
                  <button
                    type="button"
                    className="boq-stage-outline"
                    onClick={() =>
                      setColumns([
                        ...drawing.columns,
                        ...previousColumnRows.map((col) => ({
                          ...col,
                          stage,
                          terminates: false,
                          heightFeet: undefined,
                          cutOverrides: undefined,
                          bbs: col.bbs?.footingRef
                            ? { footingRef: col.bbs.footingRef }
                            : {},
                        })),
                      ])
                    }
                  >
                    Copy column details from {previousColumnStage}
                  </button>
                )}
              {columnRows.map(({ col, ci }) => {
                const automaticHeight = columnEntryHeightFeet(
                  stageColumnInput,
                  {
                    ...col,
                    heightFeet: undefined,
                  },
                );
                const heightUnit = editorUnit('ft', dimensionUnit);
                const canStopAtFloor =
                  stage !== 'Foundation' && stage !== props.floors.at(-1)?.name;
                return (
                  <div
                    className="boq-stage-subcard boq-column-card"
                    key={ci}
                    id={`column-${encodeURIComponent(stage)}-${encodeURIComponent(col.label)}`}
                  >
                    <div className="boq-stage-subhead">
                      <strong>{col.label || 'Column ' + (ci + 1)}</strong>
                      <BoqRemove
                        label={`Remove column type ${ci + 1}`}
                        onClick={() =>
                          setColumns(drawing.columns.filter((_, i) => i !== ci))
                        }
                      />
                    </div>
                    <div className="boq-stage-input-grid boq-column-top-grid">
                      <InputText
                        label="Column IDs"
                        value={col.label}
                        onChange={(value) => updateCol(ci, { label: value })}
                      />
                      <InputNumber
                        label="Similar columns"
                        value={col.count}
                        onChange={(value) =>
                          updateCol(ci, { count: Math.round(value) })
                        }
                      />
                      <InputNumber
                        label="Width"
                        unit="in"
                        value={col.widthIn}
                        onChange={(value) => updateCol(ci, { widthIn: value })}
                      />
                      <InputNumber
                        label="Depth"
                        unit="in"
                        value={col.depthIn}
                        onChange={(value) => updateCol(ci, { depthIn: value })}
                      />
                      <label className="boq-stage-field">
                        <span>Height ({heightUnit.unit})</span>
                        <NumberField
                          key={heightUnit.unit}
                          label={`${col.label} column height (${heightUnit.unit})`}
                          feet={heightUnit.unit === 'ft'}
                          blankZero
                          value={Number(
                            ((col.heightFeet ?? 0) * heightUnit.factor).toFixed(
                              6,
                            ),
                          )}
                          placeholder={
                            automaticHeight === undefined
                              ? 'Enter height'
                              : `Auto: ${Number((automaticHeight * heightUnit.factor).toFixed(3))}`
                          }
                          onChange={(value) =>
                            updateCol(ci, {
                              heightFeet:
                                value > 0
                                  ? value / heightUnit.factor
                                  : undefined,
                            })
                          }
                        />
                      </label>
                    </div>
                    <div className="boq-column-rebar-row">
                      <div className="boq-column-bars">
                        <strong>Main bars</strong>
                        <BarsPicker
                          label={col.label + ' reinforcement'}
                          value={col.bars}
                          onChange={(bars) => updateCol(ci, { bars })}
                        />
                      </div>
                      <InputNumber
                        label="Ring diameter"
                        unit="mm"
                        value={col.tieDia}
                        onChange={(value) => updateCol(ci, { tieDia: value })}
                      />
                      <InputNumber
                        label="Ring spacing"
                        unit="in"
                        value={col.tieSpacingIn}
                        onChange={(value) =>
                          updateCol(ci, { tieSpacingIn: value })
                        }
                      />
                      <label className="boq-stage-field">
                        <span>Rings per level</span>
                        <select
                          aria-label={`${col.label} rings per level`}
                          value={col.ringsPerLevel ?? 1}
                          onChange={(event) =>
                            updateCol(ci, {
                              ringsPerLevel: event.target.value === '2' ? 2 : 1,
                            })
                          }
                        >
                          <option value={1}>1 ring</option>
                          <option value={2}>2 rings</option>
                        </select>
                      </label>
                      <label className="boq-stage-field">
                        <span>Cross-ties per level</span>
                        <NumberField
                          label="Cross-ties per level"
                          integer
                          max={30000}
                          value={col.bbs?.crossTieCount ?? 0}
                          onChange={(crossTieCount) =>
                            updateCol(ci, {
                              bbs: { ...col.bbs, crossTieCount },
                            })
                          }
                        />
                      </label>
                    </div>
                    {canStopAtFloor && (
                      <label className="boq-column-stop">
                        <input
                          type="checkbox"
                          checked={col.terminates ?? false}
                          onChange={(event) =>
                            updateCol(ci, { terminates: event.target.checked })
                          }
                        />
                        Stops at this floor
                      </label>
                    )}
                  </div>
                );
              })}
            </>
          )}
          {isBeams && (
            <>
              <div className="boq-volume-toolbar">
                {unitControl}
                <button
                  type="button"
                  className="boq-volume-add"
                  onClick={() =>
                    setBeams([
                      ...drawing.beams,
                      newBeam(drawing.beams.length, props.floors.length),
                    ])
                  }
                >
                  + Add beam type
                </button>
              </div>
              {drawing.beams.map((beam, bi) => (
                <div className="boq-stage-subcard" key={bi}>
                  <div className="boq-stage-subhead">
                    <strong>{beam.label}</strong>
                    <BoqRemove
                      label={`Remove beam type ${bi + 1}`}
                      onClick={() =>
                        setBeams(drawing.beams.filter((_, i) => i !== bi))
                      }
                    />
                  </div>
                  <div className="boq-stage-input-grid">
                    <InputText
                      label="Beam type"
                      value={beam.label}
                      onChange={(value) => updateBeam(bi, { label: value })}
                    />
                    <InputNumber
                      label="Width"
                      unit="in"
                      value={beam.widthIn}
                      onChange={(value) => updateBeam(bi, { widthIn: value })}
                    />
                    <InputNumber
                      label="Depth"
                      unit="in"
                      value={beam.depthIn}
                      onChange={(value) => updateBeam(bi, { depthIn: value })}
                    />
                    <div className="boq-beam-rebar-groups">
                      <BoqAdvanced label="Main reinforcement">
                        <BarsPicker
                          label={beam.label + ' reinforcement'}
                          value={beam.bars}
                          onChange={(bars) => updateBeam(bi, { bars })}
                        />
                      </BoqAdvanced>
                    </div>
                    <InputNumber
                      label="Stirrup diameter"
                      unit="mm"
                      value={beam.stirrupDia}
                      onChange={(value) =>
                        updateBeam(bi, { stirrupDia: value })
                      }
                    />
                    <InputNumber
                      label="Stirrup spacing"
                      unit="in"
                      value={beam.stirrupSpacingIn}
                      onChange={(value) =>
                        updateBeam(bi, { stirrupSpacingIn: value })
                      }
                    />
                    <InputNumber
                      label="Same beams on this floor (nos, 0 = legacy total run)"
                      value={beam.countsByFloor?.[index] ?? 0}
                      onChange={(value) => {
                        const newCount = Math.max(0, Math.round(value));
                        const oldCount = beam.countsByFloor?.[index] ?? 0;
                        updateBeam(bi, {
                          countsByFloor: props.floors.map((_, i) =>
                            i === index
                              ? newCount
                              : (beam.countsByFloor?.[i] ?? 0),
                          ),
                          runFeet: props.floors.map((_, i) =>
                            i === index
                              ? beamTotalRunAfterCountChange(
                                  beam.runFeet[i] ?? 0,
                                  oldCount,
                                  newCount,
                                )
                              : (beam.runFeet[i] ?? 0),
                          ),
                        });
                      }}
                    />
                    <InputNumber
                      label={
                        beam.countsByFloor?.[index]
                          ? 'Each beam length'
                          : 'Total beam running length'
                      }
                      unit="ft"
                      value={
                        beam.countsByFloor?.[index]
                          ? (beam.runFeet[index] ?? 0) /
                            beam.countsByFloor[index]!
                          : (beam.runFeet[index] ?? 0)
                      }
                      onChange={(value) =>
                        updateBeam(bi, {
                          runFeet: props.floors.map((_, i) =>
                            i === index
                              ? value * (beam.countsByFloor?.[index] || 1)
                              : (beam.runFeet[i] ?? 0),
                          ),
                        })
                      }
                    />
                    {(beam.countsByFloor?.[index] ?? 0) > 0 && (
                      <small className="boq-structural-inline-total">
                        {number(
                          (beam.runFeet[index] ?? 0) *
                            editorUnit('rft', dimensionUnit).factor,
                        )}{' '}
                        {editorUnit('rft', dimensionUnit).unit} total
                      </small>
                    )}
                  </div>
                </div>
              ))}
            </>
          )}
          {category.key === 'plinth' && (
            <div className="boq-plinth-schedule">
              <div className="boq-volume-toolbar">
                {unitControl}
                <button
                  type="button"
                  className="boq-volume-add"
                  onClick={() =>
                    setPlinthBeams([
                      ...plinthRows,
                      {
                        label: `PB${plinthRows.length + 1}`,
                        count: 1,
                        lengthFeet: 0,
                        widthIn:
                          drawing.settings?.plinthBeamWidthIn ??
                          props.structuralSettings.plinthBeamWidthIn ??
                          9,
                        depthIn:
                          drawing.settings?.plinthBeamDepthIn ??
                          props.structuralSettings.plinthBeamDepthIn ??
                          12,
                        bars: '',
                        stirrupDia:
                          drawing.settings?.plinthBeamStirrupDia ??
                          props.structuralSettings.plinthBeamStirrupDia ??
                          8,
                        stirrupSpacingIn:
                          drawing.settings?.plinthBeamStirrupSpacingIn ??
                          props.structuralSettings.plinthBeamStirrupSpacingIn ??
                          6,
                      },
                    ])
                  }
                >
                  + Add plinth beam type
                </button>
              </div>
              <BoqAdvanced label="Calculation details">
                <p>
                  Enter continuous beam runs; end anchorage is added once at
                  each end. Main-bar anchorage and stock-join laps follow the
                  selected concrete and steel grades. Stirrups use the entered
                  spacing, centreline perimeter and two hook tails. Procurement
                  compares shorter main-bar cuts and includes every additional
                  overlap. Splice locations are not prescribed. These are BOQ
                  cutting allowances; exact bend-radius corrections are not
                  included.
                </p>
              </BoqAdvanced>
              {plinthRows.map((beam, bi) => (
                <section className="boq-stage-subcard" key={bi}>
                  <div className="boq-stage-subhead">
                    <strong>{beam.label || `PB${bi + 1}`}</strong>
                    <BoqRemove
                      label={`Remove plinth beam type ${bi + 1}`}
                      onClick={() =>
                        setPlinthBeams(plinthRows.filter((_, i) => i !== bi))
                      }
                    />
                  </div>
                  <div className="boq-stage-input-grid">
                    <InputText
                      label="Beam type"
                      value={beam.label}
                      onChange={(label) => updatePlinth(bi, { label })}
                    />
                    <InputNumber
                      label="Identical beams (nos)"
                      value={beam.count}
                      onChange={(count) =>
                        updatePlinth(bi, { count: Math.round(count) })
                      }
                    />
                    <InputNumber
                      label="Each beam length"
                      unit="ft"
                      value={beam.lengthFeet}
                      onChange={(lengthFeet) =>
                        updatePlinth(bi, { lengthFeet })
                      }
                    />
                    <InputNumber
                      label="Beam width"
                      unit="in"
                      value={beam.widthIn}
                      onChange={(widthIn) => updatePlinth(bi, { widthIn })}
                    />
                    <InputNumber
                      label="Beam depth"
                      unit="in"
                      value={beam.depthIn}
                      onChange={(depthIn) => updatePlinth(bi, { depthIn })}
                    />
                    <div className="boq-beam-rebar-groups">
                      <BoqAdvanced label="Main reinforcement">
                        <BarsPicker
                          label={`Plinth ${beam.label || `PB${bi + 1}`}`}
                          value={beam.bars}
                          onChange={(bars) => updatePlinth(bi, { bars })}
                        />
                      </BoqAdvanced>
                    </div>
                    <InputNumber
                      label="Stirrup diameter"
                      unit="mm"
                      value={beam.stirrupDia}
                      onChange={(stirrupDia) =>
                        updatePlinth(bi, { stirrupDia })
                      }
                    />
                    <InputNumber
                      label="Stirrup spacing"
                      unit="in"
                      value={beam.stirrupSpacingIn}
                      onChange={(stirrupSpacingIn) =>
                        updatePlinth(bi, { stirrupSpacingIn })
                      }
                    />
                  </div>
                  <small className="boq-plinth-run">
                    {number(
                      beam.count *
                        beam.lengthFeet *
                        editorUnit('rft', dimensionUnit).factor,
                    )}{' '}
                    {editorUnit('rft', dimensionUnit).unit} total
                  </small>
                </section>
              ))}
            </div>
          )}
          {category.key === 'slab' && (
            <>
              <BoqSlabScheduleEditor
                unitControl={unitControl}
                floor={stage}
                panels={(drawing.slabPanels ?? []).filter(
                  (panel) => panel.floor === stage,
                )}
                onChange={(panels) => setSlabPanels(stage, panels)}
              />
              {!drawing.slabPanels?.some((panel) => panel.floor === stage) && (
                <div className="boq-stage-input-grid">
                  {floor && (
                    <>
                      <InputNumber
                        label="Length"
                        unit="ft"
                        value={floor.lengthFeet}
                        onChange={(value) =>
                          props.onFloorChange(
                            props.floors.map((f, i) =>
                              i === index ? { ...f, lengthFeet: value } : f,
                            ),
                          )
                        }
                      />
                      <InputNumber
                        label="Width"
                        unit="ft"
                        value={floor.widthFeet}
                        onChange={(value) =>
                          props.onFloorChange(
                            props.floors.map((f, i) =>
                              i === index ? { ...f, widthFeet: value } : f,
                            ),
                          )
                        }
                      />
                      <InputNumber
                        label="Floor height"
                        unit="ft"
                        value={floor.heightFeet}
                        onChange={(value) =>
                          props.onFloorChange(
                            props.floors.map((f, i) =>
                              i === index
                                ? {
                                    ...f,
                                    heightFeet: value,
                                    heightAssumed: false,
                                  }
                                : f,
                            ),
                          )
                        }
                      />
                    </>
                  )}
                  {fieldFor(
                    'slabThicknessIn',
                    'Slab thickness',
                    SLAB_FIELD_DEFAULTS.slabThicknessIn,
                  )}
                  {fieldFor(
                    'slabMainDia',
                    'Main bar diameter',
                    SLAB_FIELD_DEFAULTS.slabMainDia,
                    'mm',
                  )}
                  {fieldFor(
                    'slabMainSpacingIn',
                    'Main bar spacing',
                    SLAB_FIELD_DEFAULTS.slabMainSpacingIn,
                  )}
                  {fieldFor(
                    'slabDistDia',
                    'Distribution bar',
                    SLAB_FIELD_DEFAULTS.slabDistDia,
                    'mm',
                  )}
                  {fieldFor(
                    'slabDistSpacingIn',
                    'Distribution spacing',
                    SLAB_FIELD_DEFAULTS.slabDistSpacingIn,
                  )}
                  {!slabConfirmed && (
                    <button
                      type="button"
                      className="boq-stage-outline"
                      onClick={() =>
                        props.onDesignChange({
                          ...drawing,
                          settings: {
                            ...drawing.settings,
                            ...shownSlabSettings(),
                          },
                        })
                      }
                    >
                      Confirm slab details
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          {category.key === 'staircase' && (
            <>
              <BoqStaircaseScheduleEditor
                unitControl={unitControl}
                floor={stage}
                stairs={(drawing.staircases ?? []).filter(
                  (stair) => stair.floor === stage,
                )}
                onChange={(stairs) => setStairs(stage, stairs)}
              />
              {!drawing.staircases?.some((stair) => stair.floor === stage) && (
                <div className="boq-stage-input-grid">
                  {fieldFor('stairWidthFeet', 'Stair width', 3.5, 'ft')}
                  {fieldFor('stairRiserIn', 'Riser', 6)}
                  {fieldFor('stairTreadIn', 'Tread', 10)}
                  {fieldFor('stairWaistIn', 'Waist slab', 6)}
                  {fieldFor('stairMainDia', 'Main bar', 12, 'mm')}
                  {fieldFor('stairBarSpacingIn', 'Bar spacing', 6)}
                </div>
              )}
            </>
          )}
          {current && category.key === 'doors' && (
            <div className="boq-stage-input-grid">
              {(
                [
                  ['mainDoors', 'Main doors'],
                  ['internalDoors', 'Internal doors'],
                  ['bathroomDoors', 'Bathroom doors'],
                  ['poojaDoors', 'Pooja doors'],
                  ['windows', 'Windows'],
                  ['ventilators', 'Ventilators'],
                  ['rollingShutters', 'Rolling shutters'],
                ] as const
              ).map(([key, label]) => (
                <InputNumber
                  key={key}
                  label={label ?? ''}
                  value={current[key as keyof typeof current]}
                  onChange={(value) =>
                    changeCount(key as keyof typeof current, value)
                  }
                />
              ))}
            </div>
          )}
          {current && category.key === 'tiles' && (
            <div className="boq-stage-dimensions">
              <h4>Flooring & kitchens</h4>
              <div className="boq-volume-toolbar">
                {unitControl}
                <button
                  type="button"
                  className="boq-volume-add"
                  onClick={() =>
                    updateKitchens([
                      ...measuredKitchens,
                      {
                        id: 'kitchen-' + Date.now().toString(36),
                        name: 'Kitchen ' + (measuredKitchens.length + 1),
                        platformFeet: 0,
                        platformDepthFeet: 0,
                        wallTileFeet: 0,
                        wallTileHeightFeet: 0,
                      },
                    ])
                  }
                >
                  ＋ Add kitchen
                </button>
              </div>
              <div className="boq-stage-input-grid">
                <InputNumber
                  label="Room flooring area"
                  unit="sqft"
                  value={finishes?.roomFlooringSqft ?? 0}
                  onChange={(value) =>
                    changeFinishes({ roomFlooringSqft: value, rooms: [] })
                  }
                />
                <InputNumber
                  label="Parking flooring area"
                  unit="sqft"
                  value={finishes?.parkingFlooringSqft ?? 0}
                  onChange={(value) =>
                    changeFinishes({ parkingFlooringSqft: value })
                  }
                />
                <InputText
                  label="Bathroom sizes (L × W, ft)"
                  value={finishes?.bathroomSizes ?? ''}
                  placeholder="7×5, 6×4"
                  onChange={(value) => changeFinishes({ bathroomSizes: value })}
                />
                <InputNumber
                  label="Bathroom wall tile height"
                  unit="ft"
                  value={finishes?.bathroomTileHeightFeet ?? 0}
                  onChange={(value) =>
                    changeFinishes({ bathroomTileHeightFeet: value })
                  }
                />
                <InputNumber
                  label="Tile & granite wastage"
                  unit="%"
                  value={
                    finishes?.tileWastagePercent ??
                    finishDefaults.tileWastagePercent
                  }
                  onChange={(value) =>
                    changeFinishes({
                      tileWastagePercent: Math.max(0, Math.min(30, value)),
                    })
                  }
                />
              </div>
              <label className="boq-stage-scope-toggle">
                <input
                  type="checkbox"
                  checked={finishes?.excludeRoomFlooring === true}
                  onChange={(event) =>
                    changeFinishes({
                      excludeRoomFlooring: event.target.checked,
                    })
                  }
                />
                No room floor tiles on this floor
              </label>
              {measuredKitchens.map((kitchen, kitchenIndex) => {
                const update = (patch: Partial<typeof kitchen>) =>
                  updateKitchens(
                    measuredKitchens.map((row, i) =>
                      i === kitchenIndex ? { ...row, ...patch } : row,
                    ),
                  );
                return (
                  <div className="boq-stage-subcard" key={kitchen.id}>
                    <div className="boq-stage-subhead">
                      <strong>
                        {kitchen.name || 'Kitchen ' + (kitchenIndex + 1)}
                      </strong>
                      <BoqRemove
                        label={'Remove ' + kitchen.name}
                        onClick={() =>
                          updateKitchens(
                            measuredKitchens.filter(
                              (_, i) => i !== kitchenIndex,
                            ),
                          )
                        }
                      />
                    </div>
                    <div className="boq-stage-input-grid">
                      <InputText
                        label="Kitchen reference"
                        value={kitchen.name}
                        onChange={(value) => update({ name: value })}
                      />
                      <InputNumber
                        label="Platform length"
                        unit="ft"
                        value={kitchen.platformFeet}
                        onChange={(value) => update({ platformFeet: value })}
                      />
                      <InputNumber
                        label="Granite depth"
                        unit="ft"
                        value={kitchen.platformDepthFeet}
                        onChange={(value) =>
                          update({ platformDepthFeet: value })
                        }
                      />
                      <InputNumber
                        label="Wall tile length"
                        unit="ft"
                        value={kitchen.wallTileFeet}
                        onChange={(value) => update({ wallTileFeet: value })}
                      />
                      <InputNumber
                        label="Wall tile height"
                        unit="ft"
                        value={kitchen.wallTileHeightFeet}
                        onChange={(value) =>
                          update({ wallTileHeightFeet: value })
                        }
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {floor && category.key === 'staircase' && (
            <div className="boq-stage-dimensions">
              <h4>Staircase finishes on {stage}</h4>
              <div className="boq-stage-input-grid">
                <InputNumber
                  label="Staircase granite"
                  unit="sqft"
                  value={finishes?.staircaseGraniteSqft ?? 0}
                  onChange={(value) =>
                    changeFinishes({ staircaseGraniteSqft: value })
                  }
                />
                <InputNumber
                  label="SS railing"
                  unit="rft"
                  value={finishes?.railingFeet ?? 0}
                  onChange={(value) => changeFinishes({ railingFeet: value })}
                />
              </div>
            </div>
          )}
          {current && category.key === 'painting' && (
            <div className="boq-stage-input-grid">
              <InputNumber
                label="Ceiling painting area"
                unit="sqft"
                value={finishes?.ceilingPaintSqft ?? 0}
                onChange={(value) =>
                  changeFinishes({ ceilingPaintSqft: value })
                }
              />
            </div>
          )}
          {current && category.key === 'plaster' && (
            <div className="boq-stage-dimensions">
              <h4>Plastering from measured walls — {stage}</h4>
              <div className="boq-stage-input-grid">
                <label className="boq-stage-field">
                  <span>Internal plaster coats</span>
                  <select
                    value={finishes?.internalPlasterCoats ?? 1}
                    onChange={(event) =>
                      changeFinishes({
                        internalPlasterCoats:
                          event.target.value === '2' ? 2 : 1,
                      })
                    }
                  >
                    <option value={1}>Single coat</option>
                    <option value={2}>Double coat</option>
                  </select>
                </label>
                <label className="boq-stage-field">
                  <span>External plaster coats</span>
                  <select
                    value={finishes?.externalPlasterCoats ?? 1}
                    onChange={(event) =>
                      changeFinishes({
                        externalPlasterCoats:
                          event.target.value === '2' ? 2 : 1,
                      })
                    }
                  >
                    <option value={1}>Single coat</option>
                    <option value={2}>Double coat</option>
                  </select>
                </label>
              </div>
              {!props.counts.walls?.[stage]?.length && (
                <p className="boq-guided-warning" role="status">
                  Wall measurements pending.
                </p>
              )}
            </div>
          )}
          {current && category.key === 'plumbing' && (
            <div className="boq-stage-dimensions">
              <h4>Plumbing scope for {stage}</h4>
              <div className="boq-stage-input-grid">
                <InputNumber
                  label="Bathrooms"
                  value={current.bathrooms}
                  onChange={(value) => changeCount('bathrooms', value)}
                />
                <InputNumber
                  label="Kitchens"
                  value={current.kitchens}
                  onChange={(value) => {
                    if (finishes?.kitchenMeasurements)
                      updateKitchens(
                        Array.from(
                          { length: Math.round(value) },
                          (_, i) =>
                            measuredKitchens[i] ?? {
                              id:
                                'kitchen-' + Date.now().toString(36) + '-' + i,
                              name: 'Kitchen ' + (i + 1),
                              platformFeet: 0,
                              platformDepthFeet: 0,
                              wallTileFeet: 0,
                              wallTileHeightFeet: 0,
                            },
                        ),
                      );
                    else changeCount('kitchens', value);
                  }}
                />
              </div>
            </div>
          )}
          {current && category.key === 'electrical' && (
            <div className="boq-stage-dimensions">
              <h4>Electrical points on {stage}</h4>
              <div className="boq-stage-input-grid">
                {(
                  [
                    ['lightPoints', 'Light points'],
                    ['fanPoints', 'Fan points'],
                    ['socketPoints', 'Sockets'],
                    ['powerPoints', '16A power points'],
                  ] as const
                ).map(([key, label]) => (
                  <InputNumber
                    key={key}
                    label={label}
                    value={current[key]}
                    onChange={(value) => changeCount(key, value)}
                  />
                ))}
              </div>
            </div>
          )}
          {current &&
            (category.key === 'electrical' || category.key === 'plumbing') && (
              <div className="boq-stage-dimensions">
                <h4>Measured materials</h4>
                <div className="boq-stage-input-grid">
                  {MEASURED_SERVICE_FIELDS.filter(
                    (field) => field.group === category.key,
                  ).map((field) => (
                    <InputNumber
                      key={field.material}
                      label={field.name}
                      unit={field.inputUnit}
                      value={
                        finishes?.serviceMeasurements?.[field.material] ?? 0
                      }
                      onChange={(value) =>
                        changeFinishes({
                          serviceMeasurements: {
                            ...finishes?.serviceMeasurements,
                            [field.material]:
                              field.inputUnit === 'nos' ||
                              field.inputUnit === 'lot'
                                ? Math.round(value)
                                : value,
                          },
                        })
                      }
                    />
                  ))}
                </div>
              </div>
            )}
          {current && category.key === 'doors' && (
            <div className="boq-stage-subcard">
              <h4>Door, window and ventilator sizes from drawing</h4>
              <div className="boq-stage-input-grid">
                {(
                  [
                    ['mainDoors', 'Main doors (external)'],
                    ['internalDoors', 'Room doors (internal)'],
                    ['bathroomDoors', 'Bathroom doors (internal)'],
                    ['poojaDoors', 'Pooja doors (internal)'],
                    ['ventilators', 'Ventilators (external)'],
                    ['rollingShutters', 'Rolling shutters (external)'],
                  ] as const
                ).map(([key, label]) => (
                  <InputText
                    key={key}
                    label={label}
                    value={props.counts.doorSizes?.[stage]?.[key] ?? ''}
                    placeholder="e.g. 2×3×7"
                    onChange={(value) =>
                      props.onCountsChange({
                        ...props.counts,
                        doorSizes: {
                          ...props.counts.doorSizes,
                          [stage]: {
                            ...props.counts.doorSizes?.[stage],
                            [key]: value,
                          },
                        },
                      })
                    }
                  />
                ))}
                <InputText
                  label="Windows (nos × W × H, ft)"
                  value={props.counts.windowSizes?.[stage] ?? ''}
                  placeholder="e.g. 2×4×4, 3×4×5"
                  onChange={(value) =>
                    props.onCountsChange({
                      ...props.counts,
                      windowSizes: {
                        ...props.counts.windowSizes,
                        [stage]: value,
                      },
                    })
                  }
                />
              </div>
            </div>
          )}
          {current && category.key === 'penthouse' && stage === last && (
            <div className="boq-stage-subcard">
              <h4>Penthouse / Headroom</h4>
              <InputNumber
                label="Built-up area included in this floor (sq ft)"
                value={props.floors.at(-1)?.penthouseSqft ?? 0}
                onChange={(value) =>
                  props.onFloorChange(
                    props.floors.map((floor, index) =>
                      index === props.floors.length - 1
                        ? {
                            ...floor,
                            penthouseSqft: Math.min(
                              Math.max(0, value),
                              Math.max(0, floor.areaSqft),
                            ),
                          }
                        : floor,
                    ),
                  )
                }
              />
            </div>
          )}
          {current && category.key === 'compound' && (
            <div className="boq-stage-input-grid">
              <InputNumber
                label="Compound wall length"
                unit="ft"
                value={props.counts.compoundWallFeet}
                onChange={(value) =>
                  props.onCountsChange({
                    ...props.counts,
                    compoundWallFeet: value,
                  })
                }
              />
            </div>
          )}
          {!isGeometry(category.key) && (
            <div className="boq-compact-results">
              {isColumns && (
                <ColumnIssuesPanel
                  issues={props.lines
                    .filter((line) => line.section === stage)
                    .flatMap((line) => line.issues ?? [])}
                  onOpen={openColumnIssue}
                  steelHref={
                    props.steelSpecificationHref ?? '/dashboard/quotations'
                  }
                />
              )}
              <h4>Materials & labour</h4>
              {isColumns && incompleteColumnEstimate(props.lines, stage) && (
                <p role="status" className="boq-stage-pending">
                  Incomplete estimate: main reinforcement quantities and cost
                  are pending the column checks. The subtotal below includes
                  only calculated items.
                </p>
              )}
              {isColumns &&
                [...columnLines.values()].flatMap((line) => {
                  const cuts = columnSchedules.get(line.id);
                  if (!cuts?.length) return [];
                  const hasAllowances = cuts.some(({ cut }) => cut.estimated);
                  const spliceIssues = (line.issues ?? []).filter(
                    isColumnLapEstimate,
                  );
                  return [
                    <BoqAdvanced
                      key={`${line.section}:cuts`}
                      label="Cut quantities"
                    >
                      <div className="boq-volume-scroll boq-column-cut-scroll">
                        <table
                          className="boq-column-cut-table"
                          aria-label={`${line.section} column ${hasAllowances ? 'steel quantity allowances' : 'bar bending schedule'}`}
                        >
                          <thead>
                            <tr>
                              <th>Column reinforcement</th>
                              <th>Dia. (mm)</th>
                              <th>Pieces</th>
                              <th>Per piece ({columnCutUnit.unit})</th>
                              <th>Total ({columnCutUnit.unit})</th>
                              <th>Reset</th>
                            </tr>
                          </thead>
                          <tbody>
                            {cuts.map((item, i) => {
                              const {
                                cut,
                                row,
                                key,
                                override,
                                count,
                                lengthMm,
                              } = item;
                              const updateCut = (
                                field: 'count' | 'lengthMm',
                                value: number,
                              ) => {
                                if (!row) return;
                                updateCol(row.ci, {
                                  cutOverrides: {
                                    ...row.col.cutOverrides,
                                    [key]: { ...override, [field]: value },
                                  },
                                });
                              };
                              const { column, description } = columnCutDisplay(
                                cut.mark,
                                line.section,
                              );
                              const label = `${column}${description ? ` · ${description}` : ''} Ø${cut.diameter}`;
                              return (
                                <tr key={`${cut.mark}:${cut.diameter}:${i}`}>
                                  <td>
                                    {column}
                                    {description && (
                                      <small>{description}</small>
                                    )}
                                    {cut.estimated && (
                                      <small>Estimated length</small>
                                    )}
                                  </td>
                                  <td data-caption="Dia. (mm)">
                                    {cut.diameter}
                                  </td>
                                  <td data-caption="Pieces">
                                    {row ? (
                                      <NumberField
                                        label={`${label} pieces`}
                                        integer
                                        max={1_000_000_000}
                                        value={count}
                                        onChange={(value) =>
                                          updateCut('count', value)
                                        }
                                      />
                                    ) : (
                                      count
                                    )}
                                  </td>
                                  <td
                                    data-caption={`Per piece (${columnCutUnit.unit})`}
                                  >
                                    {row ? (
                                      <NumberField
                                        key={columnCutUnit.unit}
                                        label={`${label} per piece (${columnCutUnit.unit})`}
                                        feet={columnCutUnit.unit === 'ft'}
                                        min={columnCutFactor}
                                        max={
                                          BOQ_COLUMN_STOCK_MM * columnCutFactor
                                        }
                                        value={Number(
                                          (lengthMm * columnCutFactor).toFixed(
                                            6,
                                          ),
                                        )}
                                        onChange={(value) =>
                                          updateCut(
                                            'lengthMm',
                                            Math.min(
                                              BOQ_COLUMN_STOCK_MM,
                                              value / columnCutFactor,
                                            ),
                                          )
                                        }
                                      />
                                    ) : (
                                      number(lengthMm * columnCutFactor)
                                    )}
                                  </td>
                                  <td
                                    data-caption={`Total (${columnCutUnit.unit})`}
                                  >
                                    {cutLength(
                                      count * lengthMm * columnCutFactor,
                                    )}
                                  </td>
                                  <td>
                                    {row && override && (
                                      <button
                                        type="button"
                                        className="boq-stage-outline"
                                        aria-label={`Reset ${label} cut quantities`}
                                        onClick={() => {
                                          const next = {
                                            ...row.col.cutOverrides,
                                          };
                                          delete next[key];
                                          updateCol(row.ci, {
                                            cutOverrides: next,
                                          });
                                        }}
                                      >
                                        Auto
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </BoqAdvanced>,
                    hasAllowances ||
                    spliceIssues.length ||
                    line.columnSplices?.length ? (
                      <BoqAdvanced
                        key={`${line.section}:fabrication`}
                        label="Fabrication checks"
                      >
                        <ColumnSpliceFitNotice
                          issues={spliceIssues}
                          unit={dimensionUnit}
                          hasEstimate={hasAllowances}
                        />
                        <ColumnSpliceLevels
                          splices={line.columnSplices ?? []}
                          unit={dimensionUnit}
                        />
                      </BoqAdvanced>
                    ) : null,
                  ];
                })}
              <div className="boq-volume-scroll">
                <table
                  className="boq-volume-table boq-cost-table"
                  aria-label={category.label + ' calculated costs'}
                >
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>{isColumns ? 'Purchase qty' : 'Quantity'}</th>
                      <th>Unit</th>
                      {props.canViewCost && (
                        <>
                          <th>Rate</th>
                          <th>Amount</th>
                        </>
                      )}
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {foundEntries.map((entry) => {
                      const view = editorUnit(entry.output.unit, dimensionUnit);
                      const derived =
                        isColumns ||
                        isBeams ||
                        isDerivedQuantityReadOnly(
                          entry.line.kind,
                          entry.output.name,
                        );
                      const rate = props.rateFor(entry.output) / view.factor;
                      const diameter =
                        entry.output.diameter ??
                        Number(entry.output.name.match(/^(\d+) mm TMT$/)?.[1]);
                      const schedule = columnSchedules.get(entry.line.id);
                      const steelCuts =
                        isColumns && entry.output.material === 'steel'
                          ? schedule?.length && diameter > 0
                            ? schedule.filter(
                                ({ cut }) => cut.diameter === diameter,
                              )
                            : entry.output.steelCuts
                          : undefined;
                      const totalCutMm = steelCuts?.reduce(
                        (total, { count, lengthMm }) =>
                          total + count * lengthMm,
                        0,
                      );
                      const fixedRate =
                        isColumns ||
                        isBeams ||
                        (entry.line.origin &&
                          (rmcGradeForMaterial(entry.output.material) !==
                            undefined ||
                            entry.output.material ===
                              'concrete_mix_pending')) ||
                        props.isOldLabourOutput?.(entry.output);
                      const canExclude =
                        !derived &&
                        [
                          'tiles',
                          'painting',
                          'plumbing',
                          'electrical',
                          'staircase',
                          'plaster',
                          'waterproofing',
                          'doors',
                        ].includes(category.key);
                      return (
                        <tr key={entry.line.id + ':' + entry.outputIndex}>
                          <td>
                            {entry.output.name}
                            {totalCutMm !== undefined ? (
                              <small className="boq-column-cut-total">
                                Cut total:{' '}
                                {cutLength(totalCutMm * columnCutFactor)}{' '}
                                {columnCutUnit.unit}
                                {diameter > 0 &&
                                  ` · ${number((totalCutMm / 1000) * steelKgPerMetre(diameter))} kg`}
                              </small>
                            ) : (
                              entry.output.installedWeightKg !== undefined && (
                                <small className="boq-result-net">
                                  {number(entry.output.installedWeightKg)} kg
                                </small>
                              )
                            )}
                            {!!entry.output.steelRuns?.length && (
                              <details>
                                <summary>BOQ cutting pattern</summary>
                                <small>
                                  Proposed quantities include every overlap.
                                  Splice positions are not fabrication details.
                                </small>
                                <table
                                  aria-label={`${entry.output.name} BOQ cutting pattern`}
                                >
                                  <thead>
                                    <tr>
                                      <th>Cut length (ft)</th>
                                      <th>Pieces</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {entry.output.steelCuts?.map(
                                      (cut, index) => (
                                        <tr key={index}>
                                          <td>
                                            {number(cut.lengthMm / 304.8)}
                                          </td>
                                          <td>{cut.count}</td>
                                        </tr>
                                      ),
                                    )}
                                  </tbody>
                                </table>
                              </details>
                            )}
                          </td>
                          <td>
                            {derived ? (
                              <strong className="boq-volume-qty">
                                {number(entry.output.quantity * view.factor)}
                              </strong>
                            ) : (
                              <NumberField
                                key={view.unit}
                                label={entry.output.name + ' quantity'}
                                value={Number(
                                  (entry.output.quantity * view.factor).toFixed(
                                    6,
                                  ),
                                )}
                                onChange={(value) =>
                                  props.onUpdateQuantity(
                                    entry.lineIndex,
                                    entry.outputIndex,
                                    value / view.factor,
                                  )
                                }
                              />
                            )}
                          </td>
                          <td>{view.unit}</td>
                          {props.canViewCost && (
                            <>
                              <td>
                                {fixedRate ? (
                                  <span className="boq-volume-rate">
                                    {rate.toLocaleString('en-IN', {
                                      maximumFractionDigits: 4,
                                    })}
                                  </span>
                                ) : (
                                  <NumberField
                                    key={view.unit}
                                    label={entry.output.name + ' rate'}
                                    value={Number(rate.toFixed(6))}
                                    onChange={(value) =>
                                      props.onUpdateRate(
                                        entry.lineIndex,
                                        entry.outputIndex,
                                        value * view.factor,
                                      )
                                    }
                                  />
                                )}
                                {entry.output.quotedRate !== undefined && (
                                  <small>
                                    Limit{' '}
                                    {number(
                                      entry.output.quotedRate / view.factor,
                                    )}
                                  </small>
                                )}
                              </td>
                              <td>
                                <strong className="boq-volume-amount">
                                  {money(priced(entry.output))}
                                </strong>
                              </td>
                            </>
                          )}
                          <td>
                            {!entry.line.origin && entry.outputIndex === 0 ? (
                              <BoqRemove
                                label={'Remove ' + entry.line.name}
                                onClick={() =>
                                  props.onRemoveManual(entry.lineIndex)
                                }
                              />
                            ) : entry.line.origin && canExclude ? (
                              entry.output.quantity === 0 ? (
                                <button
                                  type="button"
                                  className="boq-stage-outline"
                                  onClick={() =>
                                    props.onResetQuantity(
                                      entry.lineIndex,
                                      entry.outputIndex,
                                    )
                                  }
                                >
                                  Restore
                                </button>
                              ) : (
                                <BoqRemove
                                  label={
                                    'Remove ' +
                                    entry.output.name +
                                    ' from floor'
                                  }
                                  onClick={() =>
                                    props.onUpdateQuantity(
                                      entry.lineIndex,
                                      entry.outputIndex,
                                      0,
                                    )
                                  }
                                />
                              )
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {!foundEntries.length && (
                      <tr>
                        <td
                          colSpan={props.canViewCost ? 6 : 4}
                          className="boq-volume-empty"
                        >
                          No measured items
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {props.canViewCost && (
                <div className="boq-volume-total">
                  <strong>
                    {isColumns && incompleteColumnEstimate(props.lines, stage)
                      ? 'Calculated column subtotal — incomplete'
                      : `Total ${category.label}`}
                  </strong>
                  <b>{money(visibleCost(stage, category.key))}</b>
                </div>
              )}
            </div>
          )}
        </div>
      </BoqEditorUnits>
    );
  };

  const renderCategoryTile = (stage: string, category: Category) => {
    const entries = entriesFor(stage, category.key);
    const measured =
      entries.some(({ output }) => output.quantity > 0) ||
      (category.key === 'penthouse' &&
        Boolean(props.floors.at(-1)?.penthouseSqft)) ||
      (category.key === 'footings' && isMeasuredFooting(props.design)) ||
      (category.key === 'columns' && isMeasuredColumn(props.design, stage)) ||
      (category.key === 'plinth' &&
        Boolean(
          props.design?.plinthBeams?.length
            ? props.design.plinthBeams.some(
                (beam) =>
                  beam.count > 0 &&
                  beam.lengthFeet > 0 &&
                  parseBars(beam.bars).length > 0,
              )
            : props.design?.plinthRunFeet,
        ));
    const pending = unmeasured(stage, category.key);
    const columnCheck =
      category.key === 'columns' &&
      incompleteColumnEstimate(props.lines, stage);
    const combined =
      category.key === 'beams' &&
      entriesFor(stage, 'slab').some(
        (entry) => entry.line.kind === 'quote-slab',
      );
    return (
      <div className="boq-stage-tile" key={category.key}>
        <span className="boq-stage-tile-icon" aria-hidden="true">
          {category.icon}
        </span>
        <div className="boq-stage-tile-body">
          <strong>{category.label}</strong>
          <small
            className={
              measured && !pending && !columnCheck
                ? 'boq-stage-entered'
                : 'pending'
            }
          >
            {columnCheck
              ? 'Incomplete — main steel pending'
              : category.key === 'columns' &&
                  provisionalColumnEstimate(props.lines, stage)
                ? 'Calculated'
                : combined && !measured
                  ? 'Included with slab'
                  : measured && !pending
                    ? 'Entered'
                    : 'Not entered'}
          </small>
        </div>
        {props.canViewCost && (
          <strong className="boq-premium-work-cost">
            {money(visibleCost(stage, category.key))}
            {columnCheck && <small>Partial subtotal</small>}
          </strong>
        )}
        <button
          type="button"
          aria-expanded={
            editing?.stage === stage && editing.category === category.key
          }
          className="boq-stage-tile-edit"
          aria-label={'View or edit ' + category.label + ' on ' + stage}
          onClick={() => openEditor(stage, category.key)}
        >
          {editing?.stage === stage && editing.category === category.key
            ? 'Collapse'
            : measured
              ? 'View / Edit'
              : '+ Add Item'}
        </button>
      </div>
    );
  };

  const previewGroups = measurementScreen
    ? guidedSections.flatMap((stage) => {
        const categories =
          stage === 'Foundation'
            ? foundation
            : stage === last
              ? terrace
              : standard;
        return categories
          .filter(
            (category) =>
              selectedWizard.categories.includes(category.key) &&
              (category.key !== 'compound' || stage === props.floors[0]?.name),
          )
          .map((category) => ({
            stage,
            key: category.key,
            label: category.label,
            entries: entriesFor(stage, category.key),
            pending:
              unmeasured(stage, category.key) ||
              !entriesFor(stage, category.key).some(
                ({ output }) => output.quantity > 0,
              ),
          }));
      })
    : [];
  // Floor-wide extras are included in one stage preview only.
  const extraGroups =
    guidedStep === 4 || guidedStep === 11
      ? guidedSections
          .map((stage) => ({
            stage,
            key: 'miscellaneous',
            label: 'Miscellaneous',
            entries: [
              ...entriesFor(stage, 'miscellaneous'),
              ...(guidedStep === 11 ? entriesFor(stage, 'extra') : []),
            ],
            pending: false,
          }))
          .filter((group) => group.entries.length)
      : [];
  const groups = [...previewGroups, ...extraGroups];
  const previewEntries =
    guidedStep >= 12 ? mapped : groups.flatMap((group) => group.entries);
  const isLabour = (output: StageBoqOutput) =>
    props.isLabourOutput?.(output) ??
    /^labour_|^plaster_labour$/.test(output.material ?? '');
  const previewMaterial =
    guidedStep >= 12
      ? (props.projectMaterialCost ?? 0)
      : previewEntries.reduce(
          (sum, { output }) => sum + (isLabour(output) ? 0 : priced(output)),
          0,
        );
  const previewLabour =
    guidedStep >= 12
      ? (props.projectLabourCost ?? 0)
      : previewEntries.reduce(
          (sum, { output }) => sum + (isLabour(output) ? priced(output) : 0),
          0,
        );
  const missingRates = props.canViewCost
    ? previewEntries.filter(
        ({ output }) =>
          props.isUnpricedOutput?.(output) ??
          (output.quantity > 0 &&
            !props.isOldLabourOutput?.(output) &&
            !output.name.endsWith(' · volume only') &&
            props.rateFor(output) <= 0),
      )
    : [];
  const columnIssues =
    selectedWizard.categories.includes('columns') || guidedStep >= 12
      ? [
          ...new Map(
            props.lines
              .filter((line) => guidedStep >= 12 || line.section === activeTab)
              .flatMap((line) => line.issues ?? [])
              .filter((issue) => issue.severity !== 'info')
              .map((issue) => [
                `${issue.code}:${issue.stage}:${issue.column}:${issue.message}`,
                issue,
              ]),
          ).values(),
        ]
      : [];
  const openColumnIssue = (issue: ColumnStageIssue) => {
    const step = BOQ_WIZARD_STEPS.find(
      (step) =>
        step.scope ===
          (issue.stage === 'Foundation' ? 'foundation' : 'floors') &&
        step.categories.includes('columns'),
    );
    if (step) setGuidedStep(step.number);
    setActiveTab(issue.stage);
    setStagePreview(false);
    setEditing({ stage: issue.stage, category: 'columns' });
    syncFocusUrl({ stage: issue.stage, category: 'columns' });
    window.setTimeout(() => {
      const card = document.getElementById(
        `column-${encodeURIComponent(issue.stage)}-${encodeURIComponent(issue.column)}`,
      );
      (card ?? document.querySelector('.boq-stage-edit'))?.scrollIntoView({
        block: 'center',
        behavior: 'smooth',
      });
    }, 0);
  };
  const pendingGroups = previewGroups.filter((group) => group.pending);
  const mixNeedsReview =
    guidedStep === 3 &&
    !props.structuralRmcEnabled &&
    usedConcreteGrades(props.concreteMix).some(
      (grade) => !mixRecipe(props.concreteMix, grade)?.confirmed,
    );
  const rmcNeedsRate =
    guidedStep === 3 &&
    props.canViewCost &&
    props.structuralRmcEnabled &&
    usedConcreteGrades(props.concreteMix).some(
      (grade) => !(props.rmcRateForGrade(grade) > 0),
    );
  const steelNeedsReview =
    guidedStep === 3 && (!props.steelSpec?.brand || !props.steelSpec?.grade);
  const hasColumnLapAllowance = props.lines.some(
    (line) =>
      (guidedStep >= 12 || line.section === activeTab) &&
      line.kind === 'quote-columns' &&
      line.columnCuts?.some((cut) => cut.estimated),
  );
  const pendingCount =
    columnIssues.length +
    Number(mixNeedsReview) +
    Number(rmcNeedsRate) +
    Number(steelNeedsReview) +
    pendingGroups.length +
    missingRates.length +
    (guidedStep === 2
      ? props.floors.filter(
          (floor) =>
            floor.heightAssumed ||
            !(floor.heightFeet > 0) ||
            !(floor.areaSqft > 0),
        ).length
      : 0);
  const breakdown = new Map<string, number>();
  for (const group of groups)
    breakdown.set(
      group.label,
      (breakdown.get(group.label) ?? 0) +
        group.entries.reduce((sum, { output }) => sum + priced(output), 0),
    );
  const renderPreview = () => (
    <section className="boq-premium-preview" aria-label="Stage Preview">
      <div className="boq-premium-preview-banner">
        <span aria-hidden="true">▱</span>
        <div>
          <h3>Stage Preview</h3>
          <small>{selectedWizard.short}</small>
        </div>
        <svg viewBox="0 0 160 80" aria-hidden="true">
          <path
            d="M10 70 65 43 150 57 94 78Z M30 59V18M42 54V8M54 48V24M110 58V10M120 60V2M130 62V20M30 30 54 36M110 22 130 28"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
        </svg>
      </div>
      <button
        type="button"
        className={
          'boq-premium-review-status ' + (pendingCount ? 'pending' : 'ready')
        }
        onClick={() => setShowReview((old) => !old)}
        aria-expanded={showReview}
      >
        <span aria-hidden="true">{pendingCount ? '!' : '✓'}</span>
        {props.calculating
          ? 'Calculating…'
          : mixNeedsReview
            ? 'Mix design needs confirmation'
            : rmcNeedsRate
              ? 'RMC rates need confirmation'
              : pendingCount
                ? pendingCount + ' items need review'
                : 'No outstanding BOQ checks'}
        <span aria-hidden="true">›</span>
      </button>
      {props.canViewCost && guidedStep !== 2 && guidedStep !== 3 && (
        <>
          <h4>Cost Summary</h4>
          {hasColumnLapAllowance && (
            <small className="boq-premium-package-note">
              Column steel estimate includes lap allowances.
            </small>
          )}
          {columnIssues.some((issue) => issue.severity === 'error') && (
            <p role="status">
              Incomplete estimate — unresolved column main steel is excluded.
              Resolve the column checks before procurement.
            </p>
          )}
          <dl className="boq-premium-cost-list">
            <div>
              <dt>Material Cost</dt>
              <dd>{money(previewMaterial)}</dd>
            </div>
            <div>
              <dt>Labour Cost</dt>
              <dd>{money(previewLabour)}</dd>
            </div>
            <div className="boq-premium-total">
              <dt>
                {columnIssues.some((issue) => issue.severity === 'error')
                  ? 'Calculated subtotal — incomplete'
                  : guidedStep >= 12
                    ? 'Total Project Cost'
                    : 'Total Stage Cost'}
              </dt>
              <dd>{money(previewMaterial + previewLabour)}</dd>
            </div>
          </dl>
          {measurementScreen && (
            <>
              <h4>Breakdown (by Work)</h4>
              <dl className="boq-premium-breakdown">
                {[...breakdown].map(([label, amount]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{money(amount)}</dd>
                  </div>
                ))}
              </dl>
              {props.labourStageCosts && (
                <small className="boq-premium-package-note">
                  Contract labour included at Labour stage.
                </small>
              )}
            </>
          )}
        </>
      )}
      {guidedStep === 2 && (
        <dl className="boq-premium-breakdown">
          {props.floors.map((floor) => (
            <div key={floor.name}>
              <dt>{floor.name}</dt>
              <dd>{number(floor.areaSqft ?? 0)} sq ft</dd>
            </div>
          ))}
        </dl>
      )}
      {guidedStep === 3 && (
        <dl className="boq-premium-breakdown">
          <div>
            <dt>Concrete method</dt>
            <dd>{props.structuralRmcEnabled ? 'RMC' : 'Site mix'}</dd>
          </div>
          <div>
            <dt>Mix grade</dt>
            <dd>M{props.concreteMix.defaultGrade}</dd>
          </div>
          <div>
            <dt>Steel specification</dt>
            <dd
              title={
                props.steelSpec
                  ? [props.steelSpec.brand, props.steelSpec.grade]
                      .filter(Boolean)
                      .join(' · ')
                  : undefined
              }
            >
              {steelNeedsReview ? 'Quote needs review' : 'From quotation'}
            </dd>
          </div>
          {Object.entries(props.concreteMix.overrides).map(
            ([member, grade]) => (
              <div key={member}>
                <dt>{member}</dt>
                <dd>M{grade}</dd>
              </div>
            ),
          )}
          {props.canViewCost && props.structuralRmcEnabled && (
            <div>
              <dt>Rate / m³</dt>
              <dd>{money(props.structuralRmcRate)}</dd>
            </div>
          )}
        </dl>
      )}
      <button
        type="button"
        className="boq-premium-review-button"
        aria-expanded={showReview}
        onClick={() => setShowReview((old) => !old)}
      >
        {showReview ? 'Hide Details' : 'Review Details'}
      </button>
      {showReview && (
        <div className="boq-premium-details">
          {editing?.category !== 'columns' &&
            props.lines.some((line) =>
              line.outputs.some((output) =>
                output.source?.includes('Shared steel cutting'),
              ),
            ) && (
              <BoqAdvanced label="Calculation notes">
                <p role="status">
                  Steel orders reuse compatible offcuts across members and later
                  floors. Lap and anchorage allowances remain included.
                </p>
              </BoqAdvanced>
            )}
          <h4>Measurement & Rate Review</h4>
          <ColumnIssuesPanel
            issues={columnIssues}
            onOpen={openColumnIssue}
            steelHref={props.steelSpecificationHref ?? '/dashboard/quotations'}
          />
          {mixNeedsReview &&
            usedConcreteGrades(props.concreteMix)
              .filter(
                (grade) => !mixRecipe(props.concreteMix, grade)?.confirmed,
              )
              .map((grade) => (
                <div key={grade} className="boq-premium-check-row">
                  <span>M{grade} site mix</span>
                  <strong>Confirm mix design</strong>
                </div>
              ))}
          {rmcNeedsRate &&
            usedConcreteGrades(props.concreteMix)
              .filter((grade) => props.rmcRateForGrade(grade) <= 0)
              .map((grade) => (
                <div key={grade} className="boq-premium-check-row">
                  <span>M{grade} ready-mix</span>
                  <strong>Rate pending</strong>
                </div>
              ))}
          {steelNeedsReview && (
            <div className="boq-premium-check-row">
              <span>Steel specification</span>
              <strong>Confirm brand and grade in quotation</strong>
            </div>
          )}
          {pendingGroups.map((group) => (
            <div
              key={group.stage + group.key}
              className="boq-premium-check-row"
            >
              <span>
                {group.stage} · {group.label}
              </span>
              <strong>Measurement pending</strong>
            </div>
          ))}
          {missingRates.map(({ line, output, outputIndex }) => (
            <div key={line.id + outputIndex} className="boq-premium-check-row">
              <span>
                {line.section} · {output.name}
              </span>
              <strong>Rate pending</strong>
            </div>
          ))}
          {props.canViewCost &&
            previewEntries
              .filter(({ output }) => output.quantity > 0)
              .map(({ line, output, outputIndex }) => (
                <div
                  className="boq-premium-check-row"
                  key={line.id + ':' + outputIndex}
                >
                  <span>
                    {line.section} · {output.name}
                    <small>
                      {number(output.quantity)} {output.unit} ×{' '}
                      {money(props.rateFor(output))}
                    </small>
                  </span>
                  <strong>{money(priced(output))}</strong>
                </div>
              ))}
          {guidedStep === 2 &&
            props.floors
              .filter(
                (floor) =>
                  floor.heightAssumed ||
                  !(floor.heightFeet > 0) ||
                  !(floor.areaSqft > 0),
              )
              .map((floor) => (
                <div key={floor.name} className="boq-premium-check-row">
                  <span>{floor.name}</span>
                  <strong>
                    {floor.heightAssumed || !(floor.heightFeet > 0)
                      ? 'Height to verify'
                      : 'Area to verify'}
                  </strong>
                </div>
              ))}
          {guidedStep !== 2 &&
            !mixNeedsReview &&
            !rmcNeedsRate &&
            !steelNeedsReview &&
            !previewEntries.length &&
            !pendingGroups.length && <small>No stage items to review.</small>}
        </div>
      )}
    </section>
  );

  if (stagePreview)
    return (
      <section className="boq-stages boq-premium-wizard">
        <header className="boq-premium-heading">
          <button
            type="button"
            className="boq-guided-back"
            onClick={closeStagePreview}
          >
            ← Back to estimate
          </button>
        </header>
        {renderPreview()}
      </section>
    );

  return (
    <section
      className="boq-stages boq-premium-wizard"
      aria-label="Stage-wise BOQ builder"
    >
      <header className="boq-premium-heading">
        <div className="boq-premium-title">
          <span className="boq-stage-main-icon" aria-hidden="true">
            ▥
          </span>
          <div>
            <h2>BOQ Builder</h2>
          </div>
        </div>
        <div className="boq-premium-progress">
          <strong>
            Step {stepPosition} of {BOQ_WIZARD_STEPS.length}
          </strong>
          <div
            role="progressbar"
            aria-label="Wizard position"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(
              (stepPosition / BOQ_WIZARD_STEPS.length) * 100,
            )}
            className="boq-premium-progress-track"
          >
            <span
              style={{
                width:
                  Math.round((stepPosition / BOQ_WIZARD_STEPS.length) * 100) +
                  '%',
              }}
            />
          </div>
          <strong>
            {Math.round((stepPosition / BOQ_WIZARD_STEPS.length) * 100)}%
          </strong>
        </div>
      </header>
      <BoqWizardProgress
        active={guidedStep}
        reviewed={reviewedSteps}
        onChange={goToWizard}
      />
      <div className="boq-premium-layout">
        <div className="boq-premium-entry" key={guidedStep}>
          <header className="boq-premium-stage-head">
            <h3>
              {stepPosition}. {selectedWizard.short}
            </h3>
            {props.autoSaveLabel &&
              props.autoSaveLabel !== 'Saved automatically' && (
                <span className="boq-autosave-status" role="status">
                  {props.autoSaveLabel}
                </span>
              )}
            <button
              type="button"
              className="boq-guided-back"
              onClick={openStagePreview}
            >
              Preview
            </button>
          </header>
          {guidedStep === 2 && (
            <BoqFloorProjectSetup
              floors={props.floors}
              onChange={props.onFloorChange}
              canEdit={props.canSave}
            />
          )}
          {guidedStep === 3 && (
            <BoqStructuralConcreteCard
              enabled={props.structuralRmcEnabled}
              mix={props.concreteMix}
              onMixChange={props.onConcreteMixChange}
              rateForGrade={props.rmcRateForGrade}
              onToggle={props.onStructuralRmcToggle}
              onRateChange={props.onStructuralRmcRateChange}
              settings={props.structuralSettings}
              canEdit={props.canSave}
              canViewCost={props.canViewCost}
              autoSaveLabel={
                props.autoSaveLabel === 'Saved automatically'
                  ? undefined
                  : props.autoSaveLabel
              }
            />
          )}
          {guidedStep === 12 && (
            <section className="boq-guided-panel boq-guided-center">
              <div className="boq-guided-panel-head">
                <div>
                  <h3>Material Rate Card</h3>
                </div>
              </div>
              {props.canViewCost && (
                <div className="boq-guided-rate-scroll">
                  <table className="boq-guided-rate-table">
                    <thead>
                      <tr>
                        <th>Material / supplier</th>
                        <th>Unit</th>
                        <th>Current rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(props.materialRates ?? [])
                        .filter(
                          (rate) =>
                            rate.category === 'material' &&
                            (!rate.variant || rate.isDefault),
                        )
                        .slice(0, 20)
                        .map((rate) => (
                          <tr key={rate.key}>
                            <td>
                              {rate.label}
                              {rate.variant ? ' · ' + rate.variant : ''}
                            </td>
                            <td>{rate.unit}</td>
                            <td>
                              {rate.rate > 0 ? money(rate.rate) : 'Not set'}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
              {props.canViewCost && (
                <Link
                  className="boq-guided-primary"
                  href="/dashboard/execution/boq/pricing"
                >
                  Edit Material Rate Library →
                </Link>
              )}
            </section>
          )}
          {guidedStep === 13 &&
            (props.labourContent ?? (
              <section className="boq-guided-panel">
                <h3>Labour Costing</h3>
              </section>
            ))}
          {guidedStep === 14 && (
            <section className="boq-guided-panel boq-guided-center">
              <div className="boq-guided-panel-head">
                <div>
                  <h3>One Final Detailed BOQ</h3>
                </div>
              </div>
              <button
                className="boq-guided-primary"
                type="button"
                onClick={props.onDetailedBoq}
                disabled={!props.canOpenDetailed}
              >
                View Final Detailed BOQ →
              </button>
            </section>
          )}
          {measurementScreen && selectedWizard.scope === 'floors' && (
            <div
              className="boq-stage-tabs"
              role="group"
              aria-label="Jump to BOQ stage"
            >
              {guidedSections.map((stage) => (
                <button
                  key={stage}
                  type="button"
                  className={activeTab === stage ? 'selected' : ''}
                  onClick={() => {
                    setActiveTab(stage);
                    setEditing(null);
                    setMiscellaneousStage(null);
                    syncFocusUrl(null);
                  }}
                >
                  {stage === last &&
                  props.floors.at(-1) &&
                  isPenthouse(props.floors.at(-1)!)
                    ? stage + ' · Penthouse'
                    : stage}
                </button>
              ))}
            </div>
          )}
          {measurementScreen &&
            guidedSections
              .filter((stage) => stage === activeTab)
              .map((stage) => {
                const stageIndex = sections.indexOf(stage);
                const isFoundation = stage === 'Foundation';
                const isTop = stage === last && !isFoundation;
                const list = isFoundation
                  ? foundation
                  : isTop
                    ? terrace
                    : standard;
                const visibleList = list.filter(
                  (item) =>
                    selectedWizard.categories.includes(item.key) &&
                    (item.key !== 'compound' ||
                      stage === props.floors[0]?.name),
                );
                const inherited = Boolean(props.repeatFrom[stage]);
                const miscellaneousRows = props.lines
                  .map((line, lineIndex) => ({ line, lineIndex }))
                  .filter(
                    ({ line }) =>
                      !line.origin &&
                      line.kind === 'manual' &&
                      stageFor(line, props.floors) === stage,
                  );
                const miscellaneousTotal = visibleCost(stage, 'miscellaneous');
                return (
                  <Fragment key={stage}>
                    {!isFoundation &&
                      stageIndex === 2 &&
                      props.floors.length > 1 && (
                        <div className="boq-stage-repeat">
                          <div className="boq-stage-repeat-title">
                            <span>▱</span>
                            <div>
                              <strong>Repeat to floors</strong>
                            </div>
                          </div>
                          <div className="boq-stage-repeat-controls">
                            <label>
                              <input
                                type="checkbox"
                                checked={repeatAll}
                                onChange={(event) =>
                                  props.onRepeatFloors(
                                    standardFloors.map((floor) => floor.name),
                                    event.target.checked,
                                  )
                                }
                              />
                              Repeat setup
                            </label>
                            <div className="boq-stage-repeat-targets">
                              {props.floors.slice(1).map((floor) => (
                                <label key={floor.name}>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(
                                      props.repeatFrom[floor.name],
                                    )}
                                    onChange={(event) =>
                                      props.onRepeatFloors(
                                        [floor.name],
                                        event.target.checked,
                                      )
                                    }
                                  />
                                  {floor.name}
                                  {isPenthouse(floor)
                                    ? ' (penthouse — custom by default)'
                                    : ''}
                                </label>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    <article
                      className="boq-stage-card"
                      id={'boq-stage-' + stageIndex}
                    >
                      {inherited && (
                        <div className="boq-stage-customize">
                          <span>Repeated from {props.repeatFrom[stage]}</span>
                          <button
                            type="button"
                            onClick={() => props.onCustomizeFloor(stage)}
                          >
                            ✎ Customize
                          </button>
                        </div>
                      )}
                      <div
                        className={
                          isFoundation
                            ? 'boq-stage-items foundation'
                            : 'boq-stage-items'
                        }
                      >
                        {isTop && isPenthouse(props.floors.at(-1)!) && (
                          <div className="boq-penthouse-scope">
                            <strong>Penthouse</strong>
                            {Boolean(props.floors.at(-1)?.penthouseSqft) && (
                              <span>
                                {number(props.floors.at(-1)!.penthouseSqft!)} sq
                                ft
                              </span>
                            )}
                          </div>
                        )}
                        {visibleList.map((category) => (
                          <div className="boq-premium-work" key={category.key}>
                            {renderCategoryTile(stage, category)}
                            {editing?.stage === stage &&
                            editing.category === category.key ? (
                              renderEditPanel(stage, category)
                            ) : editing?.stage === stage ? null : (
                              <div className="boq-premium-table-wrap">
                                {entriesFor(stage, category.key).some(
                                  ({ output }) => output.quantity > 0,
                                ) ? (
                                  <table
                                    className="boq-premium-work-table"
                                    aria-label={
                                      category.label + ' measurements'
                                    }
                                  >
                                    <thead>
                                      <tr>
                                        <th>Item Description</th>
                                        <th>Quantity</th>
                                        <th>Unit</th>
                                        {props.canViewCost && (
                                          <>
                                            <th>Rate (₹)</th>
                                            <th>Amount (₹)</th>
                                          </>
                                        )}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {entriesFor(stage, category.key)
                                        .filter(
                                          ({ output }) => output.quantity > 0,
                                        )
                                        .slice(0, 4)
                                        .map(
                                          ({ line, output, outputIndex }) => (
                                            <tr
                                              key={line.id + ':' + outputIndex}
                                            >
                                              <td>
                                                {output.name}
                                                {line.kind ===
                                                  'measured-geometry' && (
                                                  <small className="boq-premium-dimensions">
                                                    {number(
                                                      Number(
                                                        line.inputs.count ?? 1,
                                                      ),
                                                    )}{' '}
                                                    ×{' '}
                                                    {number(
                                                      Number(
                                                        line.inputs
                                                          .lengthFeet ?? 0,
                                                      ),
                                                    )}{' '}
                                                    ×{' '}
                                                    {number(
                                                      Number(
                                                        line.inputs.widthFeet ??
                                                          0,
                                                      ),
                                                    )}{' '}
                                                    ×{' '}
                                                    {number(
                                                      Number(
                                                        line.inputs.depthFeet ??
                                                          0,
                                                      ),
                                                    )}{' '}
                                                    ft
                                                  </small>
                                                )}
                                              </td>
                                              <td>{number(output.quantity)}</td>
                                              <td>{output.unit}</td>
                                              {props.canViewCost && (
                                                <>
                                                  <td>
                                                    {money(
                                                      props.rateFor(output),
                                                    )}
                                                  </td>
                                                  <td>
                                                    {money(priced(output))}
                                                  </td>
                                                </>
                                              )}
                                            </tr>
                                          ),
                                        )}
                                    </tbody>
                                  </table>
                                ) : (
                                  <div className="boq-premium-empty">
                                    No measured items
                                  </div>
                                )}
                                {entriesFor(stage, category.key).filter(
                                  ({ output }) => output.quantity > 0,
                                ).length > 4 && (
                                  <button
                                    type="button"
                                    className="boq-premium-more"
                                    onClick={() =>
                                      openEditor(stage, category.key)
                                    }
                                  >
                                    View all{' '}
                                    {
                                      entriesFor(stage, category.key).filter(
                                        ({ output }) => output.quantity > 0,
                                      ).length
                                    }{' '}
                                    items
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        ))}
                        <div className="boq-stage-miscellaneous">
                          {preview ? (
                            miscellaneousRows.length > 0 && (
                              <div className="boq-stage-misc-preview">
                                <strong>Miscellaneous</strong>
                                {miscellaneousRows.map(({ line }) => (
                                  <div key={line.id}>
                                    <span>{line.name}</span>
                                    <span>
                                      {number(line.outputs[0]?.quantity ?? 0)}{' '}
                                      {line.outputs[0]?.unit || line.unit || ''}
                                    </span>
                                    {props.canViewCost && (
                                      <strong>
                                        {money(
                                          line.outputs.reduce(
                                            (sum, output) =>
                                              sum + priced(output),
                                            0,
                                          ),
                                        )}
                                      </strong>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )
                          ) : (
                            <>
                              <button
                                className="boq-stage-misc-trigger"
                                type="button"
                                aria-expanded={miscellaneousStage === stage}
                                aria-controls={
                                  'boq-misc-' +
                                  stage.replace(/[^a-z0-9]/gi, '-')
                                }
                                onClick={() => toggleMiscellaneous(stage)}
                              >
                                <span className="boq-stage-misc-plus">＋</span>
                                <span className="boq-stage-misc-copy">
                                  <strong>Miscellaneous</strong>
                                  <small>Optional items</small>
                                </span>
                                {miscellaneousRows.length > 0 && (
                                  <span className="boq-stage-misc-count">
                                    {miscellaneousRows.length}{' '}
                                    {miscellaneousRows.length === 1
                                      ? 'item'
                                      : 'items'}
                                    {props.canViewCost
                                      ? ' · ' + money(miscellaneousTotal)
                                      : ''}
                                  </span>
                                )}
                                <span className="boq-stage-misc-chevron">
                                  {miscellaneousStage === stage ? '⌃' : '⌄'}
                                </span>
                              </button>
                              {miscellaneousStage === stage && (
                                <div
                                  className="boq-stage-misc-panel"
                                  id={
                                    'boq-misc-' +
                                    stage.replace(/[^a-z0-9]/gi, '-')
                                  }
                                >
                                  <div className="boq-stage-misc-heading">
                                    <h4>Miscellaneous — {stage}</h4>
                                  </div>
                                  {miscellaneousRows.map(
                                    ({ line, lineIndex }) => {
                                      const output = line.outputs[0];
                                      const details = {
                                        name: line.name,
                                        quantity: output?.quantity ?? 0,
                                        unit:
                                          output?.unit || line.unit || 'nos',
                                        rate:
                                          output?.rate ??
                                          (output ? props.rateFor(output) : 0),
                                      };
                                      return (
                                        <div
                                          className="boq-stage-misc-item"
                                          key={line.id}
                                        >
                                          <div className="boq-stage-misc-item-head">
                                            <strong>{line.name}</strong>
                                            <button
                                              type="button"
                                              className="boq-stage-misc-remove"
                                              onClick={() =>
                                                props.onRemoveManual(lineIndex)
                                              }
                                            >
                                              Remove
                                            </button>
                                          </div>
                                          <div className="boq-stage-input-grid">
                                            <InputText
                                              label="Item name"
                                              value={details.name}
                                              onChange={(name) =>
                                                props.onUpdateMiscellaneous(
                                                  lineIndex,
                                                  {
                                                    ...details,
                                                    name,
                                                  },
                                                )
                                              }
                                            />
                                            <InputNumber
                                              label="Quantity"
                                              value={details.quantity}
                                              onChange={(quantity) =>
                                                props.onUpdateMiscellaneous(
                                                  lineIndex,
                                                  {
                                                    ...details,
                                                    quantity,
                                                  },
                                                )
                                              }
                                            />
                                            <label className="boq-stage-field">
                                              <span>Unit</span>
                                              <select
                                                value={details.unit}
                                                onChange={(event) =>
                                                  props.onUpdateMiscellaneous(
                                                    lineIndex,
                                                    {
                                                      ...details,
                                                      unit: event.target.value,
                                                    },
                                                  )
                                                }
                                              >
                                                {[
                                                  details.unit,
                                                  'sqft',
                                                  'cft',
                                                  'm³',
                                                  'rft',
                                                  'nos',
                                                  'bag',
                                                  'kg',
                                                  't',
                                                  'lot',
                                                  'day',
                                                ]
                                                  .filter(
                                                    (value, index, values) =>
                                                      values.indexOf(value) ===
                                                      index,
                                                  )
                                                  .map((value) => (
                                                    <option
                                                      key={value}
                                                      value={value}
                                                    >
                                                      {value}
                                                    </option>
                                                  ))}
                                              </select>
                                            </label>
                                            {props.canViewCost && (
                                              <InputNumber
                                                label="Unit rate (₹)"
                                                value={details.rate}
                                                onChange={(rate) =>
                                                  props.onUpdateMiscellaneous(
                                                    lineIndex,
                                                    {
                                                      ...details,
                                                      rate,
                                                    },
                                                  )
                                                }
                                              />
                                            )}
                                          </div>
                                        </div>
                                      );
                                    },
                                  )}
                                  <div className="boq-stage-misc-add">
                                    <h4>Add miscellaneous item</h4>
                                    <div className="boq-stage-input-grid">
                                      <InputText
                                        label="Item name"
                                        value={manualName}
                                        placeholder="e.g. Extra material, transport or labour"
                                        onChange={setManualName}
                                      />
                                      <InputNumber
                                        label="Quantity"
                                        value={manualQuantity}
                                        onChange={setManualQuantity}
                                      />
                                      <label className="boq-stage-field">
                                        <span>Unit</span>
                                        <select
                                          value={manualUnit}
                                          onChange={(event) =>
                                            setManualUnit(event.target.value)
                                          }
                                        >
                                          {[
                                            'sqft',
                                            'cft',
                                            'm³',
                                            'rft',
                                            'nos',
                                            'bag',
                                            'kg',
                                            't',
                                            'lot',
                                            'day',
                                          ].map((unit) => (
                                            <option key={unit} value={unit}>
                                              {unit}
                                            </option>
                                          ))}
                                        </select>
                                      </label>
                                      {props.canViewCost && (
                                        <InputNumber
                                          label="Unit rate (₹)"
                                          value={manualRate}
                                          onChange={setManualRate}
                                        />
                                      )}
                                    </div>
                                    <button
                                      className="boq-stage-outline"
                                      type="button"
                                      disabled={
                                        !manualName.trim() ||
                                        !(manualQuantity > 0)
                                      }
                                      onClick={() => {
                                        props.onAddManual(
                                          stage,
                                          'miscellaneous',
                                          manualQuantity,
                                          manualUnit,
                                          props.canViewCost ? manualRate : 0,
                                          manualName.trim(),
                                        );
                                        setManualName('');
                                        setManualQuantity(0);
                                        setManualRate(0);
                                      }}
                                    >
                                      ＋ Add miscellaneous item
                                    </button>
                                  </div>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </article>
                  </Fragment>
                );
              })}
          {props.message && (
            <p className="boq-notice" role="status">
              {props.message}
            </p>
          )}
          <div
            className="boq-guided-footer"
            role="navigation"
            aria-label="BOQ wizard navigation"
          >
            <button
              type="button"
              className="boq-guided-back"
              onClick={() => goToWizard(previousBoqStep(guidedStep))}
              disabled={guidedStep === BOQ_WIZARD_STEPS[0]?.number}
            >
              ← Back
            </button>
            <button
              type="button"
              className="boq-guided-primary"
              disabled={
                props.busy ||
                props.calculating ||
                props.autoSaveLabel === 'Automatic save failed'
              }
              onClick={() => {
                if (!props.autoSaveLabel && props.canSave) props.onSave();
                if (!pendingCount)
                  setReviewedSteps((old) =>
                    old.includes(guidedStep) ? old : [...old, guidedStep],
                  );
                goToWizard(nextBoqStep(guidedStep));
              }}
            >
              {guidedStep === 13
                ? 'Final Detailed BOQ'
                : guidedStep === 14
                  ? 'Open Final BOQ'
                  : 'Save & Next'}{' '}
              →
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

const isColumnLapEstimate = (issue: ColumnStageIssue) =>
  issue.code.endsWith('_lap_estimate');

function ColumnSpliceFitNotice({
  issues,
  unit,
  hasEstimate = false,
}: {
  issues: ColumnStageIssue[];
  unit: 'ft' | 'm';
  hasEstimate?: boolean;
}) {
  const checks = [
    ...new Map(
      issues.map((issue) => [
        `${issue.column}:${issue.lapFit?.stage ?? issue.stage}`,
        issue,
      ]),
    ).values(),
  ];
  if (!checks.length && !hasEstimate) return null;
  const factor = editorUnit('ft', unit).factor / 304.8;
  return (
    <div className="boq-column-splice-fit">
      <strong>Splice detail required before cutting</strong>
      {hasEstimate && (
        <small>Steel quantities include the estimated laps for pricing.</small>
      )}
      {checks.map(({ column, stage, lapFit }, i) => (
        <small key={i}>
          <b>
            {column} · {lapFit?.stage ?? stage}
          </b>
          {lapFit ? (
            <>
              {' '}
              · {number(lapFit.lapMm * factor)} {unit} per lap ·{' '}
              {number(lapFit.requiredMm * factor)} {unit} needed,{' '}
              {number(lapFit.availableMm * factor)} {unit} available
            </>
          ) : (
            ' · Laps exceed the available splice zone'
          )}
        </small>
      ))}
    </div>
  );
}

function ColumnSpliceLevels({
  splices,
  unit,
}: {
  splices: ColumnStageSplice[];
  unit: 'ft' | 'm';
}) {
  if (!splices.length) return null;
  const factor = editorUnit('ft', unit).factor / 304.8;
  return (
    <div className="boq-column-splice-levels">
      <h4>Calculated lap positions</h4>
      <p>
        Measure from the base of the named floor. Check the lap-zone ties and
        project detailing before cutting.
      </p>
      <div className="boq-volume-scroll boq-column-cut-scroll">
        <table
          className="boq-column-cut-table"
          aria-label="Calculated lap elevations"
        >
          <thead>
            <tr>
              <th>Column reinforcement</th>
              <th>Floor</th>
              <th>Start ({unit})</th>
              <th>End ({unit})</th>
              <th>Lap ({unit})</th>
            </tr>
          </thead>
          <tbody>
            {splices.map((splice) => (
              <tr
                key={`${splice.column}:${splice.stage}:${splice.batch}:${splice.group}`}
              >
                <td>
                  {splice.column}
                  <small>
                    Splice group {splice.group} · Batch {splice.batch}
                  </small>
                </td>
                <td data-caption="Floor">{splice.stage}</td>
                <td data-caption={`Start (${unit})`}>
                  {cutLength(splice.startMm * factor)}
                </td>
                <td data-caption={`End (${unit})`}>
                  {cutLength(splice.endMm * factor)}
                </td>
                <td data-caption={`Lap (${unit})`}>
                  {cutLength((splice.endMm - splice.startMm) * factor)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ColumnIssuesPanel({
  issues,
  onOpen,
  steelHref,
}: {
  issues: ColumnStageIssue[];
  onOpen: (issue: ColumnStageIssue) => void;
  steelHref: string;
}) {
  const actionable = [
    ...new Map(
      issues
        .filter((issue) => issue.severity !== 'info')
        .map((issue) => [
          `${issue.code}:${issue.stage}:${issue.column}:${issue.message}`,
          issue,
        ]),
    ).values(),
  ];
  if (!actionable.length) return null;
  return (
    <section aria-label="Column issues" className="boq-stage-subcard">
      <h4>
        {actionable.some((issue) => issue.severity === 'error')
          ? 'Column checks — action needed'
          : 'Column estimate notes'}
      </h4>
      {actionable.map((issue, i) => (
        <div className="boq-premium-check-row" key={i}>
          <span>
            <strong>
              {issue.stage} · {issue.column}
            </strong>
            <small>{issue.message}</small>
          </span>
          {issue.field === 'steel' ? (
            <Link href={steelHref}>Open quotation steel specification</Link>
          ) : (
            <button type="button" onClick={() => onOpen(issue)}>
              Open column details
            </button>
          )}
        </div>
      ))}
    </section>
  );
}
