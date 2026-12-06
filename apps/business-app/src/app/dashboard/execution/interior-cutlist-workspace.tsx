'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { InteriorDraft } from './interior-project';
import { recoverInteriorDraft } from './interior-project-schema';
import {
  InteriorNavigation,
  type InteriorTool,
} from './interior-workspace-home';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  CUTLIST_ITEMS,
  createCutlistPanel,
  cutlistAccessoryPanels,
  cutlistDrawerPanels,
  cutlistShelfPanels,
  cutlistPanels,
  DEFAULT_CUTLIST_OPTIONS,
  resolveCutlistOptions,
  type CutlistItemKey,
  type CutlistPanel,
  type CutlistBuildOptions,
  type PanelClearanceRule,
  type PanelEdgeBandRule,
  type PanelGrooveRule,
  type EdgeBandSide,
} from './interior-cutlist';
import {
  BOARD_SIZES,
  optimizeBoardLayout,
  type BoardPlacement,
} from './board-optimizer';
import {
  manufacturingForPanel,
  type HardwareInstruction,
  type MachiningOperation,
} from './manufacturing-rules';
import { buildFactoryLabels } from './factory-labels';
import { WardrobeUnitForm } from './wardrobe-unit-form';
import { PanelSizeInput } from './panel-size-input';
import {
  MachiningCallouts,
  PanelMachiningReview,
} from './panel-machining-review';
import {
  machiningNeedsReview,
  panelOperations,
  positionText,
  prepareMachiningDraft,
  resizeCutlistPanel,
  surfaceName,
} from './panel-machining';

const STORAGE_KEY = 'business-os-interior-cutlist-v1';
const PANEL_SIZE_FIELDS = [
  ['length', 'Length (mm)'],
  ['width', 'Width (mm)'],
  ['quantity', 'Qty'],
] as const;
const PANEL_CLEARANCE_FIELDS = [
  ['L', 'Length deduction (mm)'],
  ['W', 'Width deduction (mm)'],
  ['Lply', 'Length deduction × board thickness'],
  ['Wply', 'Width deduction × board thickness'],
] as const;
const EDGE_SIDES: EdgeBandSide[] = ['L1', 'L2', 'W1', 'W2'];
const DEFAULT_PANEL_GROOVE_RULE: PanelGrooveRule = {
  enabled: true,
  surface: 'A',
  direction: 'X',
  position: 80,
  startOffset: 80,
  endOffset: 80,
  grooveWidth: 4,
  depth: 8,
};
const WORKSHOP_FIELDS = [
  'deductions',
  'edgeBandThicknessAffectsCutSize',
  'edgeBandThickness',
  'edgeBandingPreset',
  'edgeBandingMaterial',
  'edgeBandingSideMaterials',
  'includeMachining',
  'groovePreset',
  'grooveDepth',
  'grooveWidth',
  'grooveOffset',
  'minifixCamDiameter',
  'minifixCamDepth',
  'minifixCamEndOffset',
  'minifixCamSideOffset',
  'minifixConnectorDiameter',
  'minifixConnectorDepth',
  'dowelDiameter',
  'dowelDepth',
  'dowelEndOffset',
  'holeEdgeOffset',
  'hingeCupDiameter',
  'hingeCupDepth',
  'shelfPinDiameter',
  'shelfPinDepth',
  'system32Pitch',
  'drawerWidthClearance',
  'drawerRunnerClearance',
] as const satisfies readonly (keyof CutlistBuildOptions)[];

function withWorkshopDefaults(
  options: CutlistBuildOptions,
  companyDefaults?: CutlistBuildOptions,
): CutlistBuildOptions {
  if (!companyDefaults) return options;
  const workshop = resolveCutlistOptions(companyDefaults);
  return {
    ...options,
    ...Object.fromEntries(
      WORKSHOP_FIELDS.map((field) => [field, workshop[field]]),
    ),
  } as CutlistBuildOptions;
}

function effectivePanelClearanceRules(
  rules: Record<string, PanelClearanceRule[]>,
  itemKey: CutlistItemKey,
  code: string,
): PanelClearanceRule[] {
  const prefix = itemKey + ':';
  const exactKey = prefix + code;
  if (Object.prototype.hasOwnProperty.call(rules, exactKey))
    return rules[exactKey] ?? [];
  const family = Object.entries(rules)
    .filter(
      ([key]) =>
        key.startsWith(prefix) &&
        key.endsWith('*') &&
        (prefix + code).startsWith(key.slice(0, -1)),
    )
    .sort(([a], [b]) => b.length - a.length)[0];
  return family?.[1] ?? [];
}

