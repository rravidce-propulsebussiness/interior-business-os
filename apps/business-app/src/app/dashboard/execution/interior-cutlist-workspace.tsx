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
  type CutlistItemKey,
  type CutlistPanel,
  type CutlistBuildOptions,
  type PanelClearanceRule,
} from './interior-cutlist';
import {
  BOARD_SIZES,
  optimizeBoardLayout,
  type BoardPlacement,
} from './board-optimizer';
import type {
  HardwareInstruction,
  MachiningOperation,
} from './manufacturing-rules';
import { buildFactoryLabels } from './factory-labels';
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
const DEFAULT_PANEL_CODES: Record<CutlistItemKey, string[]> = {
  wardrobe: [
    'WR-LV',
    'WR-RV',
    'WR-TOP',
    'WR-BOT',
    'WR-BP',
    'WR-SH-1',
    'WR-SH-2',
    'WR-SH-3',
  ],
  kitchen_base: ['KB-LV', 'KB-RV', 'KB-TOP', 'KB-BOT', 'KB-BP', 'KB-SH-1'],
  kitchen_platform: [
    'KP-LV',
    'KP-RV',
    'KP-BOT',
    'KP-BP',
    'KP-DIV-1',
    'KP-SH-1',
  ],
  kitchen_overhead: ['KO-LV', 'KO-RV', 'KO-TOP', 'KO-BOT', 'KO-BP', 'KO-SH-1'],
  kitchen_loft: ['KL-LV', 'KL-RV', 'KL-TOP', 'KL-BOT', 'KL-BP'],
  loft: ['LF-LV', 'LF-RV', 'LF-TOP', 'LF-BOT', 'LF-BP'],
  individual: ['IND-LV', 'IND-RV', 'IND-TOP', 'IND-BOT', 'IND-BP', 'IND-SH-1'],
  crockery: [
    'CR-LV',
    'CR-RV',
    'CR-TOP',
    'CR-BOT',
    'CR-BP',
    'CR-SH-1',
    'CR-GLASS-1',
  ],
  overhead: ['OH-LV', 'OH-RV', 'OH-TOP', 'OH-BOT', 'OH-BP', 'OH-SH-1'],
  tall_unit: ['TU-LV', 'TU-RV', 'TU-TOP', 'TU-BOT', 'TU-BP', 'TU-SH-1'],
  shoe_unit: ['SU-LV', 'SU-RV', 'SU-TOP', 'SU-BOT', 'SU-BP', 'SU-SH-1'],
  tv_unit: ['TV-LV', 'TV-RV', 'TV-TOP', 'TV-BOT', 'TV-BP', 'TV-SH-1'],
  pooja_unit: ['PJ-LV', 'PJ-RV', 'PJ-TOP', 'PJ-BOT', 'PJ-BP', 'PJ-SH-1'],
  study_unit: ['ST-LV', 'ST-RV', 'ST-TOP', 'ST-BOT', 'ST-BP', 'ST-SH-1'],
};

