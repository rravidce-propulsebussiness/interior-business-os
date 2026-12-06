'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { saveInteriorDefaults } from './cutlist/actions';
import {
  CUTLIST_ITEMS,
  DEFAULT_CUTLIST_OPTIONS,
  cutlistPanels,
  cutlistShelfPanels,
  resolveCutlistOptions,
  type CutlistBuildOptions,
  type CutlistItemKey,
  type EdgeBandSide,
  type PanelClearanceRule,
  type PanelEdgeBandRule,
  type PanelGrooveRule,
  type PanelHoleRule,
} from './interior-cutlist';

const EDGE_SIDES: EdgeBandSide[] = ['L1', 'L2', 'W1', 'W2'];
const EDGE_SIDE_LABELS: Record<EdgeBandSide, string> = {
  L1: 'Front long edge',
  L2: 'Rear long edge',
  W1: 'Left short edge',
  W2: 'Right short edge',
};
const FITTINGS: Array<{ value: PanelHoleRule['fitting']; label: string }> = [
  { value: 'screw', label: 'Screw fitting' },
  { value: 'dowel', label: 'Wood dowel' },
  { value: 'minifix', label: 'Minifix fitting' },
  { value: 'hinge', label: 'Hinge' },
  { value: 'shelf_pin', label: 'Shelf pin' },
  { value: 'other', label: 'Other fitting' },
];

type PanelTemplate = { code: string; label: string };

function panelTemplatesFor(itemKey: CutlistItemKey): PanelTemplate[] {
  const item = CUTLIST_ITEMS.find((candidate) => candidate.key === itemKey);
  if (!item) return [];
  const options = resolveCutlistOptions({
    ...DEFAULT_CUTLIST_OPTIONS,
    unitVariant: 'standard',
    shelfPlanMode: 'manual',
    fullFixedShelfCount: 1,
    fullLooseShelfCount: 1,
    halfFixedShelfCount: 1,
    halfLooseShelfCount: 1,
    doorCount: 2,
    shutterCount: 0,
  });
  const generated = [
    ...cutlistPanels(item, item.defaults, 1, options),
    ...cutlistShelfPanels(item, item.defaults, 1, options),
  ];
  const templates = new Map<string, string>();
  for (const panel of generated) {
    const code = panel.code
      .replace(/-R\d+-\d+$/, '-R*-*')
      .replace(/-\d+$/, '-*');
    const label = panel.panel.toLowerCase().includes('shutter')
      ? 'Shutters'
      : panel.panel.replace(/\s+\d+(?:-\d+)?$/, '');
    if (!templates.has(code)) templates.set(code, label);
  }
  return [...templates].map(([code, label]) => ({ code, label }));
}

function matchingPanelRule<T>(
  rules: Record<string, T>,
  itemKey: CutlistItemKey,
  templateCode: string,
): T | undefined {
  const prefix = itemKey + ':';
  const directKey = prefix + templateCode;
  if (Object.prototype.hasOwnProperty.call(rules, directKey))
    return rules[directKey];
  const isFamily = templateCode.endsWith('*');
  const familyPrefix = isFamily ? templateCode.slice(0, -1) : '';
  return Object.entries(rules)
    .filter(([key]) => {
      if (!key.startsWith(prefix)) return false;
      const code = key.slice(prefix.length);
      return isFamily
        ? code.startsWith(familyPrefix)
        : code.endsWith('*') && templateCode.startsWith(code.slice(0, -1));
    })
    .sort(([left], [right]) => right.length - left.length)[0]?.[1];
}

function baseEdgeRule(options: CutlistBuildOptions): PanelEdgeBandRule {
  const carcass = options.outerLaminate || options.innerLaminate;
  const shutter = options.shutterFinishSeparate
    ? options.shutterLaminateOut
    : options.outerLaminate;
  return {
    L1: { material: carcass },
    L2: { material: carcass },
    W1: { material: shutter },
    W2: { material: shutter },
  };
}