function clearanceDeduction(
  rules: PanelClearanceRule[],
  thickness: number,
  dimension: 'L' | 'W',
) {
  const thicknessField = dimension === 'L' ? 'Lply' : 'Wply';
  return rules.reduce(
    (sum, rule) => sum + rule[dimension] + rule[thicknessField] * thickness,
    0,
  );
}
export type InteriorProjectChoice = {
  id: string;
  kind: 'project' | 'lead';
  label: string;
  projectName: string;
  customerName: string;
  leadName: string;
  code: string;
  phone: string;
  address: string;
};
export function InteriorCutlistWorkspace({
  canCreate,
  projectChoices = [],
  initialDraft,
  companyDefaults,
  storageScope,
  projectId,
  tool = 'cabinets',
  onSave,
}: {
  canCreate: boolean;
  projectChoices?: readonly InteriorProjectChoice[];
  initialDraft?: InteriorDraft;
  companyDefaults?: CutlistBuildOptions;
  storageScope?: string;
  projectId?: string;
  tool?: InteriorTool;
  onSave?: (draft: InteriorDraft) => Promise<{ ok: boolean; message: string }>;
}) {
  const router = useRouter();
  const linkedCutlist = Boolean(projectId && tool === 'cutlist');
  const storageKey = storageScope ? `${STORAGE_KEY}:${storageScope}` : null;
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [projectName, setProjectName] = useState('Interior project');
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [leadName, setLeadName] = useState('');
  const [projectCode, setProjectCode] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [siteAddress, setSiteAddress] = useState('');
  const [itemKey, setItemKey] = useState<CutlistItemKey | ''>('');
  const [unitPickerOpen, setUnitPickerOpen] = useState(false);
  const [singlePanelOpen, setSinglePanelOpen] = useState(false);
  const [width, setWidth] = useState(1200);
  const [height, setHeight] = useState(2100);
  const [depth, setDepth] = useState(600);
  const [cabinetCount, setCabinetCount] = useState(1);
  const [buildOptions, setBuildOptions] = useState<CutlistBuildOptions>(() => ({
    ...resolveCutlistOptions(companyDefaults),
    panelFitMode: 'inner-to-inner',
  }));
  const [panels, setPanels] = useState<CutlistPanel[]>([]);
  const [unitDraft, setUnitDraft] = useState<CutlistPanel[]>([]);
  const [selectedDraftId, setSelectedDraftId] = useState('');
  const [draftSource, setDraftSource] = useState('');
  const generationOptions = useMemo(
    () => withWorkshopDefaults(buildOptions, companyDefaults),
    [buildOptions, companyDefaults],
  );
  const unitSource = JSON.stringify([
    itemKey,
    width,
    height,
    depth,
    cabinetCount,
    generationOptions,
  ]);
  const draftOutdated = unitDraft.length > 0 && draftSource !== unitSource;
  const draftInvalid = unitDraft.some(
    ({ length, width, quantity }) =>
      length <= 0 ||
      length > 100000 ||
      width <= 0 ||
      width > 100000 ||
      !Number.isInteger(quantity) ||
      quantity <= 0 ||
      quantity > 10000,
  );
  const selectedDraft = unitDraft.find((panel) => panel.id === selectedDraftId);
  const showProduction = !linkedCutlist || panels.length > 0;
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [boardKey, setBoardKey] = useState('2440x1220');
  const [allowRotation, setAllowRotation] = useState(true);
  const [labelPrintMode, setLabelPrintMode] = useState(false);
  const [cutlistPrintMode, setCutlistPrintMode] = useState(false);
  const [showBoardLayouts, setShowBoardLayouts] = useState(false);
  const [showFactoryLabels, setShowFactoryLabels] = useState(false);
  const item = useMemo(
    () =>
      CUTLIST_ITEMS.find((entry) => entry.key === itemKey) ?? CUTLIST_ITEMS[0]!,
    [itemKey],
  );
  const board =
    BOARD_SIZES.find((entry) => entry.key === boardKey) ?? BOARD_SIZES[0]!;
  const layout = useMemo(
    () =>
      optimizeBoardLayout(
        panels,
        board,
        buildOptions.trimAllowance,
        buildOptions.sawKerf,
        allowRotation,
      ),
    [
      allowRotation,
      board,
      buildOptions.sawKerf,
      buildOptions.trimAllowance,
      panels,
    ],
  );
  const factoryLabels = useMemo(() => buildFactoryLabels(layout), [layout]);

  // Hydrate the validated project-scoped browser draft after SSR; localStorage
  // is unavailable during server rendering. React batches these initial updates.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    try {
      const saved = recoverInteriorDraft(
        () => (storageKey ? localStorage.getItem(storageKey) : null),
        initialDraft,
      );
      if (saved?.projectName) {
        setProjectName(saved.projectName);
      }
      if (
        saved?.selectedProjectId &&
        projectChoices.some((choice) => choice.id === saved.selectedProjectId)
      )
        setSelectedProjectId(saved.selectedProjectId);
      if (saved?.customerName) setCustomerName(saved.customerName);
      if (saved?.leadName) setLeadName(saved.leadName);
      if (saved?.projectCode) setProjectCode(saved.projectCode);
      if (saved?.contactPhone) setContactPhone(saved.contactPhone);
      if (saved?.siteAddress) setSiteAddress(saved.siteAddress);
      if (saved?.boardKey) setBoardKey(saved.boardKey);
      if (typeof saved?.allowRotation === 'boolean')
        setAllowRotation(saved.allowRotation);
      if (Array.isArray(saved?.panels)) {
        setPanels(saved.panels);
      }
      if (saved?.buildOptions) {
        setBuildOptions({
          ...DEFAULT_CUTLIST_OPTIONS,
          ...saved.buildOptions,
          deductions: {
            ...DEFAULT_CUTLIST_OPTIONS.deductions,
            ...saved.buildOptions.deductions,
          },
          edgeBandingSideMaterials: {
            ...DEFAULT_CUTLIST_OPTIONS.edgeBandingSideMaterials,
            ...saved.buildOptions.edgeBandingSideMaterials,
          },
          panelClearanceRules: {
            ...companyDefaults?.panelClearanceRules,
            ...saved.buildOptions.panelClearanceRules,
          },
          panelGrainRules: {
            ...companyDefaults?.panelGrainRules,
            ...saved.buildOptions.panelGrainRules,
          },
          panelEdgeBandingRules: {
            ...companyDefaults?.panelEdgeBandingRules,
            ...saved.buildOptions.panelEdgeBandingRules,
          },
          panelGrooveRules: {
            ...companyDefaults?.panelGrooveRules,
            ...saved.buildOptions.panelGrooveRules,
          },
          panelFitMode: 'inner-to-inner',
        });
      }
    } catch {
      // A corrupt browser draft should not block the cutlist.
    } finally {
      setDraftLoaded(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Loads the saved draft once per storage key, draft and project list.
  }, [storageKey, initialDraft, projectChoices]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (!draftLoaded || !storageKey) return;
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          projectName,
          selectedProjectId,
          customerName,
          leadName,
          projectCode,
          contactPhone,
          siteAddress,
          panels,
          buildOptions,
          boardKey,
          allowRotation,
        }),
      );
    } catch {
      /* Saving to the company database remains available. */
    }
  }, [
    storageKey,
    boardKey,
    allowRotation,
    buildOptions,
    contactPhone,
    customerName,
    draftLoaded,
    leadName,
    panels,
    projectCode,
    projectName,
    selectedProjectId,
    siteAddress,
  ]);

  const chooseProject = (id: string) => {
    setSelectedProjectId(id);
    const choice = projectChoices.find((entry) => entry.id === id);
    if (!choice) return;
    setProjectName(choice.projectName || choice.label);
    setCustomerName(choice.customerName);
    setLeadName(choice.leadName);
    setProjectCode(choice.code);
    setContactPhone(choice.phone);
    setSiteAddress(choice.address);
  };

  const currentDraft = (): InteriorDraft => ({
    projectName,
    selectedProjectId,
    customerName,
    leadName,
    projectCode,
    contactPhone,
    siteAddress,
    panels,
    buildOptions,
    boardKey,
    allowRotation,
  });
  const saveProject = async () => {
    if (!onSave || !canCreate) return true;
    setSaving(true);
    setSaveMessage('');
    try {
      const result = await onSave(currentDraft());
      setSaveMessage(result.message);
      if (result.ok && storageKey) {
        try {
          localStorage.removeItem(storageKey);
        } catch {
          /* The project is saved even if browser storage is blocked. */
        }
      }
      return result.ok;
    } catch {
      setSaveMessage('Project could not be saved. Please retry.');
      return false;
    } finally {
      setSaving(false);
    }
  };
  const chooseItem = (key: CutlistItemKey) => {
    if (key === itemKey) return;
    if (
      unitDraft.length &&
      !window.confirm(
        'Discard the current panel draft and choose another unit?',
      )
    )
      return;
    setUnitDraft([]);
    setSelectedDraftId('');
    setCabinetCount(1);
    const next = CUTLIST_ITEMS.find((entry) => entry.key === key)!;
    setItemKey(key);
    setWidth(next.defaults.width);
    setHeight(next.defaults.height);
    setDepth(next.defaults.depth);
  };
  const setGeneratedPanels = (panels: CutlistPanel[]) => {
    const draft = panels.map(prepareMachiningDraft);
    setUnitDraft(draft);
    setDraftSource(unitSource);
    setSelectedDraftId(draft[0]?.id ?? '');
  };
  const generatePanels = () => {
    if (
      !canCreate ||
      !itemKey ||
      itemKey === 'wardrobe' ||
      width <= 0 ||
      height <= 0 ||
      depth <= 0
    )
      return;
    setGeneratedPanels([
      ...cutlistPanels(
        item,
        { width, height, depth },
        cabinetCount,
        generationOptions,
      ),
      ...cutlistShelfPanels(
        item,
        { width, height, depth },
        cabinetCount,
        generationOptions,
      ),
      ...cutlistDrawerPanels(
        item,
        { width, height, depth },
        cabinetCount,
        generationOptions,
      ),
      ...cutlistAccessoryPanels(
        item,
        { width, height, depth },
        cabinetCount,
        generationOptions,
      ),
    ]);
  };
  const addItem = () => {
    if (!canCreate || !unitDraft.length || draftOutdated || draftInvalid)
      return;
    setPanels((current) => [...current, ...unitDraft]);
    setUnitDraft([]);
    setSelectedDraftId('');
    setItemKey('');
    setUnitPickerOpen(false);
    setSinglePanelOpen(false);
  };
  const addSinglePanel = (data: FormData) => {
    const name = String(data.get('name') ?? '').trim();
    const length = Number(data.get('length'));
    const width = Number(data.get('width'));
    const quantity = Number(data.get('quantity'));
    if (
      !canCreate ||
      !name ||
      ![length, width, quantity].every(
        (value) => Number.isFinite(value) && value >= 1,
      )
    )
      return;
    const panel = createCutlistPanel(
      item,
      'Custom panel',
      `CUSTOM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      length,
      width,
      quantity,
      1,
      { ...generationOptions, groovePreset: 'none' },
    );
    setPanels((current) => [...current, { ...panel, panel: name }]);
    setSinglePanelOpen(false);
  };
  const updatePanel = (
    id: string,
    field: 'length' | 'width' | 'quantity',
    value: number,
  ) => {
    setPanels((current) =>
      current.map((panel) =>
        panel.id === id ? resizeCutlistPanel(panel, field, value) : panel,
      ),
    );
  };
  const selectedPanelRuleKey =
    selectedDraft && itemKey ? itemKey + ':' + selectedDraft.code : '';
  const selectedPanelClearanceRules =
    selectedDraft && itemKey
      ? effectivePanelClearanceRules(
          buildOptions.panelClearanceRules,
          itemKey,
          selectedDraft.code,
        )
      : [];
  const selectedPanelGrainRule = selectedPanelRuleKey
    ? (buildOptions.panelGrainRules[selectedPanelRuleKey] ?? 'any')
    : 'any';
  const selectedPanelGrooveRule = selectedPanelRuleKey
    ? buildOptions.panelGrooveRules[selectedPanelRuleKey]
    : undefined;

  const savePanelOptions = (nextOptions: CutlistBuildOptions) => {
    setBuildOptions(nextOptions);
    setDraftSource(
      JSON.stringify([
        itemKey,
        width,
        height,
        depth,
        cabinetCount,
        withWorkshopDefaults(nextOptions, companyDefaults),
      ]),
    );
  };

  const updatePanelClearanceRules = (nextRules: PanelClearanceRule[]) => {
    if (!selectedDraft || !selectedPanelRuleKey) return;
    const oldRules = selectedPanelClearanceRules;
    setUnitDraft((current) =>
      current.map((row) => {
        if (row.code !== selectedDraft.code) return row;
        const length = Math.max(
          0,
          row.length +
            clearanceDeduction(oldRules, row.thickness, 'L') -
            clearanceDeduction(nextRules, row.thickness, 'L'),
        );
        const panelWidth = Math.max(
          0,
          row.width +
            clearanceDeduction(oldRules, row.thickness, 'W') -
            clearanceDeduction(nextRules, row.thickness, 'W'),
        );
        const changed = length !== row.length || panelWidth !== row.width;
        return {
          ...row,
          length,
          width: panelWidth,
          edgeBanding: {
            ...row.edgeBanding,
            L1: { ...row.edgeBanding.L1, dimension: length },
            L2: { ...row.edgeBanding.L2, dimension: length },
            W1: { ...row.edgeBanding.W1, dimension: panelWidth },
            W2: { ...row.edgeBanding.W2, dimension: panelWidth },
          },
          ...(changed ? { machiningReviewed: false } : {}),
        };
      }),
    );
    savePanelOptions({
      ...buildOptions,
      panelClearanceRules: {
        ...buildOptions.panelClearanceRules,
        [selectedPanelRuleKey]: nextRules,
      },
    });
  };

  const updatePanelGrainRule = (rule: 'any' | 'length' | 'width' | 'free') => {
    if (!selectedDraft || !selectedPanelRuleKey) return;
    const nextOptions = {
      ...buildOptions,
      panelGrainRules: {
        ...buildOptions.panelGrainRules,
        [selectedPanelRuleKey]: rule,
      },
    };
    const defaultGrain = generationOptions.globalGrain
      ? generationOptions.grain
      : 'free';
    setUnitDraft((current) =>
      current.map((row) =>
        row.code === selectedDraft.code
          ? {
              ...row,
              grain: row.panel.toLowerCase().includes('back panel')
                ? 'none'
                : rule === 'any'
                  ? defaultGrain
                  : rule,
            }
          : row,
      ),
    );
    savePanelOptions(nextOptions);
  };

  const updatePanelGrooveRule = (rule?: PanelGrooveRule) => {
    if (!selectedDraft || !itemKey || !selectedPanelRuleKey) return;
    const nextRules = { ...buildOptions.panelGrooveRules };
    if (rule) nextRules[selectedPanelRuleKey] = rule;
    else delete nextRules[selectedPanelRuleKey];
    const nextOptions = { ...buildOptions, panelGrooveRules: nextRules };
    const machining = manufacturingForPanel(
      itemKey,
      selectedDraft.panel,
      selectedDraft.length,
      selectedDraft.width,
      {
        ...withWorkshopDefaults(nextOptions, companyDefaults),
        includeMachining: true,
      },
      selectedDraft.code,
    );
    const grooves = machining.machining.filter(
      (operation) => operation.type === 'groove',
    );
    setUnitDraft((current) =>
      current.map((row) =>
        row.id === selectedDraft.id
          ? {
              ...row,
              machining: [
                ...row.machining.filter(
                  (operation) => operation.type !== 'groove',
                ),
                ...grooves,
              ],
              machiningReviewed: false,
            }
          : row,
      ),
    );
    savePanelOptions(nextOptions);
  };

  const generateStandardPanelMachining = () => {
    if (!selectedDraft || !itemKey) return;
    const machining = manufacturingForPanel(
      itemKey,
      selectedDraft.panel,
      selectedDraft.length,
      selectedDraft.width,
      { ...generationOptions, includeMachining: true },
      selectedDraft.code,
    );
    setUnitDraft((current) =>
      current.map((row) =>
        row.id === selectedDraft.id
          ? {
              ...row,
              hardwareItems: machining.hardwareItems,
              machining: machining.machining,
              machiningReviewed: false,
            }
          : row,
      ),
    );
  };

  const handleSelectedPanelChange = (edited: CutlistPanel) => {
    if (!selectedDraft) return;
    const edgeBandingChanged = edited.edgeBanding !== selectedDraft.edgeBanding;
    setUnitDraft((current) =>
      current.map((row) => {
        if (row.id === edited.id) return edited;
        if (edgeBandingChanged && row.code === edited.code)
          return {
            ...row,
            edge: edited.edge,
            edgeBanding: edited.edgeBanding,
            machiningReviewed: false,
          };
        return row;
      }),
    );
    if (edgeBandingChanged && selectedPanelRuleKey) {
      const edgeRule = EDGE_SIDES.reduce((result, side) => {
        result[side] = {
          material: edited.edgeBanding[side].material,
          thickness: edited.edgeBanding[side].thickness,
        };
        return result;
      }, {} as PanelEdgeBandRule);
      savePanelOptions({
        ...buildOptions,
        panelEdgeBandingRules: {
          ...buildOptions.panelEdgeBandingRules,
          [selectedPanelRuleKey]: edgeRule,
        },
      });
    }
  };

  const totalPanels = panels.reduce((sum, row) => sum + row.quantity, 0);
  const manufacturingSummary = useMemo(() => {
    const hardware = new Map<string, HardwareInstruction>();
    const machining = new Map<
      string,
      MachiningOperation & { quantity: number }
    >();
    for (const panel of panels) {
      for (const item of panel.hardwareItems ?? []) {
        const key = `${item.type}:${item.name}`;
        const current = hardware.get(key);
        hardware.set(key, {
          ...(current ?? item),
          quantity: (current?.quantity ?? 0) + item.quantity * panel.quantity,
        });
      }
      for (const operation of panel.machining ?? []) {
        const key = `${operation.operation}:${operation.diameter ?? ''}:${operation.depth ?? ''}`;
        const current = machining.get(key);
        machining.set(key, {
          ...(current ?? operation),
          quantity: (current?.quantity ?? 0) + panel.quantity,
        });
      }
    }
    return {
      hardware: [...hardware.values()],
      machining: [...machining.values()],
    };
  }, [panels]);
  const machiningDetails = useMemo(
    () =>
      panels.flatMap((panel) => {
        const reviewedEntries = new Map(
          panelOperations(panel).map(({ index, code }) => [index, code]),
        );
        return (panel.machining ?? []).map((operation, index) => ({
          ...operation,
          operationCode: reviewedEntries.get(index),
          pending: reviewedEntries.has(index) && machiningNeedsReview(panel),
          surfaceLabel: operation.surface
            ? surfaceName(panel, operation.surface)
            : operation.face,
          position: operation.surface
            ? positionText(panel, operation)
            : `X ${operation.x} · Y ${operation.y} mm`,
          panelCode: panel.code,
          panelName: panel.panel,
          quantity: panel.quantity,
          key: panel.id + '-' + index,
        }));
      }),
    [panels],
  );
  const exportCsv = () => {
    const rows = [
      [
        'Code',
        'Item',
        'Panel',
        'Length (mm)',
        'Width (mm)',
        'Qty',
        'Material',
        'Thickness (mm)',
        'Backing (mm)',
        'Inner laminate',
        'Inner laminate thickness (mm)',
        'Outer laminate',
        'Outer laminate thickness (mm)',
        'Laminate application',
        'Both-side colour match',
        'Edge',
        'Grain',
        'Construction',
        'Hardware',
        'Finish',
        'Door count',
        'Board',
        'X (mm)',
        'Y (mm)',
        'Rotated',
      ],
      ...layout.flatMap((boardLayout) =>
        boardLayout.placements.map((placement) => {
          const row = panels.find(
            (entry) => entry.id === placement.sourcePanelId,
          );
          return [
            placement.code,
            row?.item ?? '',
            placement.label,
            String(placement.length),
            String(placement.width),
            '1',
            row?.material ?? '',
            String(row?.thickness ?? placement.thickness),
            String(row?.backingThickness ?? ''),
            row?.innerLaminate ?? '',
            String(row?.innerLaminateThickness ?? ''),
            row?.outerLaminate ?? '',
            String(row?.outerLaminateThickness ?? ''),
            row?.laminateApplication ?? '',
            row?.matchLaminateSides ? 'Yes' : 'No',
            row?.edge ?? '',
            placement.grain,
            row?.construction ?? '',
            row?.hardware ?? '',
            row?.finish ?? '',
            String(row?.doorCount ?? ''),
            String(placement.board),
            String(placement.x),
            String(placement.y),
            placement.rotated ? 'Yes' : 'No',
          ];
        }),
      ),
    ];
    const csv = rows
      .map((row) =>
        row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(','),
      )
      .join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${projectName.trim() || 'interior-cutlist'}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const printCutlist = () => {
    const reset = () => setCutlistPrintMode(false);
    window.addEventListener('afterprint', reset, { once: true });
    setCutlistPrintMode(true);
    window.setTimeout(() => window.print(), 180);
  };

  const printLabels = () => {
    const reset = () => setLabelPrintMode(false);
    window.addEventListener('afterprint', reset, { once: true });
    setLabelPrintMode(true);
    window.setTimeout(() => window.print(), 180);
  };

  return (
    <main
      onClickCapture={(event) => {
        const anchor = (event.target as HTMLElement).closest('a');
        if (
          !anchor ||
          !onSave ||
          !canCreate ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          event.button !== 0
        )
          return;
        const href = anchor.getAttribute('href');
        if (!href?.startsWith('/dashboard/execution/cutlist')) return;
        event.preventDefault();
        event.stopPropagation();
        if (!saving)
          void saveProject().then((ok) => {
            if (ok) router.push(href);
          });
      }}
      className={`erp-page interior-cutlist-page${projectId && !linkedCutlist ? ` interior-tool-page interior-tool-${tool}` : ''}${
        labelPrintMode ? ' interior-cutlist-print-labels' : ''
      }${cutlistPrintMode ? ' interior-cutlist-print-cutlist' : ''}`}
    >
      <header className="interior-cutlist-hero">
        <div className="interior-cutlist-hero-copy">
          {linkedCutlist && (
            <p className="boq-register-eyebrow">Interior workspace</p>
          )}
          <h1>
            {linkedCutlist
              ? 'Prepare cutlist'
              : projectId
                ? `${projectName} · ${tool === 'boards' ? 'Board Layout' : tool === 'hardware' ? 'Hardware' : tool === 'labels' ? 'Labels' : tool === 'cutlist' ? 'Cutlist' : 'Cabinets'}`
                : 'Interior Cutlist'}
          </h1>
          <p>
            {linkedCutlist
              ? 'Add cabinet units and generate factory panels for this linked project.'
              : 'Prepare cabinet panel schedules from the same Business OS workspace.'}
          </p>
          {linkedCutlist && (
            <div className="interior-cutlist-linked-context" aria-live="polite">
              <strong>{projectName}</strong>
              <span>
                {[customerName || leadName, projectCode]
                  .filter(Boolean)
                  .join(' · ') || 'Linked interior project'}
              </span>
            </div>
          )}
        </div>
        {!linkedCutlist && (
          <div className="interior-cutlist-actions">
            <button
              className="erp-button"
              type="button"
              onClick={saveProject}
              disabled={!canCreate || !projectName.trim()}
            >
              Save prepared cutlist
            </button>
            <Link className="erp-button" href="/dashboard/execution/cutlist">
              Projects
            </Link>
            {onSave && (
              <button
                type="button"
                className="erp-button interior-hub-primary"
                disabled={!canCreate || saving || !draftLoaded}
                onClick={() => void saveProject()}
              >
                {saving ? 'Saving…' : 'Save Project'}
              </button>
            )}
            <Link
              className="erp-button"
              href="/dashboard/execution/cutlist/settings"
            >
              Cutlist settings
            </Link>
            <button
              className="erp-button"
              type="button"
              onClick={exportCsv}
              disabled={!panels.length}
            >
              Export CSV
            </button>
            <button
              className="erp-button"
              type="button"
              onClick={printCutlist}
              disabled={!panels.length}
            >
              Print factory cutlist
            </button>
            <button
              className="erp-button"
              type="button"
              onClick={printLabels}
              disabled={!factoryLabels.length}
            >
              Print small labels
            </button>
          </div>
        )}
      </header>
      {saveMessage && (
        <p role="status" className="interior-save-message">
          {saveMessage}
        </p>
      )}
      {projectId && !linkedCutlist && (
        <>
          <InteriorNavigation active={tool} projectId={projectId} />
          <Link
            className="interior-cabinets-link"
            href={`/dashboard/execution/cutlist/${projectId}/cabinets`}
          >
            Cabinets &amp; project details
          </Link>
        </>
      )}
      <section className="interior-cutlist-layout">
        <div
          className="interior-cutlist-card interior-cutlist-config-card unit-config"
          id="interior-step-cabinet"
        >
          {!linkedCutlist && (
            <>
              <label className="boq-stage-field">
                <span>Project / customer / lead</span>
                <select
                  value={selectedProjectId}
                  onChange={(event) => chooseProject(event.target.value)}
                >
                  <option value="">Manual workshop entry</option>
                  {projectChoices.map((choice) => (
                    <option
                      key={`${choice.kind}-${choice.id}`}
                      value={choice.id}
                    >
                      {choice.label}
                    </option>
                  ))}
                </select>
                <input
                  value={projectName}
                  onChange={(event) => setProjectName(event.target.value)}
                />
              </label>
              <div className="interior-cutlist-fields interior-cutlist-project-fields">
                <label className="boq-stage-field">
                  <span>Customer</span>
                  <input
                    value={customerName}
                    onChange={(event) => setCustomerName(event.target.value)}
                  />
                </label>
                <label className="boq-stage-field">
                  <span>Lead</span>
                  <input
                    value={leadName}
                    onChange={(event) => setLeadName(event.target.value)}
                  />
                </label>
                <label className="boq-stage-field">
                  <span>Project code</span>
                  <input
                    value={projectCode}
                    onChange={(event) => setProjectCode(event.target.value)}
                  />
                </label>
                <label className="boq-stage-field">
                  <span>Phone</span>
                  <input
                    value={contactPhone}
                    onChange={(event) => setContactPhone(event.target.value)}
                  />
                </label>
                <label className="boq-stage-field interior-cutlist-project-address">
                  <span>Site address</span>
                  <input
                    value={siteAddress}
                    onChange={(event) => setSiteAddress(event.target.value)}
                  />
                </label>
              </div>
            </>
          )}
          <div
            className={
              itemKey
                ? 'unit-workbench unit-workbench-active'
                : 'unit-workbench'
            }
          >
            <div className="unit-workbench-rail">
              <section className="unit-workbench-card">
                <button
                  type="button"
                  className="boq-guided-primary unit-start"
                  aria-expanded={unitPickerOpen}
                  onClick={() => setUnitPickerOpen((open) => !open)}
                  disabled={!canCreate}
                >
                  ＋ Add Unit
                </button>
              </section>
              {unitPickerOpen && (
                <section className="unit-workbench-card">
                  <div className="unit-card-heading">
                    <h2>Choose unit</h2>
                    {!itemKey && (
                      <button
                        className="boq-stage-outline"
                        type="button"
                        onClick={() => setSinglePanelOpen(true)}
                      >
                        ＋ Add Panel
                      </button>
                    )}
                  </div>
                  <div className="unit-picker">
                    {CUTLIST_ITEMS.map((entry) => (
                      <button
                        key={entry.key}
                        className="boq-stage-outline"
                        type="button"
                        aria-pressed={entry.key === itemKey}
                        onClick={() => chooseItem(entry.key)}
                      >
                        {entry.label}
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {singlePanelOpen && (
                <form
                  className="unit-workbench-card"
                  onSubmit={(event) => {
                    event.preventDefault();
                    addSinglePanel(new FormData(event.currentTarget));
                  }}
                >
                  <div className="unit-card-heading">
                    <h2>Add Panel</h2>
                  </div>
                  <div className="unit-grid unit-panel-fields">
                    <label className="unit-field">
                      Name
                      <input autoFocus name="name" required maxLength={160} />
                    </label>
                    <label className="unit-field">
                      Length (mm)
                      <input name="length" type="number" required min="1" />
                    </label>
                    <label className="unit-field">
                      Width (mm)
                      <input name="width" type="number" required min="1" />
                    </label>
                    <label className="unit-field">
                      Qty
                      <input name="quantity" type="number" required min="1" />
                    </label>
                  </div>
                  <div className="unit-panel-actions">
                    <button
                      type="button"
                      className="boq-stage-outline"
                      onClick={() => setSinglePanelOpen(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="boq-guided-primary"
                      disabled={!canCreate}
                    >
                      Add Panel
                    </button>
                  </div>
                </form>
              )}
            </div>
            {itemKey && (
              <section className="unit-workbench-card unit-workbench-editor">
                <div className="unit-card-heading">
                  <h2>{item.label}</h2>
                  <button
                    className="boq-stage-outline"
                    type="button"
                    aria-expanded={singlePanelOpen}
                    onClick={() => setSinglePanelOpen((open) => !open)}
                  >
                    ＋ Add Panel
                  </button>
                </div>
                {itemKey === 'wardrobe' ? (
                  <WardrobeUnitForm
                    item={item}
                    options={generationOptions}
                    canCreate={canCreate}
                    hasDraft={unitDraft.length > 0}
                    onChange={() => setDraftSource('')}
                    onGenerate={setGeneratedPanels}
                  />
                ) : (
                  <>
                    <div className="interior-cutlist-fields">
                      <label className="boq-stage-field">
                        <span>Width (mm)</span>
                        <input
                          type="number"
                          min="1"
                          value={width}
                          onChange={(event) =>
                            setWidth(Number(event.target.value))
                          }
                        />
                      </label>
                      <label className="boq-stage-field">
                        <span>Height (mm)</span>
                        <input
                          type="number"
                          min="1"
                          value={height}
                          onChange={(event) =>
                            setHeight(Number(event.target.value))
                          }
                        />
                      </label>
                      <label className="boq-stage-field">
                        <span>Depth (mm)</span>
                        <input
                          type="number"
                          min="1"
                          value={depth}
                          onChange={(event) =>
                            setDepth(Number(event.target.value))
                          }
                        />
                      </label>
                      <label className="boq-stage-field">
                        <span>Cabinet quantity</span>
                        <input
                          type="number"
                          min="1"
                          value={cabinetCount}
                          onChange={(event) =>
                            setCabinetCount(Number(event.target.value))
                          }
                        />
                      </label>
                    </div>
                    <div className="interior-cutlist-options">
                      <label className="boq-stage-field">
                        <span>Construction</span>
                        <select
                          value={buildOptions.construction}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              construction: event.target.value as
                                'box' | 'frame',
                            }))
                          }
                        >
                          <option value="box">Box work</option>
                          <option value="frame">Frame work</option>
                        </select>
                      </label>

                      <label className="boq-stage-field">
                        <span>Unit variant</span>
                        <select
                          value={buildOptions.unitVariant}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              unitVariant: event.target
                                .value as CutlistBuildOptions['unitVariant'],
                            }))
                          }
                        >
                          <option value="standard">Standard box</option>
                          <option value="open">Open unit</option>
                          <option value="single">Single shutter</option>
                          <option value="double">Double shutter</option>
                          <option value="top_extended">Top extended</option>
                          <option value="lift">Lift-up shutter</option>
                          <option value="frame">Frame / loft pattas</option>
                          <option value="drawer">Drawer unit</option>
                          <option value="glass">Glass display</option>
                          <option value="sink">Sink unit</option>
                          <option value="bottle_pullout">Bottle pullout</option>
                          <option value="tandem2">2 tandem basket</option>
                          <option value="tandem3">3 tandem basket</option>
                          <option value="corner">Corner unit</option>
                        </select>
                      </label>
                      <label className="boq-stage-field">
                        <span>Shelf plan</span>
                        <select
                          value={buildOptions.shelfPlanMode}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              shelfPlanMode: event.target
                                .value as CutlistBuildOptions['shelfPlanMode'],
                            }))
                          }
                        >
                          <option value="standard">
                            Automatic shelf count
                          </option>
                          <option value="manual">Manual exact count</option>
                        </select>
                        <small>
                          Automatic uses the standard shelf quantity for the
                          selected unit; Manual lets you enter the exact shelf
                          count.
                        </small>
                      </label>
                      {buildOptions.unitVariant === 'corner' && (
                        <>
                          <p className="interior-cutlist-field-help">
                            Corner measurements apply only to an L-shaped corner
                            unit. Use the diagram for the left run, right run,
                            return, post and corner shutters.
                          </p>
                          {(
                            [
                              'cornerLeftWidth',
                              'cornerRightWidth',
                              'cornerReturnDepth',
                              'cornerPostWidth',
                              'cornerShutterCount',
                            ] as const
                          ).map((key) => (
                            <label className="boq-stage-field" key={key}>
                              <span>
                                {
                                  {
                                    cornerLeftWidth: 'Corner left width (mm)',
                                    cornerRightWidth: 'Corner right width (mm)',
                                    cornerReturnDepth:
                                      'Corner return depth (mm)',
                                    cornerPostWidth: 'Corner post width (mm)',
                                    cornerShutterCount: 'Corner shutters',
                                  }[key]
                                }
                              </span>
                              <input
                                type="number"
                                min={key === 'cornerPostWidth' ? 25 : 0}
                                value={buildOptions[key]}
                                onChange={(event) =>
                                  setBuildOptions((current) => ({
                                    ...current,
                                    [key]: Math.max(
                                      key === 'cornerPostWidth' ? 25 : 0,
                                      Number(event.target.value),
                                    ),
                                  }))
                                }
                              />
                            </label>
                          ))}
                        </>
                      )}
                      <label className="boq-stage-field">
                        <span>Number of doors</span>
                        <input
                          type="number"
                          min="1"
                          value={buildOptions.doorCount}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              doorCount: Math.max(
                                1,
                                Number(event.target.value),
                              ),
                            }))
                          }
                        />
                      </label>
                      <label className="boq-stage-field">
                        <span>Door system</span>
                        <select
                          value={buildOptions.doorStyle}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              doorStyle: event.target
                                .value as CutlistBuildOptions['doorStyle'],
                            }))
                          }
                        >
                          <option value="hinged">Hinged shutters</option>
                          <option value="sliding">Sliding shutters</option>
                        </select>
                      </label>
                      {buildOptions.doorStyle === 'sliding' && (
                        <>
                          <label className="boq-stage-field">
                            <span>Sliding doors</span>
                            <select
                              value={buildOptions.slidingDoorCount}
                              onChange={(event) =>
                                setBuildOptions((current) => ({
                                  ...current,
                                  slidingDoorCount: Number(
                                    event.target.value,
                                  ) as 2 | 3,
                                }))
                              }
                            >
                              <option value="2">2 doors</option>
                              <option value="3">3 doors</option>
                            </select>
                          </label>
                          <label className="boq-stage-field">
                            <span>Sliding overlap (mm)</span>
                            <input
                              type="number"
                              min="0"
                              value={buildOptions.slidingDoorOverlap}
                              onChange={(event) =>
                                setBuildOptions((current) => ({
                                  ...current,
                                  slidingDoorOverlap: Math.max(
                                    0,
                                    Number(event.target.value),
                                  ),
                                }))
                              }
                            />
                          </label>
                        </>
                      )}
                      <label className="boq-stage-field">
                        <span>Number of drawers</span>
                        <input
                          type="number"
                          min="0"
                          value={buildOptions.drawerCount}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              drawerCount: Math.max(
                                0,
                                Number(event.target.value),
                              ),
                            }))
                          }
                        />
                      </label>
                      <label className="boq-stage-field">
                        <span>Grain direction</span>
                        <select
                          value={buildOptions.grain}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              grain: event.target
                                .value as CutlistBuildOptions['grain'],
                            }))
                          }
                        >
                          <option value="length">Length</option>
                          <option value="width">Width</option>
                          <option value="free">Free / optimize rotation</option>
                        </select>
                      </label>
                      <label className="boq-stage-field">
                        <span>Plywood thickness</span>
                        <select
                          value={buildOptions.plyThickness}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              plyThickness: Number(event.target.value),
                            }))
                          }
                        >
                          {[6, 9, 12, 16, 18, 25].map((value) => (
                            <option key={value} value={value}>
                              {value} mm
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="boq-stage-field">
                        <span>Back panel thickness</span>
                        <select
                          value={buildOptions.backPanelThickness}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              backPanelThickness: Number(event.target.value),
                            }))
                          }
                        >
                          {[3, 6, 9, 12].map((value) => (
                            <option key={value} value={value}>
                              {value} mm
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="boq-stage-field">
                        <span>Inner laminate</span>
                        <select
                          value={buildOptions.innerLaminate}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              innerLaminate: event.target.value,
                              ...(current.matchLaminateSides
                                ? { outerLaminate: event.target.value }
                                : {}),
                            }))
                          }
                        >
                          {buildOptions.laminateLibrary.map((laminate) => (
                            <option key={laminate}>{laminate}</option>
                          ))}
                        </select>
                      </label>
                      <label className="boq-stage-field">
                        <span>Inner laminate thickness</span>
                        <select
                          value={buildOptions.innerLaminateThickness}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              innerLaminateThickness: Number(
                                event.target.value,
                              ),
                              ...(current.matchLaminateSides
                                ? {
                                    outerLaminateThickness: Number(
                                      event.target.value,
                                    ),
                                  }
                                : {}),
                            }))
                          }
                        >
                          {[0.6, 0.8, 1, 1.5, 2].map((value) => (
                            <option key={value} value={value}>
                              {value} mm
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="boq-stage-field">
                        <span>Outer laminate</span>
                        <select
                          value={buildOptions.outerLaminate}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              outerLaminate: event.target.value,
                              ...(current.matchLaminateSides
                                ? { innerLaminate: event.target.value }
                                : {}),
                            }))
                          }
                        >
                          {buildOptions.laminateLibrary.map((laminate) => (
                            <option key={laminate}>{laminate}</option>
                          ))}
                        </select>
                      </label>
                      <label className="boq-stage-field">
                        <span>Outer laminate thickness</span>
                        <select
                          value={buildOptions.outerLaminateThickness}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              outerLaminateThickness: Number(
                                event.target.value,
                              ),
                              ...(current.matchLaminateSides
                                ? {
                                    innerLaminateThickness: Number(
                                      event.target.value,
                                    ),
                                  }
                                : {}),
                            }))
                          }
                        >
                          {[0.6, 0.8, 1, 1.5, 2].map((value) => (
                            <option key={value} value={value}>
                              {value} mm
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="boq-stage-field">
                        <span>Laminate application</span>
                        <select
                          value={buildOptions.laminateApplication}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              laminateApplication: event.target.value as
                                'pre-cut' | 'post-cut',
                            }))
                          }
                        >
                          <option value="pre-cut">
                            Paste full board, then cut
                          </option>
                          <option value="post-cut">
                            Cut panels, then laminate
                          </option>
                        </select>
                      </label>
                      <label className="interior-cutlist-rotation-toggle">
                        <input
                          type="checkbox"
                          checked={buildOptions.matchLaminateSides}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              matchLaminateSides: event.target.checked,
                              ...(event.target.checked
                                ? {
                                    outerLaminate: current.innerLaminate,
                                    outerLaminateThickness:
                                      current.innerLaminateThickness,
                                  }
                                : {}),
                            }))
                          }
                        />
                        <span>
                          <strong>Match both-side colour</strong>
                          <small>
                            Keep laminate colour and thickness identical before
                            cutting.
                          </small>
                        </span>
                      </label>
                      <label className="boq-stage-field">
                        <span>Hardware</span>
                        <select
                          value={buildOptions.hardware}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              hardware: event.target.value,
                            }))
                          }
                        >
                          <option>Standard hardware</option>
                          <option>Hettich</option>
                          <option>Blum</option>
                          <option>Hafele</option>
                        </select>
                      </label>
                      <label className="boq-stage-field">
                        <span>Finish</span>
                        <select
                          value={buildOptions.finish}
                          onChange={(event) =>
                            setBuildOptions((current) => ({
                              ...current,
                              finish: event.target.value,
                            }))
                          }
                        >
                          <option>Laminate</option>
                          <option>Acrylic</option>
                          <option>PU</option>
                          <option>Veneer</option>
                        </select>
                      </label>
                    </div>
                    <button
                      className="boq-guided-primary"
                      type="button"
                      onClick={generatePanels}
                      disabled={!canCreate}
                    >
                      {unitDraft.length
                        ? 'Regenerate Panels'
                        : 'Generate Panels'}
                    </button>
                  </>
                )}
              </section>
            )}
          </div>
          {selectedDraft && (
            <section
              className="interior-unit-review"
              aria-label="Review draft panels"
            >
              <h2>Review draft panels</h2>
              <div className="interior-unit-review-grid">
                <div className="interior-unit-draft-list">
                  {unitDraft.map((row) => (
                    <div className="interior-unit-draft-row" key={row.id}>
                      <button
                        className="boq-stage-outline"
                        type="button"
                        aria-pressed={row.id === selectedDraft.id}
                        onClick={() => setSelectedDraftId(row.id)}
                      >
                        <strong>{row.code}</strong> · {row.panel}
                        {machiningNeedsReview(row) && (
                          <small>Machining pending review</small>
                        )}
                      </button>
                      <div className="interior-unit-draft-size">
                        {PANEL_SIZE_FIELDS.map(([field, title]) => (
                          <label className="boq-stage-field" key={field}>
                            <span>{title}</span>
                            <PanelSizeInput
                              label={`${row.code} ${title}`}
                              value={row[field]}
                              quantity={field === 'quantity'}
                              disabled={!canCreate}
                              onChange={(value) =>
                                setUnitDraft((current) =>
                                  current.map((panel) =>
                                    panel.id === row.id
                                      ? resizeCutlistPanel(panel, field, value)
                                      : panel,
                                  ),
                                )
                              }
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="interior-unit-panel-editor">
                  <h3>
                    {selectedDraft.code} · {selectedDraft.panel}
                  </h3>
                  <section className="interior-panel-production-settings">
                    <div>
                      <h4>Panel deductions &amp; clearance</h4>
                      <p>
                        These values apply to this panel code and update its cut
                        size immediately.
                      </p>
                    </div>
                    {selectedPanelClearanceRules.map((rule, index) => (
                      <div
                        className="interior-panel-clearance-item"
                        key={index}
                      >
                        <label className="boq-stage-field">
                          <span>Deduction name</span>
                          <input
                            value={rule.name}
                            disabled={!canCreate}
                            onChange={(event) =>
                              updatePanelClearanceRules(
                                selectedPanelClearanceRules.map(
                                  (entry, current) =>
                                    current === index
                                      ? {
                                          ...entry,
                                          name: event.currentTarget.value,
                                        }
                                      : entry,
                                ),
                              )
                            }
                          />
                        </label>
                        <div className="interior-cutlist-settings-grid">
                          {PANEL_CLEARANCE_FIELDS.map(([field, label]) => (
                            <label className="boq-stage-field" key={field}>
                              <span>{label}</span>
                              <input
                                type="number"
                                min="0"
                                step="0.1"
                                value={rule[field]}
                                disabled={!canCreate}
                                onChange={(event) =>
                                  updatePanelClearanceRules(
                                    selectedPanelClearanceRules.map(
                                      (entry, current) =>
                                        current === index
                                          ? {
                                              ...entry,
                                              [field]: Math.max(
                                                0,
                                                Number(
                                                  event.currentTarget.value,
                                                ),
                                              ),
                                            }
                                          : entry,
                                    ),
                                  )
                                }
                              />
                            </label>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="boq-stage-outline"
                          disabled={!canCreate}
                          onClick={() =>
                            updatePanelClearanceRules(
                              selectedPanelClearanceRules.filter(
                                (_, current) => current !== index,
                              ),
                            )
                          }
                        >
                          Remove deduction
                        </button>
                      </div>
                    ))}
                    <div className="interior-panel-settings-actions">
                      <button
                        type="button"
                        className="boq-stage-outline"
                        disabled={!canCreate}
                        onClick={() =>
                          updatePanelClearanceRules([
                            ...selectedPanelClearanceRules,
                            {
                              name: 'Panel clearance',
                              L: 0,
                              W: 0,
                              Lply: 0,
                              Wply: 0,
                            },
                          ])
                        }
                      >
                        ＋ Add deduction / clearance
                      </button>
                      <small>
                        Current cut size: {selectedDraft.length} ×{' '}
                        {selectedDraft.width} mm
                      </small>
                    </div>
                  </section>

                  <section className="interior-panel-production-settings">
                    <label className="boq-stage-field">
                      <span>Grain direction for {selectedDraft.code}</span>
                      <select
                        value={selectedPanelGrainRule}
                        disabled={!canCreate}
                        onChange={(event) =>
                          updatePanelGrainRule(
                            event.currentTarget.value as
                              'any' | 'length' | 'width' | 'free',
                          )
                        }
                      >
                        <option value="any">Use unit default</option>
                        <option value="length">Along panel length</option>
                        <option value="width">Across panel width</option>
                        <option value="free">Free rotation</option>
                      </select>
                    </label>
                  </section>

                  <section className="interior-panel-production-settings">
                    <div>
                      <h4>Groove location</h4>
                      <p>
                        Set the groove on this panel. Coordinates are in
                        millimetres from the marked 0 corner.
                      </p>
                    </div>
                    <label className="boq-stage-field">
                      <span>Groove rule</span>
                      <select
                        value={
                          selectedPanelGrooveRule
                            ? selectedPanelGrooveRule.enabled
                              ? 'custom'
                              : 'none'
                            : 'default'
                        }
                        disabled={!canCreate}
                        onChange={(event) => {
                          const mode = event.currentTarget.value;
                          if (mode === 'default') updatePanelGrooveRule();
                          else if (mode === 'none')
                            updatePanelGrooveRule({
                              ...(selectedPanelGrooveRule ??
                                DEFAULT_PANEL_GROOVE_RULE),
                              enabled: false,
                            });
                          else
                            updatePanelGrooveRule({
                              ...(selectedPanelGrooveRule ??
                                DEFAULT_PANEL_GROOVE_RULE),
                              enabled: true,
                            });
                        }}
                      >
                        <option value="default">Use unit default</option>
                        <option value="none">No groove on this panel</option>
                        <option value="custom">
                          Set groove for this panel
                        </option>
                      </select>
                    </label>
                    {selectedPanelGrooveRule?.enabled && (
                      <div className="interior-cutlist-settings-grid">
                        <label className="boq-stage-field">
                          <span>Face</span>
                          <select
                            value={selectedPanelGrooveRule.surface}
                            disabled={!canCreate}
                            onChange={(event) =>
                              updatePanelGrooveRule({
                                ...selectedPanelGrooveRule,
                                surface: event.currentTarget.value as 'A' | 'B',
                              })
                            }
                          >
                            <option value="A">Face A · inside</option>
                            <option value="B">Face B · outside</option>
                          </select>
                        </label>
                        <label className="boq-stage-field">
                          <span>Groove direction</span>
                          <select
                            value={selectedPanelGrooveRule.direction}
                            disabled={!canCreate}
                            onChange={(event) =>
                              updatePanelGrooveRule({
                                ...selectedPanelGrooveRule,
                                direction: event.currentTarget.value as
                                  'X' | 'Y',
                              })
                            }
                          >
                            <option value="X">Along panel length</option>
                            <option value="Y">Along panel width</option>
                          </select>
                        </label>
                        {(
                          [
                            [
                              'position',
                              selectedPanelGrooveRule.direction === 'X'
                                ? 'Position across panel width (mm)'
                                : 'Position along panel length (mm)',
                            ],
                            ['startOffset', 'Start offset from 0 corner (mm)'],
                            ['endOffset', 'End offset from far edge (mm)'],
                            ['grooveWidth', 'Groove width (mm)'],
                            ['depth', 'Groove depth (mm)'],
                          ] as const
                        ).map(([field, label]) => (
                          <label className="boq-stage-field" key={field}>
                            <span>{label}</span>
                            <input
                              type="number"
                              min="0"
                              step="0.1"
                              value={selectedPanelGrooveRule[field]}
                              disabled={!canCreate}
                              onChange={(event) =>
                                updatePanelGrooveRule({
                                  ...selectedPanelGrooveRule,
                                  [field]: Math.max(
                                    0,
                                    Number(event.currentTarget.value),
                                  ),
                                })
                              }
                            />
                          </label>
                        ))}
                      </div>
                    )}
                  </section>

                  {!selectedDraft.machining.some(
                    (operation) => operation.type === 'drill',
                  ) && (
                    <button
                      type="button"
                      className="boq-stage-outline"
                      disabled={!canCreate}
                      onClick={generateStandardPanelMachining}
                    >
                      Generate suggested Minifix, screw and dowel holes
                    </button>
                  )}
                  <PanelMachiningReview
                    key={selectedDraft.id}
                    panel={selectedDraft}
                    onChange={canCreate ? handleSelectedPanelChange : undefined}
                  />
                  <details className="interior-cutlist-label">
                    <summary>Factory label preview</summary>
                    <strong>
                      {selectedDraft.code} · {selectedDraft.length} ×{' '}
                      {selectedDraft.width} × {selectedDraft.thickness} mm
                    </strong>
                    <div>
                      Inside: {selectedDraft.innerLaminate} · Outside:{' '}
                      {selectedDraft.outerLaminate}
                    </div>
                    <div>{selectedDraft.edge}</div>
                    <MachiningCallouts panel={selectedDraft} preview diagram />
                  </details>
                </div>
              </div>
              <div className="interior-cutlist-actions">
                {draftOutdated && (
                  <small role="status">
                    Unit settings changed. Regenerate the draft to use them.
                  </small>
                )}
                {draftInvalid && (
                  <small role="status">
                    Enter a valid cutting size and quantity for every panel.
                  </small>
                )}
                <button
                  className="boq-guided-primary"
                  type="button"
                  onClick={addItem}
                  disabled={!canCreate || draftOutdated || draftInvalid}
                >
                  ＋ Add Unit
                </button>
              </div>
            </section>
          )}
          {showProduction && (
            <div className="interior-cutlist-inline-summary">
              <div>
                <span className="interior-cutlist-summary-kicker">
                  PANEL SUMMARY
                </span>
                <strong className="interior-cutlist-summary-number">
                  {totalPanels}
                </strong>
                <span className="interior-cutlist-inline-summary-label">
                  Total panels
                </span>
              </div>
              <div className="interior-cutlist-summary-metrics">
                <div>
                  <span>Panel entries</span>
                  <strong>{panels.length}</strong>
                </div>
                <div>
                  <span>Boards required</span>
                  <strong>{layout.length}</strong>
                </div>
                <div>
                  <span>Utilization</span>
                  <strong>
                    {layout.length
                      ? Math.round(
                          (layout.reduce(
                            (sum, entry) => sum + entry.usedArea,
                            0,
                          ) /
                            (layout.length * board.length * board.width)) *
                            100,
                        )
                      : 0}
                    %
                  </strong>
                </div>
                <div>
                  <span>Rotation</span>
                  <strong>{allowRotation ? 'Allowed' : 'Fixed grain'}</strong>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
      {showProduction && (
        <section
          className="interior-cutlist-card interior-cutlist-table-card"
          id="interior-step-cutlist"
        >
          <div className="interior-cutlist-card-heading">
            <span>02</span>
            <div>
              <h2>Factory cutlist / Panel schedule</h2>
              <p>
                Review the generated cutting list before sending it to
                production.
              </p>
            </div>
          </div>
          {linkedCutlist && panels.length > 0 && (
            <div className="interior-cutlist-actions">
              {onSave && (
                <button
                  className="erp-button"
                  type="button"
                  disabled={!canCreate || saving || !draftLoaded}
                  onClick={() => void saveProject()}
                >
                  Save cutlist
                </button>
              )}
              <button
                className="erp-button"
                type="button"
                aria-expanded={showBoardLayouts}
                onClick={() => setShowBoardLayouts(!showBoardLayouts)}
              >
                {showBoardLayouts
                  ? 'Hide board layouts'
                  : 'Generate board layouts'}
              </button>
              <button
                className="erp-button"
                type="button"
                aria-expanded={showFactoryLabels}
                disabled={!factoryLabels.length}
                onClick={() => setShowFactoryLabels(!showFactoryLabels)}
              >
                {showFactoryLabels ? 'Hide labels' : 'Generate labels'}
              </button>
              <button
                className="erp-button"
                type="button"
                onClick={printCutlist}
              >
                Print factory cutlist
              </button>
              <button
                className="erp-button"
                type="button"
                disabled={!factoryLabels.length}
                onClick={printLabels}
              >
                Print labels
              </button>
            </div>
          )}
          {panels.length ? (
            <div className="boq-volume-scroll">
              <table className="boq-volume-table">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Item / panel</th>
                    <th>Length (mm)</th>
                    <th>Width (mm)</th>
                    <th>Qty</th>
                    <th>Material</th>
                    <th>Thickness (mm)</th>
                    <th>Grain</th>
                    <th>Edge banding</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {panels.map((row) => (
                    <tr key={row.id}>
                      <td data-label="Code">
                        <strong>{row.code}</strong>
                      </td>
                      <td data-label="Item / panel">
                        {row.item}
                        <small>{row.panel}</small>
                      </td>
                      {PANEL_SIZE_FIELDS.map(([field, title]) => (
                        <td key={field} data-label={title}>
                          <PanelSizeInput
                            label={`${row.code} ${title}`}
                            value={row[field]}
                            quantity={field === 'quantity'}
                            disabled={!canCreate}
                            onChange={(value) =>
                              updatePanel(row.id, field, value)
                            }
                          />
                        </td>
                      ))}
                      <td data-label="Material">
                        {row.material}
                        <small>
                          {row.construction} work · {row.finish}
                        </small>
                      </td>
                      <td data-label="Thickness (mm)">
                        {row.thickness}
                        <small>Backing {row.backingThickness}</small>
                      </td>
                      <td data-label="Grain">
                        {row.grain}
                        <small>{row.doorCount} doors</small>
                      </td>
                      <td data-label="Edge banding">
                        <strong>{row.edge}</strong>
                        {row.edgeBanding && (
                          <small className="interior-cutlist-edge-detail">
                            {(['L1', 'L2', 'W1', 'W2'] as const).map((side) => {
                              const detail = row.edgeBanding?.[side];
                              return (
                                <span key={side}>
                                  <b>{side}</b> · {detail?.dimension ?? 0} mm ·{' '}
                                  {detail?.material ?? '—'} ·{' '}
                                  {detail?.code ?? '—'}
                                </span>
                              );
                            })}
                          </small>
                        )}
                        <small>
                          In: {row.innerLaminate} ({row.innerLaminateThickness}{' '}
                          mm)
                          {' · '}
                          Out: {row.outerLaminate} ({row.outerLaminateThickness}{' '}
                          mm)
                        </small>
                        {(row.innerLaminate || row.outerLaminate) && (
                          <small>
                            {row.laminateApplication === 'pre-cut'
                              ? 'Pre-laminate before cutting'
                              : 'Laminate after panel cutting'}
                            {row.matchLaminateSides
                              ? ' · Both-side colour matched'
                              : ''}
                          </small>
                        )}
                        <MachiningCallouts panel={row} />
                      </td>
                      <td
                        className="interior-cutlist-table-action"
                        data-label="Action"
                      >
                        <button
                          className="boq-stage-outline"
                          type="button"
                          onClick={() =>
                            setPanels((current) =>
                              current.filter((entry) => entry.id !== row.id),
                            )
                          }
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="boq-volume-empty">
              No panels added yet. Start with a wardrobe, kitchen base or TV
              unit.
            </div>
          )}
          {panels.length > 0 && (
            <button
              className="boq-stage-outline"
              type="button"
              onClick={() => setPanels([])}
            >
              Clear cutlist
            </button>
          )}
        </section>
      )}
      {showProduction && panels.length > 0 && (
        <section
          className="interior-cutlist-card interior-cutlist-panel-details"
          id="interior-step-panel-details"
        >
          <div className="interior-cutlist-card-heading">
            <span>03</span>
            <div>
              <h2>Panel manufacturing details</h2>
              <p>
                Every generated panel with its fit, four edge bands, groove/CNC
                operations, minifix drilling and hardware.
              </p>
            </div>
          </div>
          <div className="interior-cutlist-panel-detail-list">
            {panels.map((row) => (
              <details className="interior-cutlist-panel-detail" key={row.id}>
                <summary>
                  <strong>{row.code}</strong>
                  <span>{row.panel}</span>
                  <span>
                    {row.length} × {row.width} mm · Qty {row.quantity}
                  </span>
                </summary>
                <div className="interior-cutlist-panel-detail-grid">
                  <div>
                    <h3>Edge bands</h3>
                    <div className="interior-cutlist-panel-edge-list">
                      {(['L1', 'L2', 'W1', 'W2'] as const).map((side) => {
                        const edge = row.edgeBanding?.[side];
                        return (
                          <div key={side}>
                            <b>{side}</b>
                            <span>{edge?.dimension ?? 0} mm</span>
                            <span>{edge?.material ?? 'No edge band'}</span>
                            <small>
                              {edge?.thickness ?? 0} mm · {edge?.code ?? '—'}
                            </small>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <h3>Hardware / box</h3>
                    <p>
                      <strong>
                        {row.construction === 'frame'
                          ? 'Frame work'
                          : 'Box work'}
                      </strong>{' '}
                      · {row.hardware || 'Standard hardware'}
                    </p>
                    {(row.hardwareItems ?? []).map((item, index) => (
                      <p key={index}>
                        {item.name} × {item.quantity}
                        <small>{item.notes}</small>
                      </p>
                    ))}
                  </div>
                </div>
                {panelOperations(row).length > 0 && (
                  <PanelMachiningReview
                    panel={row}
                    onChange={
                      canCreate
                        ? (edited) =>
                            setPanels((current) =>
                              current.map((panel) =>
                                panel.id === edited.id ? edited : panel,
                              ),
                            )
                        : undefined
                    }
                  />
                )}
              </details>
            ))}
          </div>
        </section>
      )}
      {showProduction && (
        <section
          className="interior-cutlist-card interior-cutlist-table-card"
          id="interior-step-machining"
        >
          <div className="interior-cutlist-card-heading">
            <span>04</span>
            <div>
              <h2>Hardware &amp; machining schedule</h2>
              <p>
                Minifix, connector, shelf-pin/support, hinge, drawer and
                frame-work instructions for the workshop.
              </p>
            </div>
          </div>
          {panels.length ? (
            <div className="interior-cutlist-manufacturing-grid">
              <div>
                <h3>Hardware &amp; support BOQ</h3>
                <div className="boq-volume-scroll">
                  <table className="boq-volume-table">
                    <thead>
                      <tr>
                        <th>Type</th>
                        <th>Hardware</th>
                        <th>Qty</th>
                        <th>Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {manufacturingSummary.hardware.map((entry) => (
                        <tr key={`${entry.type}-${entry.name}`}>
                          <td data-label="Type">{entry.type}</td>
                          <td data-label="Hardware">{entry.name}</td>
                          <td data-label="Qty">{entry.quantity}</td>
                          <td data-label="Notes">{entry.notes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div>
                <h3>Drilling / CNC operations &amp; grooves</h3>
                <div className="boq-volume-scroll">
                  <table className="boq-volume-table">
                    <thead>
                      <tr>
                        <th>Panel</th>
                        <th>Operation</th>
                        <th>Face</th>
                        <th>Position</th>
                        <th>Size</th>
                        <th>Tool</th>
                        <th>Qty</th>
                        <th>Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {machiningDetails.map((entry) => (
                        <tr key={entry.key}>
                          <td data-label="Panel">
                            <strong>{entry.panelCode}</strong>
                            <small>{entry.panelName}</small>
                          </td>
                          <td data-label="Operation">
                            {entry.operationCode
                              ? `${entry.operationCode} · `
                              : ''}
                            {entry.operation}
                          </td>
                          <td data-label="Face">
                            {entry.pending ? '—' : entry.surfaceLabel}
                          </td>
                          <td data-label="Position">
                            {entry.pending ? 'Pending review' : entry.position}
                          </td>
                          <td data-label="Size">
                            {entry.pending
                              ? '—'
                              : [
                                  entry.diameter && `Ø ${entry.diameter}`,
                                  entry.grooveWidth && `W ${entry.grooveWidth}`,
                                  entry.length && `L ${entry.length}`,
                                  entry.depth && `D ${entry.depth}`,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                          </td>
                          <td data-label="Tool">
                            {entry.pending ? '—' : (entry.tool ?? '—')}
                          </td>
                          <td data-label="Qty">{entry.quantity}</td>
                          <td data-label="Notes">{entry.notes ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}
        </section>
      )}
      {showProduction && (!linkedCutlist || showBoardLayouts) && (
        <section
          className="interior-cutlist-card interior-cutlist-table-card"
          id="interior-step-layout"
        >
          <div className="interior-cutlist-card-heading">
            <span>05</span>
            <div>
              <h2>Board layout optimization</h2>
              <p>
                Rotation-aware nesting using a largest-first cutting heuristic.
              </p>
            </div>
          </div>
          <div className="interior-cutlist-optimizer-toolbar">
            <label className="boq-stage-field">
              <span>Board size</span>
              <select
                value={boardKey}
                onChange={(event) => setBoardKey(event.target.value)}
              >
                {BOARD_SIZES.map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {entry.label} · {entry.length} × {entry.width} mm
                  </option>
                ))}
              </select>
            </label>
            <label className="interior-cutlist-rotation-toggle">
              <input
                type="checkbox"
                checked={allowRotation}
                onChange={(event) => setAllowRotation(event.target.checked)}
              />
              <span>
                <strong>Allow rotation</strong>
                <small>Turn off for fixed wood grain direction.</small>
              </span>
            </label>
            <div className="interior-cutlist-optimizer-stat">
              <strong>{layout.length}</strong>
              <span>Boards required</span>
            </div>
            <div className="interior-cutlist-optimizer-stat">
              <strong>
                {layout.length
                  ? Math.round(
                      (layout.reduce((sum, entry) => sum + entry.usedArea, 0) /
                        (layout.length * board.length * board.width)) *
                        100,
                    )
                  : 0}
                %
              </strong>
              <span>Average utilization</span>
            </div>
            <div className="interior-cutlist-optimizer-stat">
              <strong>
                {layout.reduce(
                  (sum, entry) =>
                    sum +
                    entry.placements.filter((placement) => placement.rotated)
                      .length,
                  0,
                )}
              </strong>
              <span>Rotated panels</span>
            </div>
          </div>
          {layout.length ? (
            <div className="interior-cutlist-board-grid">
              {layout.map((entry) => (
                <div className="interior-cutlist-board-card" key={entry.board}>
                  <div className="interior-cutlist-board-head">
                    <strong>Board {entry.board}</strong>
                    <span>{entry.wastePercent.toFixed(1)}% waste</span>
                  </div>
                  <div className="interior-cutlist-board-meta">
                    <strong>
                      {entry.material} · {entry.thickness} mm
                    </strong>
                    <span>
                      Inner: {entry.innerLaminate} (
                      {entry.innerLaminateThickness} mm)
                    </span>
                    <span>
                      Outer: {entry.outerLaminate} (
                      {entry.outerLaminateThickness} mm)
                    </span>
                    <span>
                      {entry.laminateApplication === 'pre-cut'
                        ? 'Paste board first, then cut'
                        : 'Cut first, then paste'}
                      {entry.matchLaminateSides
                        ? ' · Both-side colour matched'
                        : ''}
                    </span>
                    <span>Finish: {entry.finish}</span>
                  </div>
                  <div
                    className="interior-cutlist-board"
                    style={{ aspectRatio: `${board.length} / ${board.width}` }}
                    aria-label={`Board ${entry.board} layout`}
                  >
                    {entry.placements.map((placement) => (
                      <BoardPlacementBox
                        key={placement.id}
                        placement={placement}
                        board={board}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="boq-volume-empty">
              Add panels above to calculate the board layout.
            </div>
          )}
          <small className="interior-cutlist-optimizer-note">
            Layout includes a 10 mm trim allowance and 3 mm saw kerf. Confirm
            the final nesting with the workshop saw/CNC operator before cutting.
          </small>
        </section>
      )}
      {showProduction &&
        (!linkedCutlist || showFactoryLabels || labelPrintMode) && (
          <section
            className="interior-cutlist-label-sheet"
            id="interior-step-labels"
            aria-label="Factory labels"
            style={
              {
                '--label-width': `${buildOptions.labelWidthMm}mm`,
                '--label-height': `${buildOptions.labelHeightMm}mm`,
              } as CSSProperties
            }
          >
            {tool === 'labels' && !factoryLabels.length && (
              <p>Add panels on the Cabinets page to generate factory labels.</p>
            )}
            {factoryLabels.map((label) => (
              <article className="interior-cutlist-label" key={label.id}>
                <div className="interior-cutlist-label-heading">
                  <strong>{label.code}</strong>
                  <span>B{label.board}</span>
                </div>
                <b>{label.panel}</b>
                <strong>{label.dimensions}</strong>
                <small>
                  {label.material} · {label.thickness} mm
                </small>
                <small>
                  {label.construction ?? 'box'} work · Finish: {label.finish}
                </small>
                <small className="interior-cutlist-label-edge-list">
                  Edge bands:{' '}
                  {label.edgeBanding
                    ? (['L1', 'L2', 'W1', 'W2'] as const)
                        .map((side) => {
                          const detail = label.edgeBanding?.[side];
                          return (
                            side +
                            ' ' +
                            (detail?.dimension ?? 0) +
                            'mm ' +
                            (detail?.material ?? '—') +
                            ' [' +
                            (detail?.code ?? '—') +
                            ']'
                          );
                        })
                        .join(' · ')
                    : label.edge}
                </small>
                <small>Grain: {label.grain}</small>
                <small>
                  In: {label.innerLaminate || 'None'}{' '}
                  {label.innerLaminate
                    ? `${label.innerLaminateThickness} mm`
                    : ''}{' '}
                  · Out: {label.outerLaminate || 'None'}{' '}
                  {label.outerLaminate
                    ? `${label.outerLaminateThickness} mm`
                    : ''}
                </small>
                <small>
                  Minifix / hardware:{' '}
                  {label.hardwareItems
                    ?.map((item) => item.name + ' × ' + item.quantity)
                    .join(' · ') || 'None'}
                </small>
                <MachiningCallouts panel={label} diagram />
                {(label.innerLaminate || label.outerLaminate) && (
                  <em>
                    {label.laminateApplication === 'post-cut'
                      ? 'PASTE AFTER CUTTING'
                      : 'PRE-LAMINATE BEFORE CUTTING'}
                    {label.matchLaminateSides ? ' · MATCH BOTH SIDES' : ''}
                  </em>
                )}
              </article>
            ))}
          </section>
        )}
      <section
        className="interior-cutlist-print-table"
        aria-label="Compact factory cutlist print"
      >
        <h1>{projectName.trim() || 'Interior factory cutlist'}</h1>
        <p>
          Compact production schedule · dimensions in mm · {panels.length} panel
          lines
        </p>
        <div className="interior-cutlist-print-meta">
          <b>Project:</b> {projectName || '—'} · <b>Code:</b>{' '}
          {projectCode || '—'} · <b>Customer:</b> {customerName || '—'} ·{' '}
          <b>Lead:</b> {leadName || '—'} · <b>Phone:</b> {contactPhone || '—'} ·{' '}
          <b>Site:</b> {siteAddress || '—'}
        </div>
        <table>
          <thead>
            <tr>
              <th>Panel / code</th>
              <th>Length</th>
              <th>Width</th>
              <th>Qty</th>
              <th>Material / thickness</th>
              <th>Edge / operation</th>
            </tr>
          </thead>
          <tbody>
            {panels.map((row) => (
              <tr key={`print-${row.id}`}>
                <td>
                  <strong>{row.code}</strong>
                  <small>{row.panel}</small>
                </td>
                <td>{row.length}</td>
                <td>{row.width}</td>
                <td>{row.quantity}</td>
                <td>
                  {row.material}
                  <small>
                    {row.thickness} mm · {row.construction} work · backing{' '}
                    {row.backingThickness} mm
                  </small>
                  <small>
                    In: {row.innerLaminate || 'None'} (
                    {row.innerLaminate
                      ? `${row.innerLaminateThickness} mm`
                      : '—'}
                    ) · Out: {row.outerLaminate || 'None'} (
                    {row.outerLaminate
                      ? `${row.outerLaminateThickness} mm`
                      : '—'}
                    )
                  </small>
                </td>
                <td>
                  {row.edge}
                  <small>
                    {row.grain} grain ·{' '}
                    {row.laminateApplication === 'post-cut'
                      ? 'paste after cut'
                      : 'pre-laminate'}
                    {row.matchLaminateSides ? ' · both-side match' : ''}
                  </small>
                  <MachiningCallouts panel={row} />
                  {row.machining
                    .filter(
                      (operation) =>
                        operation.type !== 'groove' &&
                        !/minifix/i.test(operation.operation),
                    )
                    .map((operation, index) => (
                      <small key={index}>
                        {operation.operation} · {operation.face} · X{' '}
                        {operation.x} Y {operation.y}
                      </small>
                    ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  );
}

function BoardPlacementBox({
  placement,
  board,
}: {
  placement: BoardPlacement;
  board: { length: number; width: number };
}) {
  return (
    <span
      className="interior-cutlist-board-piece"
      style={{
        left: `${(placement.x / board.length) * 100}%`,
        top: `${(placement.y / board.width) * 100}%`,
        width: `${(placement.length / board.length) * 100}%`,
        height: `${(placement.width / board.width) * 100}%`,
      }}
      title={`${placement.code}: ${placement.length} × ${placement.width} mm`}
    >
      <b>{placement.code}</b>
      <small>
        {placement.length}×{placement.width}
      </small>
    </span>
  );
}