export function InteriorCutlistWorkspace({
  canCreate,
  projectChoices = [],
  initialDraft,
  storageScope,
  projectId,
  tool = 'cabinets',
  onSave,
}: {
  canCreate: boolean;
  projectChoices?: readonly InteriorProjectChoice[];
  initialDraft?: InteriorDraft;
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
  const [itemKey, setItemKey] = useState<CutlistItemKey>('wardrobe');
  const [width, setWidth] = useState(1200);
  const [height, setHeight] = useState(2100);
  const [depth, setDepth] = useState(600);
  const [cabinetCount, setCabinetCount] = useState(1);
  const [singlePanelName, setSinglePanelName] = useState('Custom panel');
  const [singlePanelCode, setSinglePanelCode] = useState('CUSTOM-PANEL');
  const [singlePanelLength, setSinglePanelLength] = useState(600);
  const [singlePanelWidth, setSinglePanelWidth] = useState(300);
  const [singlePanelQuantity, setSinglePanelQuantity] = useState(1);
  const [newLaminate, setNewLaminate] = useState('');
  const [settingsPanelCode, setSettingsPanelCode] = useState('');
  const [clearanceDraft, setClearanceDraft] = useState<PanelClearanceRule>({
    name: 'Custom clearance',
    L: 0,
    W: 0,
    Lply: 0,
    Wply: 0,
  });
  const [buildOptions, setBuildOptions] = useState<CutlistBuildOptions>(
    DEFAULT_CUTLIST_OPTIONS,
  );
  const [panels, setPanels] = useState<CutlistPanel[]>([]);
  const [unitDraft, setUnitDraft] = useState<CutlistPanel[]>([]);
  const [selectedDraftId, setSelectedDraftId] = useState('');
  const [draftSource, setDraftSource] = useState('');
  const unitSource = JSON.stringify([
    itemKey,
    width,
    height,
    depth,
    cabinetCount,
    buildOptions,
  ]);
  const draftOutdated = unitDraft.length > 0 && draftSource !== unitSource;
  const selectedDraft = unitDraft.find((panel) => panel.id === selectedDraftId);
  const pendingReview = unitDraft.some(machiningNeedsReview);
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
        });
      }
    } catch {
      // A corrupt browser draft should not block the cutlist.
    } finally {
      setDraftLoaded(true);
    }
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
    const next = CUTLIST_ITEMS.find((entry) => entry.key === key)!;
    setItemKey(key);
    setWidth(next.defaults.width);
    setHeight(next.defaults.height);
    setDepth(next.defaults.depth);
  };
  const generatePanels = () => {
    if (!canCreate || width <= 0 || height <= 0 || depth <= 0) return;
    const generated = [
      ...cutlistPanels(
        item,
        { width, height, depth },
        cabinetCount,
        buildOptions,
      ),
      ...cutlistShelfPanels(
        item,
        { width, height, depth },
        cabinetCount,
        buildOptions,
      ),
      ...cutlistDrawerPanels(
        item,
        { width, height, depth },
        cabinetCount,
        buildOptions,
      ),
      ...cutlistAccessoryPanels(
        item,
        { width, height, depth },
        cabinetCount,
        buildOptions,
      ),
    ].map(prepareMachiningDraft);
    setUnitDraft(generated);
    setDraftSource(unitSource);
    setSelectedDraftId(generated[0]?.id ?? '');
  };
  const addItem = () => {
    if (!canCreate || !unitDraft.length || pendingReview || draftOutdated)
      return;
    setPanels((current) => [...current, ...unitDraft]);
    setUnitDraft([]);
    setSelectedDraftId('');
  };
  const addSinglePanel = () => {
    if (!canCreate || singlePanelLength <= 0 || singlePanelWidth <= 0) return;
    setPanels((current) => [
      ...current,
      createCutlistPanel(
        item,
        singlePanelName.trim() || 'Custom panel',
        singlePanelCode.trim() || 'CUSTOM-PANEL',
        singlePanelLength,
        singlePanelWidth,
        Math.max(1, Math.round(singlePanelQuantity)),
        1,
        buildOptions,
      ),
    ]);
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
  const totalPanels = panels.reduce((sum, row) => sum + row.quantity, 0);
  const panelCodes = Array.from(
    new Set([
      ...(DEFAULT_PANEL_CODES[itemKey] ?? []),
      ...panels.filter((row) => row.item === item.label).map((row) => row.code),
    ]),
  );
  const activeSettingsPanelCode = settingsPanelCode || panelCodes[0]!;
  const activeClearanceKey = `${itemKey}:${activeSettingsPanelCode}`;
  const activeClearances =
    buildOptions.panelClearanceRules[activeClearanceKey] ?? [];
  const addLaminate = () => {
    const value = newLaminate.trim();
    if (!value) return;
    setBuildOptions((current) => ({
      ...current,
      laminateLibrary: Array.from(new Set([...current.laminateLibrary, value])),
    }));
    setNewLaminate('');
  };
  const addClearanceRule = () => {
    setBuildOptions((current) => ({
      ...current,
      panelClearanceRules: {
        ...current.panelClearanceRules,
        [activeClearanceKey]: [
          ...(current.panelClearanceRules[activeClearanceKey] ?? []),
          {
            ...clearanceDraft,
            name: clearanceDraft.name.trim() || 'Custom clearance',
            L: Math.max(0, clearanceDraft.L),
            W: Math.max(0, clearanceDraft.W),
            Lply: Math.max(0, clearanceDraft.Lply),
            Wply: Math.max(0, clearanceDraft.Wply),
          },
        ],
      },
    }));
  };
  const updateClearanceRule = (
    index: number,
    field: keyof PanelClearanceRule,
    value: string,
  ) => {
    setBuildOptions((current) => ({
      ...current,
      panelClearanceRules: {
        ...current.panelClearanceRules,
        [activeClearanceKey]: activeClearances.map((rule, rowIndex) =>
          rowIndex === index
            ? {
                ...rule,
                [field]: field === 'name' ? value : Math.max(0, Number(value)),
              }
            : rule,
        ),
      },
    }));
  };
  const removeClearanceRule = (index: number) => {
    setBuildOptions((current) => ({
      ...current,
      panelClearanceRules: {
        ...current.panelClearanceRules,
        [activeClearanceKey]: activeClearances.filter(
          (_, rowIndex) => rowIndex !== index,
        ),
      },
    }));
  };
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
          className="interior-cutlist-card interior-cutlist-config-card"
          id="interior-step-cabinet"
        >
          <div className="interior-cutlist-card-heading">
            <span>01</span>
            <div>
              <h2>{linkedCutlist ? 'Add units' : 'Cabinet details'}</h2>
              <p>
                {linkedCutlist
                  ? 'Choose a cabinet unit, enter finished dimensions, and add it to this cutlist.'
                  : 'Choose a unit and enter finished dimensions in millimetres.'}
              </p>
            </div>
          </div>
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
          <label className="boq-stage-field">
            <span>Interior unit</span>
            <select
              value={itemKey}
              onChange={(event) =>
                chooseItem(event.target.value as CutlistItemKey)
              }
            >
              {CUTLIST_ITEMS.map((entry) => (
                <option key={entry.key} value={entry.key}>
                  {entry.label}
                </option>
              ))}
            </select>
          </label>
          <div className="interior-cutlist-fields">
            <label className="boq-stage-field">
              <span>Width (mm)</span>
              <input
                type="number"
                min="1"
                value={width}
                onChange={(event) => setWidth(Number(event.target.value))}
              />
            </label>
            <label className="boq-stage-field">
              <span>Height (mm)</span>
              <input
                type="number"
                min="1"
                value={height}
                onChange={(event) => setHeight(Number(event.target.value))}
              />
            </label>
            <label className="boq-stage-field">
              <span>Depth (mm)</span>
              <input
                type="number"
                min="1"
                value={depth}
                onChange={(event) => setDepth(Number(event.target.value))}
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
                    construction: event.target.value as 'box' | 'frame',
                  }))
                }
              >
                <option value="box">Box work</option>
                <option value="frame">Frame work</option>
              </select>
            </label>
            <label className="boq-stage-field">
              <span>Panel assembly / fit</span>
              <select
                value={buildOptions.panelFitMode}
                onChange={(event) =>
                  setBuildOptions((current) => ({
                    ...current,
                    panelFitMode: event.target
                      .value as CutlistBuildOptions['panelFitMode'],
                  }))
                }
              >
                <option value="inner-to-inner">
                  Inner-to-inner · top panel thickness edge
                </option>
                <option value="outer-to-outer">
                  Outer-to-outer · top panel underside
                </option>
              </select>
              <small>
                Verify the entry surface and positions for each joint in the
                panel draft.
              </small>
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
                <option value="standard">Automatic shelf count</option>
                <option value="manual">Manual exact count</option>
              </select>
              <small>
                Automatic uses the standard shelf quantity for the selected
                unit; Manual lets you enter the exact shelf count.
              </small>
            </label>
            {buildOptions.unitVariant === 'corner' && (
              <>
                <p className="interior-cutlist-field-help">
                  Corner measurements apply only to an L-shaped corner unit. Use
                  the diagram for the left run, right run, return, post and
                  corner shutters.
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
                          cornerReturnDepth: 'Corner return depth (mm)',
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
                    doorCount: Math.max(1, Number(event.target.value)),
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
                        slidingDoorCount: Number(event.target.value) as 2 | 3,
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
                    drawerCount: Math.max(0, Number(event.target.value)),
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
                    grain: event.target.value as CutlistBuildOptions['grain'],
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
              <span>Backing / ply thickness</span>
              <select
                value={buildOptions.backingThickness}
                onChange={(event) =>
                  setBuildOptions((current) => ({
                    ...current,
                    backingThickness: Number(event.target.value),
                  }))
                }
              >
                {[3, 6, 9].map((value) => (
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
                    innerLaminateThickness: Number(event.target.value),
                    ...(current.matchLaminateSides
                      ? { outerLaminateThickness: Number(event.target.value) }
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
                    outerLaminateThickness: Number(event.target.value),
                    ...(current.matchLaminateSides
                      ? { innerLaminateThickness: Number(event.target.value) }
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
                <option value="pre-cut">Paste full board, then cut</option>
                <option value="post-cut">Cut panels, then laminate</option>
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
                  Keep laminate colour and thickness identical before cutting.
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
          <section
            className="interior-cutlist-finish-summary"
            aria-label="Finish and machining summary"
          >
            <div className="interior-cutlist-summary-header">
              <div>
                <span className="interior-cutlist-section-number">02</span>
                <strong>Finish, edge banding &amp; machining</strong>
              </div>
              <Link href="/dashboard/execution/cutlist/settings">
                Edit settings
              </Link>
            </div>
            <div className="interior-cutlist-detail-grid">
              <div className="interior-cutlist-detail-card">
                <strong>Edge banding</strong>
                <div className="interior-cutlist-edge-list">
                  {(['L1', 'L2', 'W1', 'W2'] as const).map((side) => (
                    <div className="interior-cutlist-edge-row" key={side}>
                      <b>{side}</b>
                      <span
                        className="interior-cutlist-colour-swatch"
                        aria-hidden="true"
                      />
                      <span>{buildOptions.edgeBandingSideMaterials[side]}</span>
                      <small>{buildOptions.edgeBandThickness} mm</small>
                    </div>
                  ))}
                </div>
              </div>
              <div className="interior-cutlist-detail-card">
                <strong>Groove / CNC</strong>
                <div className="interior-cutlist-detail-values">
                  <span>
                    <b>Preset</b>
                    {buildOptions.groovePreset === 'none'
                      ? 'None'
                      : buildOptions.groovePreset}
                  </span>
                  <span>
                    <b>Size</b>
                    {buildOptions.grooveWidth} W × {buildOptions.grooveDepth} D
                    mm
                  </span>
                  <span>
                    <b>Offset</b>
                    {buildOptions.grooveOffset} mm
                  </span>
                </div>
              </div>
              <div className="interior-cutlist-detail-card">
                <strong>Minifix</strong>
                <div className="interior-cutlist-detail-values">
                  <span>
                    <b>Cam</b>Ø{buildOptions.minifixCamDiameter} ×{' '}
                    {buildOptions.minifixCamDepth} mm
                  </span>
                  <span>
                    <b>Connector</b>Ø{buildOptions.minifixConnectorDiameter} ×{' '}
                    {buildOptions.minifixConnectorDepth} mm
                  </span>
                  <span>
                    <b>Edge offset</b>
                    {buildOptions.holeEdgeOffset} mm
                  </span>
                </div>
              </div>
            </div>
          </section>
          <details
            className="interior-cutlist-settings"
            id="cutlist-settings"
            hidden
          >
            <summary>
              Cutlist settings · deductions, clearances &amp; production rules
            </summary>
            <div className="interior-cutlist-deduction-settings">
              {(
                [
                  ['shutterClearance', 'Shutter clearance'],
                  ['shutterWidthDeduction', 'Hinged shutter width deduction'],
                  ['carcassWidthDeduction', 'Carcass width deduction'],
                  ['carcassDepthDeduction', 'Carcass depth deduction'],
                  ['drawerChannelDeduction', 'Drawer channel deduction'],
                  ['drawerDepthDeduction', 'Drawer depth deduction'],
                  ['drawerHeightDeduction', 'Drawer height deduction'],
                  ['drawerBottomDeduction', 'Drawer bottom deduction'],
                ] as const
              ).map(([key, label]) => (
                <label className="boq-stage-field" key={key}>
                  <span>{label} (mm)</span>
                  <input
                    type="number"
                    min="0"
                    value={buildOptions.deductions[key]}
                    onChange={(event) =>
                      setBuildOptions((current) => ({
                        ...current,
                        deductions: {
                          ...current.deductions,
                          [key]: Math.max(0, Number(event.target.value)),
                        },
                      }))
                    }
                  />
                </label>
              ))}
            </div>
            <div className="interior-cutlist-settings-group">
              <h3>Edge banding by edge</h3>
              <p className="interior-cutlist-settings-help">
                Set a different colour/material for each cut edge. The factory
                schedule and labels will show L1, L2, W1 and W2 separately.
              </p>
              <div className="interior-cutlist-settings-grid">
                {(['L1', 'L2', 'W1', 'W2'] as const).map((side) => (
                  <label className="boq-stage-field" key={side}>
                    <span>{side} edge colour/material</span>
                    <select
                      value={buildOptions.edgeBandingSideMaterials[side]}
                      onChange={(event) =>
                        setBuildOptions((current) => ({
                          ...current,
                          edgeBandingSideMaterials: {
                            ...current.edgeBandingSideMaterials,
                            [side]: event.target.value,
                          },
                        }))
                      }
                    >
                      <option value={buildOptions.edgeBandingMaterial}>
                        {buildOptions.edgeBandingMaterial}
                      </option>
                      {buildOptions.laminateLibrary
                        .filter(
                          (material) =>
                            material !== buildOptions.edgeBandingMaterial,
                        )
                        .map((material) => (
                          <option key={material} value={material}>
                            {material}
                          </option>
                        ))}
                    </select>
                  </label>
                ))}
              </div>
            </div>
            <div className="interior-cutlist-settings-group">
              <h3>Shelves, drawers &amp; accessories</h3>
              <div className="interior-cutlist-settings-grid">
                {(
                  [
                    ['fullFixedShelfCount', 'Full fixed shelves'],
                    ['fullLooseShelfCount', 'Full loose shelves'],
                    ['halfFixedShelfCount', 'Half fixed shelves'],
                    ['halfLooseShelfCount', 'Half loose shelves'],
                    ['fullDrawerCount', 'Full drawers'],
                    ['halfDrawerCount', 'Half drawers'],
                    ['platformDividerCount', 'Platform dividers'],
                    ['glassShelfCount', 'Glass shelves'],
                    ['drawerHeight', 'Drawer height (mm)'],
                    ['drawerRunnerClearance', 'Runner clearance (mm)'],
                    ['drawerWidthClearance', 'Drawer width clearance (mm)'],
                    ['backPanelThickness', 'Back panel thickness (mm)'],
                    ['skirtingHeight', 'Skirting height (mm)'],
                    ['fillerQuantity', 'Filler quantity'],
                  ] as const
                ).map(([key, label]) => (
                  <label className="boq-stage-field" key={key}>
                    <span>{label}</span>
                    <input
                      type="number"
                      min="0"
                      value={buildOptions[key]}
                      onChange={(event) =>
                        setBuildOptions((current) => ({
                          ...current,
                          [key]: Math.max(0, Number(event.target.value)),
                        }))
                      }
                    />
                  </label>
                ))}
                <label className="boq-stage-field">
                  <span>Skirting length (mm, 0 = unit width)</span>
                  <input
                    type="number"
                    min="0"
                    value={buildOptions.skirtingLength}
                    onChange={(event) =>
                      setBuildOptions((current) => ({
                        ...current,
                        skirtingLength: Math.max(0, Number(event.target.value)),
                      }))
                    }
                  />
                </label>
                <label className="boq-stage-field">
                  <span>Skirting type</span>
                  <select
                    value={buildOptions.skirtingType}
                    onChange={(event) =>
                      setBuildOptions((current) => ({
                        ...current,
                        skirtingType: event.target
                          .value as CutlistBuildOptions['skirtingType'],
                      }))
                    }
                  >
                    <option value="none">None</option>
                    <option value="front">Front</option>
                    <option value="front_side">Front + side</option>
                    <option value="front_both">Front + both sides</option>
                  </select>
                </label>
                <label className="boq-stage-field">
                  <span>Filler type</span>
                  <select
                    value={buildOptions.fillerType}
                    onChange={(event) =>
                      setBuildOptions((current) => ({
                        ...current,
                        fillerType: event.target
                          .value as CutlistBuildOptions['fillerType'],
                      }))
                    }
                  >
                    <option value="left">Left</option>
                    <option value="right">Right</option>
                    <option value="top">Top</option>
                    <option value="center">Center</option>
                  </select>
                </label>
                <label className="boq-stage-field">
                  <span>Shelf vertical heights (mm)</span>
                  <input
                    value={buildOptions.shelfVerticalHeights.join(', ')}
                    placeholder="Example: 900, 1200"
                    onChange={(event) =>
                      setBuildOptions((current) => ({
                        ...current,
                        shelfVerticalHeights: event.target.value
                          .split(',')
                          .map((value) => Number(value.trim()))
                          .filter((value) => value > 0),
                      }))
                    }
                  />
                </label>
                <label className="boq-stage-field">
                  <span>Filler height (mm)</span>
                  <input
                    type="number"
                    min="0"
                    value={buildOptions.fillerHeight}
                    onChange={(event) =>
                      setBuildOptions((current) => ({
                        ...current,
                        fillerHeight: Math.max(0, Number(event.target.value)),
                      }))
                    }
                  />
                </label>
                <label className="boq-stage-field">
                  <span>Filler width (mm)</span>
                  <input
                    type="number"
                    min="0"
                    value={buildOptions.fillerWidth}
                    onChange={(event) =>
                      setBuildOptions((current) => ({
                        ...current,
                        fillerWidth: Math.max(0, Number(event.target.value)),
                      }))
                    }
                  />
                </label>
              </div>
            </div>
            <div className="interior-cutlist-settings-group">
              <h3>Project cut settings</h3>
              <div className="interior-cutlist-settings-grid">
                <label className="boq-stage-field">
                  <span>Global grain rules</span>
                  <select
                    value={buildOptions.globalGrain ? 'ON' : 'OFF'}
                    onChange={(event) =>
                      setBuildOptions((current) => ({
                        ...current,
                        globalGrain: event.target.value === 'ON',
                      }))
                    }
                  >
                    <option value="ON">ON</option>
                    <option value="OFF">OFF</option>
                  </select>
                </label>
                <label className="boq-stage-field">
                  <span>Trim allowance (mm)</span>
                  <input
                    type="number"
                    min="0"
                    value={buildOptions.trimAllowance}
                    onChange={(event) =>
                      setBuildOptions((current) => ({
                        ...current,
                        trimAllowance: Math.max(0, Number(event.target.value)),
                      }))
                    }
                  />
                </label>
                <label className="boq-stage-field">
                  <span>Saw kerf (mm)</span>
                  <input
                    type="number"
                    min="0"
                    value={buildOptions.sawKerf}
                    onChange={(event) =>
                      setBuildOptions((current) => ({
                        ...current,
                        sawKerf: Math.max(0, Number(event.target.value)),
                      }))
                    }
                  />
                </label>
                <label className="boq-stage-field">
                  <span>Label width (mm)</span>
                  <input
                    type="number"
                    min="30"
                    value={buildOptions.labelWidthMm}
                    onChange={(event) =>
                      setBuildOptions((current) => ({
                        ...current,
                        labelWidthMm: Math.max(30, Number(event.target.value)),
                      }))
                    }
                  />
                </label>
                <label className="boq-stage-field">
                  <span>Label height (mm)</span>
                  <input
                    type="number"
                    min="15"
                    value={buildOptions.labelHeightMm}
                    onChange={(event) =>
                      setBuildOptions((current) => ({
                        ...current,
                        labelHeightMm: Math.max(15, Number(event.target.value)),
                      }))
                    }
                  />
                </label>
              </div>
            </div>
            <div className="interior-cutlist-settings-group">
              <h3>Laminate library</h3>
              <div className="interior-cutlist-settings-inline">
                <input
                  value={newLaminate}
                  placeholder="Add laminate / colour name"
                  onChange={(event) => setNewLaminate(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') addLaminate();
                  }}
                />
                <button
                  className="boq-stage-outline"
                  type="button"
                  onClick={addLaminate}
                >
                  + Add laminate
                </button>
              </div>
              <div className="interior-cutlist-chip-list">
                {buildOptions.laminateLibrary.map((laminate) => (
                  <span key={laminate}>{laminate}</span>
                ))}
              </div>
            </div>
            <div className="interior-cutlist-settings-group">
              <h3>Panel grain direction</h3>
              <div className="interior-cutlist-settings-grid">
                <label className="boq-stage-field">
                  <span>Panel</span>
                  <select
                    value={activeSettingsPanelCode}
                    onChange={(event) =>
                      setSettingsPanelCode(event.target.value)
                    }
                  >
                    {panelCodes.map((code) => (
                      <option key={code}>{code}</option>
                    ))}
                  </select>
                </label>
                <label className="boq-stage-field">
                  <span>Direction</span>
                  <select
                    value={
                      buildOptions.panelGrainRules[activeClearanceKey] ?? 'any'
                    }
                    onChange={(event) =>
                      setBuildOptions((current) => ({
                        ...current,
                        panelGrainRules: {
                          ...current.panelGrainRules,
                          [activeClearanceKey]: event.target.value as
                            CutlistBuildOptions['grain'] | 'any',
                        },
                      }))
                    }
                  >
                    <option value="any">Any / use global</option>
                    <option value="length">Length</option>
                    <option value="width">Width</option>
                    <option value="free">Free / optimize</option>
                  </select>
                </label>
              </div>
            </div>
            <div className="interior-cutlist-settings-group">
              <h3>Panel clearances</h3>
              <div className="interior-cutlist-settings-grid interior-cutlist-clearance-head">
                <label className="boq-stage-field">
                  <span>Panel</span>
                  <select
                    value={activeSettingsPanelCode}
                    onChange={(event) =>
                      setSettingsPanelCode(event.target.value)
                    }
                  >
                    {panelCodes.map((code) => (
                      <option key={code}>{code}</option>
                    ))}
                  </select>
                </label>
                <span>L −</span>
                <span>W −</span>
                <span>L × ply</span>
                <span>W × ply</span>
              </div>
              <div className="interior-cutlist-clearance-list">
                {activeClearances.map((rule, index) => (
                  <div
                    className="interior-cutlist-clearance-row"
                    key={`${rule.name}-${index}`}
                  >
                    <input
                      value={rule.name}
                      onChange={(event) =>
                        updateClearanceRule(index, 'name', event.target.value)
                      }
                      aria-label="Clearance name"
                    />
                    {(['L', 'W', 'Lply', 'Wply'] as const).map((field) => (
                      <input
                        key={field}
                        type="number"
                        min="0"
                        value={rule[field]}
                        onChange={(event) =>
                          updateClearanceRule(index, field, event.target.value)
                        }
                        aria-label={`${field} clearance`}
                      />
                    ))}
                    <button
                      className="boq-stage-outline"
                      type="button"
                      onClick={() => removeClearanceRule(index)}
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
              <div className="interior-cutlist-clearance-row interior-cutlist-clearance-draft">
                <input
                  value={clearanceDraft.name}
                  onChange={(event) =>
                    setClearanceDraft((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                  aria-label="New clearance name"
                />
                {(['L', 'W', 'Lply', 'Wply'] as const).map((field) => (
                  <input
                    key={field}
                    type="number"
                    min="0"
                    value={clearanceDraft[field]}
                    onChange={(event) =>
                      setClearanceDraft((current) => ({
                        ...current,
                        [field]: Math.max(0, Number(event.target.value)),
                      }))
                    }
                    aria-label={`New ${field} clearance`}
                  />
                ))}
                <button
                  className="boq-stage-outline"
                  type="button"
                  onClick={addClearanceRule}
                >
                  + Add rule
                </button>
              </div>
            </div>
          </details>
          <div className="interior-cutlist-single-panel">
            <div>
              <h3>Add single panel</h3>
              <p>
                Use this for fillers, end panels, shelves or replacement parts.
              </p>
            </div>
            <div className="interior-cutlist-single-panel-fields">
              <label className="boq-stage-field">
                <span>Panel name</span>
                <input
                  value={singlePanelName}
                  onChange={(event) => setSinglePanelName(event.target.value)}
                />
              </label>
              <label className="boq-stage-field">
                <span>Code</span>
                <input
                  value={singlePanelCode}
                  onChange={(event) => setSinglePanelCode(event.target.value)}
                />
              </label>
              <label className="boq-stage-field">
                <span>Length (mm)</span>
                <input
                  type="number"
                  min="1"
                  value={singlePanelLength}
                  onChange={(event) =>
                    setSinglePanelLength(Number(event.target.value))
                  }
                />
              </label>
              <label className="boq-stage-field">
                <span>Width (mm)</span>
                <input
                  type="number"
                  min="1"
                  value={singlePanelWidth}
                  onChange={(event) =>
                    setSinglePanelWidth(Number(event.target.value))
                  }
                />
              </label>
              <label className="boq-stage-field">
                <span>Quantity</span>
                <input
                  type="number"
                  min="1"
                  value={singlePanelQuantity}
                  onChange={(event) =>
                    setSinglePanelQuantity(Number(event.target.value))
                  }
                />
              </label>
              <button
                className="boq-stage-outline"
                type="button"
                onClick={addSinglePanel}
                disabled={!canCreate}
              >
                ＋ Add single panel
              </button>
            </div>
          </div>
          <button
            className="boq-guided-primary"
            type="button"
            onClick={generatePanels}
            disabled={!canCreate}
          >
            {unitDraft.length ? 'Regenerate Panels' : 'Generate Panels'}
          </button>
          {selectedDraft && (
            <section
              className="interior-unit-review"
              aria-label="Review draft panels"
            >
              <h2>Review draft panels</h2>
              <div className="interior-unit-review-grid">
                <div className="interior-unit-draft-list">
                  {unitDraft.map((row) => (
                    <button
                      key={row.id}
                      className="boq-stage-outline"
                      type="button"
                      aria-pressed={row.id === selectedDraft.id}
                      onClick={() => setSelectedDraftId(row.id)}
                    >
                      <strong>{row.code}</strong> · {row.panel}
                      <small>
                        {row.length} × {row.width} · Qty {row.quantity}
                        {machiningNeedsReview(row) ? ' · Review machining' : ''}
                      </small>
                    </button>
                  ))}
                </div>
                <div>
                  <h3>
                    {selectedDraft.code} · {selectedDraft.panel}
                  </h3>
                  <div className="interior-machining-fields">
                    {(
                      [
                        ['length', 'Length (mm)'],
                        ['width', 'Width (mm)'],
                        ['quantity', 'Quantity'],
                      ] as const
                    ).map(([field, title]) => (
                      <label key={field} className="boq-stage-field">
                        {title}
                        <input
                          type="number"
                          min="1"
                          value={selectedDraft[field]}
                          onChange={(event) =>
                            setUnitDraft((current) =>
                              current.map((row) =>
                                row.id === selectedDraft.id
                                  ? resizeCutlistPanel(
                                      row,
                                      field,
                                      Number(event.target.value),
                                    )
                                  : row,
                              ),
                            )
                          }
                        />
                      </label>
                    ))}
                  </div>
                  <PanelMachiningReview
                    key={selectedDraft.id}
                    panel={selectedDraft}
                    onChange={(edited) =>
                      setUnitDraft((current) =>
                        current.map((row) =>
                          row.id === edited.id ? edited : row,
                        ),
                      )
                    }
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
                {!draftOutdated && pendingReview && (
                  <small role="status">
                    Confirm the marked machining panels to add this unit.
                  </small>
                )}
                <button
                  className="boq-guided-primary"
                  type="button"
                  onClick={addItem}
                  disabled={!canCreate || pendingReview || draftOutdated}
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
                      <td data-label="Length (mm)">
                        <input
                          className="interior-cutlist-inline-number"
                          type="number"
                          min="1"
                          value={row.length}
                          onChange={(event) =>
                            updatePanel(
                              row.id,
                              'length',
                              Number(event.target.value),
                            )
                          }
                          aria-label={`${row.code} length in millimetres`}
                        />
                      </td>
                      <td data-label="Width (mm)">
                        <input
                          className="interior-cutlist-inline-number"
                          type="number"
                          min="1"
                          value={row.width}
                          onChange={(event) =>
                            updatePanel(
                              row.id,
                              'width',
                              Number(event.target.value),
                            )
                          }
                          aria-label={`${row.code} width in millimetres`}
                        />
                      </td>
                      <td data-label="Qty">
                        <input
                          className="interior-cutlist-inline-number interior-cutlist-inline-quantity"
                          type="number"
                          min="1"
                          value={row.quantity}
                          onChange={(event) =>
                            updatePanel(
                              row.id,
                              'quantity',
                              Number(event.target.value),
                            )
                          }
                          aria-label={`${row.code} quantity`}
                        />
                      </td>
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
                        <small className="interior-cutlist-edge-detail">
                          Fit: {row.fitMode ?? 'inner-to-inner'}
                        </small>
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
                        <small>
                          {row.laminateApplication === 'pre-cut'
                            ? 'Pre-laminate before cutting'
                            : 'Laminate after panel cutting'}
                          {row.matchLaminateSides
                            ? ' · Both-side colour matched'
                            : ''}
                        </small>
                        <small>Fit: {row.fitMode ?? 'inner-to-inner'}</small>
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
              <details
                className="interior-cutlist-panel-detail"
                key={row.id}
                open
              >
                <summary>
                  <strong>{row.code}</strong>
                  <span>{row.panel}</span>
                  <span>
                    {row.length} × {row.width} mm · Qty {row.quantity}
                  </span>
                  <b>{row.fitMode ?? 'inner-to-inner'}</b>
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
                  {label.construction ?? 'box'} work · Fit:{' '}
                  {label.fitMode ?? 'inner-to-inner'} · Finish: {label.finish}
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
                <em>
                  {label.laminateApplication === 'post-cut'
                    ? 'PASTE AFTER CUTTING'
                    : 'PRE-LAMINATE BEFORE CUTTING'}
                  {label.matchLaminateSides ? ' · MATCH BOTH SIDES' : ''}
                </em>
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