function holeDefaults(
  fitting: PanelHoleRule['fitting'],
  options: CutlistBuildOptions,
): PanelHoleRule {
  const details: Record<
    PanelHoleRule['fitting'],
    { diameter: number; depth: number }
  > = {
    screw: {
      diameter: options.minifixConnectorDiameter,
      depth: options.minifixConnectorDepth,
    },
    dowel: { diameter: options.dowelDiameter, depth: options.dowelDepth },
    minifix: {
      diameter: options.minifixCamDiameter,
      depth: options.minifixCamDepth,
    },
    hinge: { diameter: options.hingeCupDiameter, depth: options.hingeCupDepth },
    shelf_pin: {
      diameter: options.shelfPinDiameter,
      depth: options.shelfPinDepth,
    },
    other: { diameter: 5, depth: 12 },
  };
  return {
    fitting,
    quantity: 2,
    edge: 'top',
    surface: 'A',
    startOffset: options.holeEdgeOffset,
    spacing: options.system32Pitch,
    offsetFromEdge: options.holeEdgeOffset,
    ...details[fitting],
  };
}

export function InteriorCutlistSettings({
  initialOptions = DEFAULT_CUTLIST_OPTIONS,
  canEdit = false,
}: {
  initialOptions?: CutlistBuildOptions;
  canEdit?: boolean;
}) {
  const [options, setOptions] = useState<CutlistBuildOptions>(() =>
    resolveCutlistOptions(initialOptions),
  );
  const [newLaminate, setNewLaminate] = useState('');
  const [unitKey, setUnitKey] = useState<CutlistItemKey>('wardrobe');
  const [selectedTemplateCode, setSelectedTemplateCode] = useState('');
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');

  const templates = useMemo(() => panelTemplatesFor(unitKey), [unitKey]);
  const selectedTemplate =
    templates.find((template) => template.code === selectedTemplateCode) ??
    templates[0];
  const item = CUTLIST_ITEMS.find((candidate) => candidate.key === unitKey);
  const ruleKey = selectedTemplate ? unitKey + ':' + selectedTemplate.code : '';
  const laminates = Array.from(
    new Set(
      [
        ...options.laminateLibrary,
        options.innerLaminate,
        options.outerLaminate,
        options.shutterLaminateIn,
        options.shutterLaminateOut,
      ].filter(Boolean),
    ),
  );
  const clearanceRules = selectedTemplate
    ? (matchingPanelRule(
        options.panelClearanceRules,
        unitKey,
        selectedTemplate.code,
      ) ?? [])
    : [];
  const edgeRule = selectedTemplate
    ? (matchingPanelRule(
        options.panelEdgeBandingRules,
        unitKey,
        selectedTemplate.code,
      ) ?? baseEdgeRule(options))
    : baseEdgeRule(options);
  const holeRules = selectedTemplate
    ? (matchingPanelRule(
        options.panelHoleRules,
        unitKey,
        selectedTemplate.code,
      ) ?? [])
    : [];
  const grooveRule = selectedTemplate
    ? matchingPanelRule(
        options.panelGrooveRules,
        unitKey,
        selectedTemplate.code,
      )
    : undefined;
  const holeCount = holeRules.reduce((sum, rule) => sum + rule.quantity, 0);

  const update = <K extends keyof CutlistBuildOptions>(
    key: K,
    value: CutlistBuildOptions[K],
  ) => {
    setOptions((current) => ({ ...current, [key]: value }));
    setSaved(false);
    setMessage('');
  };

  const addLaminate = () => {
    const value = newLaminate.trim();
    if (!value || laminates.includes(value)) return;
    update('laminateLibrary', [...options.laminateLibrary, value]);
    setNewLaminate('');
  };

  const removeLaminate = (value: string) => {
    const library = options.laminateLibrary.filter((entry) => entry !== value);
    const fallback = library[0] ?? '';
    const replaceSideMaterials = Object.fromEntries(
      Object.entries(options.edgeBandingSideMaterials).map(
        ([side, material]) => [side, material === value ? fallback : material],
      ),
    ) as CutlistBuildOptions['edgeBandingSideMaterials'];
    const replaceRules = Object.fromEntries(
      Object.entries(options.panelEdgeBandingRules).map(([key, rule]) => [
        key,
        Object.fromEntries(
          EDGE_SIDES.map((side) => [
            side,
            rule[side]?.material === value
              ? { ...rule[side], material: fallback }
              : rule[side],
          ]),
        ),
      ]),
    ) as CutlistBuildOptions['panelEdgeBandingRules'];
    setOptions((current) => ({
      ...current,
      laminateLibrary: library,
      innerLaminate:
        current.innerLaminate === value ? fallback : current.innerLaminate,
      outerLaminate:
        current.outerLaminate === value ? fallback : current.outerLaminate,
      shutterLaminateIn:
        current.shutterLaminateIn === value
          ? fallback
          : current.shutterLaminateIn,
      shutterLaminateOut:
        current.shutterLaminateOut === value
          ? fallback
          : current.shutterLaminateOut,
      edgeBandingSideMaterials: replaceSideMaterials,
      panelEdgeBandingRules: replaceRules,
    }));
    setSaved(false);
    setMessage('');
  };

  const saveSettings = async () => {
    if (!canEdit || pending) return;
    setPending(true);
    setMessage('');
    try {
      const result = await saveInteriorDefaults(options);
      setSaved(result.ok);
      setMessage(result.message);
    } catch {
      setSaved(false);
      setMessage('Settings could not be saved. Please retry.');
    } finally {
      setPending(false);
    }
  };

  const updateClearanceRules = (next: PanelClearanceRule[]) => {
    if (!ruleKey) return;
    update('panelClearanceRules', {
      ...options.panelClearanceRules,
      [ruleKey]: next,
    });
  };
  const updateEdgeRule = (side: EdgeBandSide, material: string) => {
    if (!ruleKey) return;
    update('panelEdgeBandingRules', {
      ...options.panelEdgeBandingRules,
      [ruleKey]: { ...edgeRule, [side]: { ...edgeRule[side], material } },
    });
  };
  const updateHoleRules = (next: PanelHoleRule[]) => {
    if (!ruleKey) return;
    update('panelHoleRules', { ...options.panelHoleRules, [ruleKey]: next });
  };
  const updateGrooveRule = (change: Partial<PanelGrooveRule>) => {
    if (!ruleKey) return;
    const base: PanelGrooveRule = grooveRule ?? {
      enabled: false,
      surface: 'A',
      direction: 'X',
      position: options.grooveOffset,
      startOffset: options.grooveOffset,
      endOffset: options.grooveOffset,
      grooveWidth: options.grooveWidth,
      depth: options.grooveDepth,
    };
    update('panelGrooveRules', {
      ...options.panelGrooveRules,
      [ruleKey]: { ...base, ...change },
    });
  };

  const updateHole = (index: number, change: Partial<PanelHoleRule>) =>
    updateHoleRules(
      holeRules.map((rule, current) =>
        current === index ? { ...rule, ...change } : rule,
      ),
    );

  return (
    <main className="erp-page interior-cutlist-page interior-cutlist-settings-page">
      <header className="interior-cutlist-hero">
        <div className="interior-cutlist-hero-copy">
          <h1>Cutlist Settings</h1>
          <p>
            Set shared materials and reusable deductions, edge-band, groove and
            hole rules by panel.
          </p>
        </div>
        <div className="interior-cutlist-actions">
          <Link className="erp-button" href="/dashboard/execution/cutlist">
            Projects
          </Link>
          <button
            type="button"
            className="erp-button interior-hub-primary"
            disabled={!canEdit || pending}
            onClick={() => void saveSettings()}
          >
            {pending ? 'Saving…' : saved ? 'Saved' : 'Save settings'}
          </button>
        </div>
      </header>

      {message && (
        <p className="interior-cutlist-save-message" role="status">
          {message}
        </p>
      )}

      <div className="interior-cutlist-settings-note">
        <strong>Reusable workshop rules</strong>
        <span>
          Rules saved here are used when cutlists are generated or regenerated.
          Exact panel rules take priority over family rules.
        </span>
      </div>

      <section className="interior-cutlist-card interior-cutlist-settings-card">
        <div className="interior-cutlist-card-heading">
          <span>01</span>
          <div>
            <h2>Laminate library &amp; thickness defaults</h2>
            <p>Edge-band colour selections use this same laminate library.</p>
          </div>
        </div>
        <div className="interior-cutlist-settings-grid">
          <label className="boq-stage-field">
            <span>Default carcass / inner laminate</span>
            <select
              value={options.innerLaminate}
              disabled={!canEdit}
              onChange={(event) =>
                update('innerLaminate', event.currentTarget.value)
              }
            >
              {laminates.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className="boq-stage-field">
            <span>Inner laminate thickness (mm)</span>
            <input
              type="number"
              min="0"
              max="10"
              step="0.1"
              value={options.innerLaminateThickness}
              disabled={!canEdit}
              onChange={(event) =>
                update(
                  'innerLaminateThickness',
                  Math.max(0, Number(event.currentTarget.value)),
                )
              }
            />
          </label>
          <label className="boq-stage-field">
            <span>Default outer laminate</span>
            <select
              value={options.outerLaminate}
              disabled={!canEdit}
              onChange={(event) =>
                update('outerLaminate', event.currentTarget.value)
              }
            >
              {laminates.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className="boq-stage-field">
            <span>Outer laminate thickness (mm)</span>
            <input
              type="number"
              min="0"
              max="10"
              step="0.1"
              value={options.outerLaminateThickness}
              disabled={!canEdit}
              onChange={(event) =>
                update(
                  'outerLaminateThickness',
                  Math.max(0, Number(event.currentTarget.value)),
                )
              }
            />
          </label>
          <label className="interior-cutlist-rotation-toggle">
            <input
              type="checkbox"
              checked={options.shutterFinishSeparate}
              disabled={!canEdit}
              onChange={(event) =>
                update('shutterFinishSeparate', event.currentTarget.checked)
              }
            />
            <span>
              <strong>Use separate shutter laminate</strong>
              <small>
                When enabled, shutter edge defaults use the selected shutter
                outside colour.
              </small>
            </span>
          </label>
          {options.shutterFinishSeparate && (
            <>
              <label className="boq-stage-field">
                <span>Shutter inner laminate</span>
                <select
                  value={options.shutterLaminateIn}
                  disabled={!canEdit}
                  onChange={(event) =>
                    update('shutterLaminateIn', event.currentTarget.value)
                  }
                >
                  {laminates.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className="boq-stage-field">
                <span>Shutter outer laminate</span>
                <select
                  value={options.shutterLaminateOut}
                  disabled={!canEdit}
                  onChange={(event) =>
                    update('shutterLaminateOut', event.currentTarget.value)
                  }
                >
                  {laminates.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className="boq-stage-field">
                <span>Shutter laminate thickness (mm)</span>
                <input
                  type="number"
                  min="0"
                  max="10"
                  step="0.1"
                  value={options.shutterLaminateThickness}
                  disabled={!canEdit}
                  onChange={(event) =>
                    update(
                      'shutterLaminateThickness',
                      Math.max(0, Number(event.currentTarget.value)),
                    )
                  }
                />
              </label>
            </>
          )}
          <label className="boq-stage-field">
            <span>Plywood thickness (mm)</span>
            <input
              type="number"
              min="1"
              max="100"
              step="0.1"
              value={options.plyThickness}
              disabled={!canEdit}
              onChange={(event) =>
                update(
                  'plyThickness',
                  Math.max(1, Number(event.currentTarget.value)),
                )
              }
            />
          </label>
          <label className="boq-stage-field">
            <span>Back-panel board thickness (mm)</span>
            <input
              type="number"
              min="1"
              max="100"
              step="0.1"
              value={options.backPanelThickness}
              disabled={!canEdit}
              onChange={(event) =>
                update(
                  'backPanelThickness',
                  Math.max(1, Number(event.currentTarget.value)),
                )
              }
            />
          </label>
          <label className="boq-stage-field">
            <span>Edge-band thickness (mm)</span>
            <input
              type="number"
              min="0"
              max="10"
              step="0.1"
              value={options.edgeBandThickness}
              disabled={!canEdit}
              onChange={(event) =>
                update(
                  'edgeBandThickness',
                  Math.max(0, Number(event.currentTarget.value)),
                )
              }
            />
          </label>
          <label className="boq-stage-field">
            <span>Laminate application</span>
            <select
              value={options.laminateApplication}
              disabled={!canEdit}
              onChange={(event) =>
                update(
                  'laminateApplication',
                  event.currentTarget
                    .value as CutlistBuildOptions['laminateApplication'],
                )
              }
            >
              <option value="pre-cut">Paste first, then cut</option>
              <option value="post-cut">Cut first, then paste</option>
            </select>
          </label>
          <label className="boq-stage-field">
            <span>Panel joint fit</span>
            <select
              value={options.panelFitMode}
              disabled={!canEdit}
              onChange={(event) =>
                update(
                  'panelFitMode',
                  event.currentTarget
                    .value as CutlistBuildOptions['panelFitMode'],
                )
              }
            >
              <option value="inner-to-inner">Inner-to-inner</option>
              <option value="outer-to-outer">Outer-to-outer</option>
            </select>
            <small>
              Controls the default side for connector positions across the unit.
            </small>
          </label>
        </div>
        <div className="interior-cutlist-settings-subsection">
          <h3>Laminate colour library</h3>
          <div className="interior-cutlist-settings-laminate-library">
            {laminates.map((value) => (
              <span
                className="interior-cutlist-settings-laminate-chip"
                key={value}
              >
                {value}
                <button
                  type="button"
                  aria-label={'Remove ' + value}
                  disabled={!canEdit || laminates.length <= 1}
                  onClick={() => removeLaminate(value)}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <div className="interior-cutlist-settings-inline">
            <input
              value={newLaminate}
              placeholder="Add laminate colour or code"
              aria-label="Add laminate colour or code"
              disabled={!canEdit}
              onChange={(event) => setNewLaminate(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addLaminate();
                }
              }}
            />
            <button
              className="boq-stage-outline"
              type="button"
              disabled={!canEdit || !newLaminate.trim()}
              onClick={addLaminate}
            >
              Add laminate
            </button>
          </div>
          <p className="interior-cutlist-settings-note-inline">
            There is no separate edge-band colour list. Choose edge colours from
            these laminate names.
          </p>
        </div>
      </section>

      <section className="interior-cutlist-card interior-cutlist-settings-card interior-panel-rules-settings">
        <div className="interior-cutlist-card-heading interior-panel-rules-heading">
          <span>02</span>
          <div>
            <h2>Panel rules by unit</h2>
            <p>
              Edit reusable rules for each panel template in the unit catalogue.
            </p>
          </div>
          <label className="boq-stage-field interior-panel-unit-select">
            <span>Unit template</span>
            <select
              value={unitKey}
              onChange={(event) => {
                const next = event.currentTarget.value as CutlistItemKey;
                const first = panelTemplatesFor(next)[0];
                setUnitKey(next);
                setSelectedTemplateCode(first?.code ?? '');
              }}
            >
              {CUTLIST_ITEMS.map((candidate) => (
                <option key={candidate.key} value={candidate.key}>
                  {candidate.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="interior-panel-rules-layout">
          <aside className="interior-panel-template-list">
            <strong>Panel templates from the catalogue</strong>
            <small>
              Rules are saved here and used when this unit is cutlisted.
            </small>
            {templates.map((template) => (
              <button
                type="button"
                key={template.code}
                className={
                  template.code === selectedTemplate?.code ? 'active' : ''
                }
                aria-pressed={template.code === selectedTemplate?.code}
                onClick={() => setSelectedTemplateCode(template.code)}
              >
                <span>
                  <b>{template.code}</b>
                  <small>{template.label}</small>
                </span>
                <span aria-hidden="true">›</span>
              </button>
            ))}
          </aside>

          <div className="interior-panel-rule-editor">
            {selectedTemplate ? (
              <>
                <div className="interior-panel-rule-title">
                  <div>
                    <span>{item?.label ?? 'Unit'}</span>
                    <h3>
                      {selectedTemplate.label}
                      <code>{selectedTemplate.code}</code>
                    </h3>
                  </div>
                  <small>Reusable panel template</small>
                </div>

                <section className="interior-panel-rule-card">
                  <div className="interior-panel-rule-card-heading">
                    <span>1</span>
                    <div>
                      <h4>Size deduction &amp; clearance</h4>
                      <p>
                        Enter how much to subtract from the base panel opening.
                        Thickness factors use the saved defaults above.
                      </p>
                    </div>
                  </div>
                  {clearanceRules.length === 0 && (
                    <div className="interior-panel-rule-example">
                      Shelf example: cut length = opening − (2 × plywood
                      thickness) − (1 × edge-band thickness) − 1 mm gap.
                      {selectedTemplate.label
                        .toLowerCase()
                        .includes('shelf') && (
                        <button
                          type="button"
                          disabled={!canEdit}
                          onClick={() =>
                            updateClearanceRules([
                              {
                                name: 'Shelf clearance',
                                L: 1,
                                W: 0,
                                Lply: 2,
                                Wply: 0,
                                Ledge: 1,
                                Wedge: 0,
                              },
                            ])
                          }
                        >
                          Use this shelf example
                        </button>
                      )}
                    </div>
                  )}
                  <div className="interior-panel-clearance-list">
                    {clearanceRules.map((rule, index) => (
                      <div
                        className="interior-panel-clearance-rule"
                        key={index}
                      >
                        <p className="interior-panel-formula-preview">
                          Cut length = opening length − {rule.L} mm − (
                          {rule.Lply} × {options.plyThickness} mm plywood) − (
                          {rule.Ledge ?? 0} × {options.edgeBandThickness} mm
                          edge band)
                          <br />
                          Cut width = opening width − {rule.W} mm − ({rule.Wply}{' '}
                          × {options.plyThickness} mm plywood) − (
                          {rule.Wedge ?? 0} × {options.edgeBandThickness} mm
                          edge band)
                        </p>
                        <label className="boq-stage-field clearance-name">
                          <span>Rule name</span>
                          <input
                            value={rule.name}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateClearanceRules(
                                clearanceRules.map((row, current) =>
                                  current === index
                                    ? {
                                        ...row,
                                        name: event.currentTarget.value,
                                      }
                                    : row,
                                ),
                              )
                            }
                          />
                        </label>
                        {(
                          [
                            ['L', 'Length fixed gap (mm)'],
                            ['Lply', 'Length × plywood thickness'],
                            ['Ledge', 'Length × edge-band thickness'],
                            ['W', 'Width fixed gap (mm)'],
                            ['Wply', 'Width × plywood thickness'],
                            ['Wedge', 'Width × edge-band thickness'],
                          ] as const
                        ).map(([field, label]) => (
                          <label className="boq-stage-field" key={field}>
                            <span>{label}</span>
                            <input
                              type="number"
                              min="0"
                              step="0.1"
                              value={rule[field] ?? 0}
                              disabled={!canEdit}
                              onChange={(event) =>
                                updateClearanceRules(
                                  clearanceRules.map((row, current) =>
                                    current === index
                                      ? {
                                          ...row,
                                          [field]: Math.max(
                                            0,
                                            Number(event.currentTarget.value),
                                          ),
                                        }
                                      : row,
                                  ),
                                )
                              }
                            />
                          </label>
                        ))}
                        <button
                          type="button"
                          className="boq-stage-outline remove-rule"
                          disabled={!canEdit}
                          onClick={() =>
                            updateClearanceRules(
                              clearanceRules.filter(
                                (_, current) => current !== index,
                              ),
                            )
                          }
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="boq-stage-outline"
                    disabled={!canEdit}
                    onClick={() =>
                      updateClearanceRules([
                        ...clearanceRules,
                        {
                          name: 'Additional clearance',
                          L: 0,
                          W: 0,
                          Lply: 0,
                          Wply: 0,
                          Ledge: 0,
                          Wedge: 0,
                        },
                      ])
                    }
                  >
                    ＋ Add deduction term
                  </button>
                </section>

                <section className="interior-panel-rule-card">
                  <div className="interior-panel-rule-card-heading">
                    <span>2</span>
                    <div>
                      <h4>Edge-band colour by side</h4>
                      <p>
                        Every colour is selected from the laminate library.
                        Thickness uses the shared default.
                      </p>
                    </div>
                  </div>
                  <div className="interior-panel-edge-grid">
                    {EDGE_SIDES.map((side) => {
                      const savedMaterial = edgeRule[side]?.material ?? '';
                      const defaultMaterial =
                        baseEdgeRule(options)[side].material;
                      const material =
                        laminates.includes(savedMaterial) ||
                        savedMaterial === 'No edge band'
                          ? savedMaterial
                          : defaultMaterial;
                      return (
                        <label
                          className="boq-stage-field interior-panel-edge-field"
                          key={side}
                        >
                          <span>
                            <b>{side}</b> · {EDGE_SIDE_LABELS[side]}
                          </span>
                          <select
                            value={material}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateEdgeRule(side, event.currentTarget.value)
                            }
                          >
                            <option value="No edge band">No edge band</option>
                            {laminates.map((value) => (
                              <option key={value} value={value}>
                                {value}
                              </option>
                            ))}
                          </select>
                          <small>
                            {side === 'L1' || side === 'L2'
                              ? 'Carcass colour default'
                              : 'Shutter colour default'}
                          </small>
                        </label>
                      );
                    })}
                  </div>
                </section>

                <section className="interior-panel-rule-card">
                  <div className="interior-panel-rule-card-heading">
                    <span>3</span>
                    <div>
                      <h4>Holes, fittings &amp; groove</h4>
                      <p>
                        Set factory defaults for this panel template. Positions
                        are measured from the marked corner and named edge.
                      </p>
                    </div>
                  </div>
                  <div className="interior-panel-machining-topline">
                    <strong>{holeCount} holes</strong>
                    <span>
                      {holeRules
                        .filter((rule) => rule.fitting === 'screw')
                        .reduce((sum, rule) => sum + rule.quantity, 0)}{' '}
                      screw fittings
                    </span>
                    <span>
                      {holeRules
                        .filter((rule) => rule.fitting === 'dowel')
                        .reduce((sum, rule) => sum + rule.quantity, 0)}{' '}
                      wood dowels
                    </span>
                  </div>
                  {holeRules.length === 0 && (
                    <p className="interior-panel-empty-holes">
                      No panel hole pattern saved. Add fitting rows to define
                      the hole count, edge and positions.
                    </p>
                  )}
                  <div className="interior-panel-hole-list">
                    {holeRules.map((rule, index) => (
                      <div className="interior-panel-hole-row" key={index}>
                        <label className="boq-stage-field">
                          <span>Fitting</span>
                          <select
                            value={rule.fitting}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateHole(index, {
                                fitting: event.currentTarget
                                  .value as PanelHoleRule['fitting'],
                              })
                            }
                          >
                            {FITTINGS.map((fitting) => (
                              <option key={fitting.value} value={fitting.value}>
                                {fitting.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="boq-stage-field">
                          <span>Count</span>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="1"
                            value={rule.quantity}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateHole(index, {
                                quantity: Math.max(
                                  0,
                                  Math.min(
                                    100,
                                    Number(event.currentTarget.value),
                                  ),
                                ),
                              })
                            }
                          />
                        </label>
                        <label className="boq-stage-field">
                          <span>Panel edge</span>
                          <select
                            value={rule.edge}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateHole(index, {
                                edge: event.currentTarget
                                  .value as PanelHoleRule['edge'],
                              })
                            }
                          >
                            <option value="top">Top edge</option>
                            <option value="bottom">Bottom edge</option>
                            <option value="left">Left edge</option>
                            <option value="right">Right edge</option>
                          </select>
                        </label>
                        <label className="boq-stage-field">
                          <span>Face</span>
                          <select
                            value={rule.surface}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateHole(index, {
                                surface: event.currentTarget
                                  .value as PanelHoleRule['surface'],
                              })
                            }
                          >
                            <option value="A">Inside laminate face</option>
                            <option value="B">Outside laminate face</option>
                          </select>
                        </label>
                        <label className="boq-stage-field">
                          <span>First hole from corner (mm)</span>
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            value={rule.startOffset}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateHole(index, {
                                startOffset: Math.max(
                                  0,
                                  Number(event.currentTarget.value),
                                ),
                              })
                            }
                          />
                        </label>
                        <label className="boq-stage-field">
                          <span>Spacing (mm)</span>
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            value={rule.spacing}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateHole(index, {
                                spacing: Math.max(
                                  0,
                                  Number(event.currentTarget.value),
                                ),
                              })
                            }
                          />
                        </label>
                        <label className="boq-stage-field">
                          <span>In from selected edge (mm)</span>
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            value={rule.offsetFromEdge}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateHole(index, {
                                offsetFromEdge: Math.max(
                                  0,
                                  Number(event.currentTarget.value),
                                ),
                              })
                            }
                          />
                        </label>
                        <label className="boq-stage-field">
                          <span>Diameter (mm)</span>
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            value={rule.diameter}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateHole(index, {
                                diameter: Math.max(
                                  0,
                                  Number(event.currentTarget.value),
                                ),
                              })
                            }
                          />
                        </label>
                        <label className="boq-stage-field">
                          <span>Depth (mm)</span>
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            value={rule.depth}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateHole(index, {
                                depth: Math.max(
                                  0,
                                  Number(event.currentTarget.value),
                                ),
                              })
                            }
                          />
                        </label>
                        <button
                          type="button"
                          className="boq-stage-outline remove-rule"
                          disabled={!canEdit}
                          onClick={() =>
                            updateHoleRules(
                              holeRules.filter(
                                (_, current) => current !== index,
                              ),
                            )
                          }
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="interior-panel-hole-actions">
                    <button
                      type="button"
                      className="boq-stage-outline"
                      disabled={!canEdit}
                      onClick={() =>
                        updateHoleRules([
                          ...holeRules,
                          holeDefaults('screw', options),
                        ])
                      }
                    >
                      ＋ Add screw fitting
                    </button>
                    <button
                      type="button"
                      className="boq-stage-outline"
                      disabled={!canEdit}
                      onClick={() =>
                        updateHoleRules([
                          ...holeRules,
                          holeDefaults('dowel', options),
                        ])
                      }
                    >
                      ＋ Add wood dowel
                    </button>
                    <button
                      type="button"
                      className="boq-stage-outline"
                      disabled={!canEdit}
                      onClick={() =>
                        updateHoleRules([
                          ...holeRules,
                          holeDefaults('other', options),
                        ])
                      }
                    >
                      ＋ Add fitting
                    </button>
                  </div>

                  <div className="interior-panel-groove-settings">
                    <label className="interior-cutlist-rotation-toggle">
                      <input
                        type="checkbox"
                        checked={Boolean(grooveRule?.enabled)}
                        disabled={!canEdit}
                        onChange={(event) =>
                          updateGrooveRule({
                            enabled: event.currentTarget.checked,
                          })
                        }
                      />
                      <span>Set a groove for this panel</span>
                    </label>
                    {grooveRule?.enabled && (
                      <div className="interior-cutlist-settings-grid">
                        <label className="boq-stage-field">
                          <span>Face</span>
                          <select
                            value={grooveRule.surface}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateGrooveRule({
                                surface: event.currentTarget.value as 'A' | 'B',
                              })
                            }
                          >
                            <option value="A">Inside laminate face</option>
                            <option value="B">Outside laminate face</option>
                          </select>
                        </label>
                        <label className="boq-stage-field">
                          <span>Groove runs along</span>
                          <select
                            value={grooveRule.direction}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateGrooveRule({
                                direction: event.currentTarget.value as
                                  'X' | 'Y',
                              })
                            }
                          >
                            <option value="X">Panel length</option>
                            <option value="Y">Panel width</option>
                          </select>
                        </label>
                        <label className="boq-stage-field">
                          <span>Track position from edge (mm)</span>
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            value={grooveRule.position}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateGrooveRule({
                                position: Math.max(
                                  0,
                                  Number(event.currentTarget.value),
                                ),
                              })
                            }
                          />
                        </label>
                        <label className="boq-stage-field">
                          <span>Start from marked corner (mm)</span>
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            value={grooveRule.startOffset}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateGrooveRule({
                                startOffset: Math.max(
                                  0,
                                  Number(event.currentTarget.value),
                                ),
                              })
                            }
                          />
                        </label>
                        <label className="boq-stage-field">
                          <span>End clearance (mm)</span>
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            value={grooveRule.endOffset}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateGrooveRule({
                                endOffset: Math.max(
                                  0,
                                  Number(event.currentTarget.value),
                                ),
                              })
                            }
                          />
                        </label>
                        <label className="boq-stage-field">
                          <span>Groove width (mm)</span>
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            value={grooveRule.grooveWidth}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateGrooveRule({
                                grooveWidth: Math.max(
                                  0,
                                  Number(event.currentTarget.value),
                                ),
                              })
                            }
                          />
                        </label>
                        <label className="boq-stage-field">
                          <span>Groove depth (mm)</span>
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            value={grooveRule.depth}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateGrooveRule({
                                depth: Math.max(
                                  0,
                                  Number(event.currentTarget.value),
                                ),
                              })
                            }
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </section>
              </>
            ) : (
              <p>No panel templates are available for this unit.</p>
            )}
          </div>
        </div>
      </section>

      <div className="interior-cutlist-settings-save-bottom">
        {message && <span role="status">{message}</span>}
        <button
          type="button"
          className="erp-button interior-hub-primary"
          disabled={!canEdit || pending}
          onClick={() => void saveSettings()}
        >
          {pending ? 'Saving…' : saved ? 'Saved' : 'Save settings'}
        </button>
      </div>
    </main>
  );
}
