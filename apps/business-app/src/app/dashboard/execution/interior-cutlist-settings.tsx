'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { saveInteriorDefaults } from './cutlist/actions';
import {
  CUTLIST_ITEMS,
  cutlistPanels,
  DEFAULT_CUTLIST_OPTIONS,
  resolveCutlistOptions,
  type CutlistBuildOptions,
  type CutlistItemKey,
  type PanelClearanceRule,
} from './interior-cutlist';

const prefixForItem = (key: string) =>
  key === 'kitchen_base'
    ? 'KB'
    : key === 'kitchen_platform'
      ? 'KP'
      : key === 'kitchen_overhead'
        ? 'KO'
        : key === 'kitchen_loft'
          ? 'KL'
          : key === 'loft'
            ? 'LF'
            : key === 'individual'
              ? 'IND'
              : key === 'crockery'
                ? 'CR'
                : key === 'overhead'
                  ? 'OH'
                  : key === 'tall_unit'
                    ? 'TU'
                    : key === 'shoe_unit'
                      ? 'SU'
                      : key === 'tv_unit'
                        ? 'TV'
                        : key === 'pooja_unit'
                          ? 'PJ'
                          : key === 'study_unit'
                            ? 'ST'
                            : 'WR';
const CLEARANCE_FIELDS = [
  ['L', 'Length deduction (mm)'],
  ['W', 'Width deduction (mm)'],
  ['Lply', 'Length × panel thickness'],
  ['Wply', 'Width × panel thickness'],
] as const;

export function InteriorCutlistSettings({
  initialOptions = DEFAULT_CUTLIST_OPTIONS,
  canEdit = false,
}: {
  initialOptions?: CutlistBuildOptions;
  canEdit?: boolean;
}) {
  const [options, setOptions] = useState<CutlistBuildOptions>(
    resolveCutlistOptions(initialOptions),
  );
  const [panelCode, setPanelCode] = useState('WR-LV');
  const [itemKey, setItemKey] = useState<CutlistItemKey>('wardrobe');
  const [clearanceDraft, setClearanceDraft] = useState<PanelClearanceRule>({
    name: 'Channel clearance',
    L: 0,
    W: 0,
    Lply: 0,
    Wply: 0,
  });
  const [newLaminate, setNewLaminate] = useState('');
  const [saved, setSaved] = useState(false);

  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const save = (next: CutlistBuildOptions) => {
    if (!canEdit) return;
    setOptions(next);
    setSaved(false);
  };

  const update = <K extends keyof CutlistBuildOptions>(
    key: K,
    value: CutlistBuildOptions[K],
  ) => {
    save({ ...options, [key]: value });
  };
  const updateDeduction = (
    key: keyof CutlistBuildOptions['deductions'],
    value: number,
  ) => {
    save({
      ...options,
      deductions: { ...options.deductions, [key]: Math.max(0, value) },
    });
  };
  const generatedPanelOptions = useMemo(() => {
    const item = CUTLIST_ITEMS.find(({ key: candidate }) => candidate === itemKey);
    if (!item) return [];
    const byCode = new Map<string, string>();
    for (const panel of cutlistPanels(item, item.defaults, 1, options)) {
      byCode.set(panel.code, panel.panel);
    }
    return Array.from(byCode, ([code, label]) => ({ code, label }));
  }, [itemKey, options]);
  const storedPanelCodes = Object.keys(options.panelClearanceRules)
    .filter((ruleKey) => ruleKey.startsWith(`${itemKey}:`))
    .map((ruleKey) => ruleKey.slice(itemKey.length + 1));
  const generatedCodeSet = new Set(generatedPanelOptions.map(({ code }) => code));
  const savedExactPanelOptions = storedPanelCodes
    .filter((code) => !code.endsWith('*') && !generatedCodeSet.has(code))
    .map((code) => ({ code, label: `Saved rule · ${code}` }));
  const familyPanelOptions = Array.from(
    new Set([
      `${prefixForItem(itemKey)}-SH-*`,
      ...storedPanelCodes.filter((code) => code.endsWith('*')),
    ]),
    (code) => ({ code, label: `Panel family · ${code}` }),
  );
  const key = `${itemKey}:${panelCode.trim().toUpperCase()}`;
  const normalizedPanelCode = panelCode.trim().toUpperCase();
  const codeValid =
    generatedCodeSet.has(normalizedPanelCode) ||
    savedExactPanelOptions.some(({ code }) => code === normalizedPanelCode) ||
    familyPanelOptions.some(({ code }) => code === normalizedPanelCode);
  const rules = options.panelClearanceRules[key] ?? [];
  const setRules = (next: PanelClearanceRule[]) => {
    const updated = { ...options.panelClearanceRules };
    if (next.length) updated[key] = next;
    else delete updated[key];
    update('panelClearanceRules', updated);
  };
  const addClearance = () => {
    if (!codeValid || rules.length >= 100) return;
    setRules([
      ...rules,
      {
        ...clearanceDraft,
        name: clearanceDraft.name.trim() || 'Custom clearance',
      },
    ]);
  };

  return (
    <main className="erp-page interior-cutlist-page interior-cutlist-settings-page">
      <header className="interior-cutlist-hero">
        <div className="interior-cutlist-hero-copy">
          <h1>Cutlist Settings</h1>
          <p>
            Configure factory deductions, materials, door systems, labels and
            machining defaults for every cutlist.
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
            onClick={async () => {
              setPending(true);
              setMessage('');
              try {
                const result = await saveInteriorDefaults(options);
                setSaved(result.ok);
                setMessage(result.message);
              } catch {
                setMessage('Settings could not be saved. Please retry.');
              } finally {
                setPending(false);
              }
            }}
          >
            {pending ? 'Saving…' : 'Save Settings'}
          </button>
          {saved && (
            <span className="interior-cutlist-settings-saved">
              Saved for your company
            </span>
          )}
        </div>
      </header>
      {message && <p role="status">{message}</p>}
      <fieldset
        disabled={!canEdit || pending}
        style={{ border: 0, padding: 0, margin: 0, display: 'contents' }}
      >
        <section className="interior-cutlist-card interior-cutlist-settings-card">
          <div className="interior-cutlist-card-heading">
            <span>01</span>
            <div>
              <h2>Factory deductions</h2>
              <p>These values are applied when panel sizes are generated.</p>
            </div>
          </div>
          <div className="interior-cutlist-settings-grid">
            {(
              [
                ['shutterClearance', 'Hinged shutter height deduction'],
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
                  value={options.deductions[key]}
                  onChange={(event) =>
                    updateDeduction(key, Number(event.target.value))
                  }
                />
              </label>
            ))}
          </div>
        </section>

        <section className="interior-cutlist-card interior-cutlist-settings-card">
          <div className="interior-cutlist-card-heading">
            <span>01A</span>
            <div>
              <h2>Unit variant rules</h2>
              <p>
                Use the factory pattern that matches the selected wardrobe,
                kitchen, loft, crockery, TV or shoe unit.
              </p>
            </div>
          </div>
          <div className="interior-cutlist-settings-grid">
            <label className="boq-stage-field">
              <span>Unit variant</span>
              <select
                value={options.unitVariant}
                onChange={(event) =>
                  update(
                    'unitVariant',
                    event.target.value as CutlistBuildOptions['unitVariant'],
                  )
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
                value={options.shelfPlanMode}
                onChange={(event) =>
                  update(
                    'shelfPlanMode',
                    event.target.value as CutlistBuildOptions['shelfPlanMode'],
                  )
                }
              >
                <option value="standard">Standard unit plan</option>
                <option value="manual">Manual exact count</option>
              </select>
            </label>
            <label className="boq-stage-field">
              <span>Corner left width (mm)</span>
              <input
                type="number"
                min="0"
                value={options.cornerLeftWidth}
                onChange={(event) =>
                  update(
                    'cornerLeftWidth',
                    Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Corner right width (mm)</span>
              <input
                type="number"
                min="0"
                value={options.cornerRightWidth}
                onChange={(event) =>
                  update(
                    'cornerRightWidth',
                    Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Corner return depth (mm)</span>
              <input
                type="number"
                min="0"
                value={options.cornerReturnDepth}
                onChange={(event) =>
                  update(
                    'cornerReturnDepth',
                    Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Corner post width (mm)</span>
              <input
                type="number"
                min="25"
                value={options.cornerPostWidth}
                onChange={(event) =>
                  update(
                    'cornerPostWidth',
                    Math.max(25, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Corner shutters</span>
              <input
                type="number"
                min="0"
                value={options.cornerShutterCount}
                onChange={(event) =>
                  update(
                    'cornerShutterCount',
                    Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Shutter rows</span>
              <input
                type="number"
                min="1"
                value={options.shutterRowCount}
                onChange={(event) =>
                  update(
                    'shutterRowCount',
                    Math.max(1, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Top extension depth (mm)</span>
              <input
                type="number"
                min="0"
                value={options.topExtensionDepth}
                onChange={(event) =>
                  update(
                    'topExtensionDepth',
                    Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Frame patta width (mm)</span>
              <input
                type="number"
                min="1"
                value={options.framePattaWidth}
                onChange={(event) =>
                  update(
                    'framePattaWidth',
                    Math.max(1, Number(event.target.value)),
                  )
                }
              />
            </label>
          </div>
        </section>

        <section className="interior-cutlist-card interior-cutlist-settings-card">
          <div className="interior-cutlist-card-heading">
            <span>02</span>
            <div>
              <h2>Door systems &amp; labels</h2>
              <p>
                Set hinged or sliding shutter production rules and thermal label
                size.
              </p>
            </div>
          </div>
          <div className="interior-cutlist-settings-grid">
            <label className="boq-stage-field">
              <span>Door system</span>
              <select
                value={options.doorStyle}
                onChange={(event) =>
                  update(
                    'doorStyle',
                    event.target.value as CutlistBuildOptions['doorStyle'],
                  )
                }
              >
                <option value="hinged">Hinged shutters</option>
                <option value="sliding">Sliding shutters</option>
              </select>
            </label>
            <label className="boq-stage-field">
              <span>Hinged doors</span>
              <input
                type="number"
                min="1"
                value={options.doorCount}
                onChange={(event) =>
                  update('doorCount', Math.max(1, Number(event.target.value)))
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Sliding doors</span>
              <select
                value={options.slidingDoorCount}
                onChange={(event) =>
                  update(
                    'slidingDoorCount',
                    Number(event.target.value) as 2 | 3,
                  )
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
                value={options.slidingDoorOverlap}
                onChange={(event) =>
                  update(
                    'slidingDoorOverlap',
                    Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Sliding height deduction (mm)</span>
              <input
                type="number"
                min="0"
                value={options.slidingDoorHeightDeduction}
                onChange={(event) =>
                  update(
                    'slidingDoorHeightDeduction',
                    Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Shutter inner laminate</span>
              <select
                value={options.shutterLaminateIn}
                onChange={(event) =>
                  update('shutterLaminateIn', event.target.value)
                }
              >
                {options.laminateLibrary.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label className="boq-stage-field">
              <span>Shutter outer laminate</span>
              <select
                value={options.shutterLaminateOut}
                onChange={(event) =>
                  update('shutterLaminateOut', event.target.value)
                }
              >
                {options.laminateLibrary.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label className="boq-stage-field">
              <span>Shutter laminate thickness (mm)</span>
              <input
                type="number"
                min="0"
                value={options.shutterLaminateThickness}
                onChange={(event) =>
                  update(
                    'shutterLaminateThickness',
                    Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Shutter edge thickness (mm)</span>
              <input
                type="number"
                min="0"
                value={options.shutterEdgeBandThickness}
                onChange={(event) =>
                  update(
                    'shutterEdgeBandThickness',
                    Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Shutter side finish</span>
              <select
                value={options.shutterSide}
                onChange={(event) =>
                  update(
                    'shutterSide',
                    event.target.value as CutlistBuildOptions['shutterSide'],
                  )
                }
              >
                <option value="none">Carcass finish</option>
                <option value="both">Both side panels</option>
                <option value="left">Left side only</option>
                <option value="right">Right side only</option>
              </select>
            </label>
            <label className="boq-stage-field">
              <span>Label width (mm)</span>
              <input
                type="number"
                min="30"
                value={options.labelWidthMm}
                onChange={(event) =>
                  update(
                    'labelWidthMm',
                    Math.max(30, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Label height (mm)</span>
              <input
                type="number"
                min="15"
                value={options.labelHeightMm}
                onChange={(event) =>
                  update(
                    'labelHeightMm',
                    Math.max(15, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Shutter edge material</span>
              <input
                value={options.shutterEdgeBandMaterial}
                onChange={(event) =>
                  update('shutterEdgeBandMaterial', event.target.value)
                }
                placeholder="SHUTTER EDGE BAND 2"
              />
            </label>
            <label className="interior-cutlist-rotation-toggle">
              <input
                type="checkbox"
                checked={options.shutterFinishSeparate}
                onChange={(event) =>
                  update('shutterFinishSeparate', event.target.checked)
                }
              />
              <span>
                <strong>Use separate shutter finish</strong>
                <small>
                  Use shutter laminate and edge settings for shutters, fillers
                  and visible accessories.
                </small>
              </span>
            </label>
            <label className="boq-stage-field">
              <span>Laminate application</span>
              <select
                value={options.laminateApplication}
                onChange={(event) =>
                  update(
                    'laminateApplication',
                    event.target
                      .value as CutlistBuildOptions['laminateApplication'],
                  )
                }
              >
                <option value="pre-cut">Paste board first, then cut</option>
                <option value="post-cut">Cut first, then paste</option>
              </select>
            </label>
            <label className="interior-cutlist-rotation-toggle">
              <input
                type="checkbox"
                checked={options.matchLaminateSides}
                onChange={(event) =>
                  update('matchLaminateSides', event.target.checked)
                }
              />
              <span>
                <strong>Match both-side colour</strong>
                <small>
                  Keep colour and thickness identical on both faces.
                </small>
              </span>
            </label>
          </div>
        </section>

        <section className="interior-cutlist-card interior-cutlist-settings-card">
          <div className="interior-cutlist-card-heading">
            <span>03</span>
            <div>
              <h2>Materials &amp; board optimization</h2>
              <p>
                Set the default factory material, grain and nesting allowances.
              </p>
            </div>
          </div>
          <div className="interior-cutlist-settings-grid">
            <label className="boq-stage-field">
              <span>Plywood thickness (mm)</span>
              <input
                type="number"
                min="1"
                value={options.plyThickness}
                onChange={(event) =>
                  update(
                    'plyThickness',
                    Math.max(1, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Backing thickness (mm)</span>
              <input
                type="number"
                min="1"
                value={options.backPanelThickness}
                onChange={(event) =>
                  update(
                    'backPanelThickness',
                    Math.max(1, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Carcass board / material</span>
              <input
                value={options.carcassMaterial}
                onChange={(event) =>
                  update('carcassMaterial', event.target.value)
                }
                placeholder="16MM - HDHMR"
              />
            </label>
            <label className="boq-stage-field">
              <span>Back panel material</span>
              <input
                value={options.backingMaterial}
                onChange={(event) =>
                  update('backingMaterial', event.target.value)
                }
                placeholder="9MM - HDHMR"
              />
            </label>
            <label className="boq-stage-field">
              <span>Inner laminate</span>
              <select
                value={options.innerLaminate}
                onChange={(event) =>
                  update('innerLaminate', event.target.value)
                }
              >
                {options.laminateLibrary.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label className="boq-stage-field">
              <span>Outer laminate</span>
              <select
                value={options.outerLaminate}
                onChange={(event) =>
                  update('outerLaminate', event.target.value)
                }
              >
                {options.laminateLibrary.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label className="boq-stage-field">
              <span>Inner laminate thickness (mm)</span>
              <input
                type="number"
                min="0"
                value={options.innerLaminateThickness}
                onChange={(event) =>
                  update(
                    'innerLaminateThickness',
                    Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Outer laminate thickness (mm)</span>
              <input
                type="number"
                min="0"
                value={options.outerLaminateThickness}
                onChange={(event) =>
                  update(
                    'outerLaminateThickness',
                    Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Grain direction</span>
              <select
                value={options.grain}
                onChange={(event) =>
                  update(
                    'grain',
                    event.target.value as CutlistBuildOptions['grain'],
                  )
                }
              >
                <option value="length">Length</option>
                <option value="width">Width</option>
                <option value="free">Free / optimize rotation</option>
              </select>
            </label>
            <label className="boq-stage-field">
              <span>Trim allowance (mm)</span>
              <input
                type="number"
                min="0"
                value={options.trimAllowance}
                onChange={(event) =>
                  update(
                    'trimAllowance',
                    Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Saw kerf (mm)</span>
              <input
                type="number"
                min="0"
                value={options.sawKerf}
                onChange={(event) =>
                  update('sawKerf', Math.max(0, Number(event.target.value)))
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Edge band thickness (mm)</span>
              <input
                type="number"
                min="0"
                value={options.edgeBandThickness}
                onChange={(event) =>
                  update(
                    'edgeBandThickness',
                    Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Edge banding sides</span>
              <select
                value={options.edgeBandingPreset}
                onChange={(event) =>
                  update(
                    'edgeBandingPreset',
                    event.target
                      .value as CutlistBuildOptions['edgeBandingPreset'],
                  )
                }
              >
                <option value="all">L1/L2/W1/W2</option>
                <option value="lengths">L1/L2 only</option>
                <option value="widths">W1/W2 only</option>
                <option value="none">None</option>
              </select>
            </label>
            <label className="boq-stage-field">
              <span>Edge band material</span>
              <input
                value={options.edgeBandingMaterial}
                onChange={(event) =>
                  update('edgeBandingMaterial', event.target.value)
                }
                placeholder="CARCASS EDGE BAND 0.8"
              />
            </label>
            <label className="boq-stage-field">
              <span>Groove preset</span>
              <select
                value={options.groovePreset}
                onChange={(event) =>
                  update(
                    'groovePreset',
                    event.target.value as CutlistBuildOptions['groovePreset'],
                  )
                }
              >
                <option value="none">None</option>
                <option value="groove">Groove</option>
                <option value="groove-2side">Groove · 2 sides</option>
                <option value="half-groove">Half groove</option>
                <option value="groove-side">Groove · side</option>
              </select>
            </label>
            <label className="boq-stage-field">
              <span>Groove depth (mm)</span>
              <input
                type="number"
                min="0"
                value={options.grooveDepth}
                onChange={(event) =>
                  update('grooveDepth', Math.max(0, Number(event.target.value)))
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Groove width (mm)</span>
              <input
                type="number"
                min="0"
                value={options.grooveWidth}
                onChange={(event) =>
                  update('grooveWidth', Math.max(0, Number(event.target.value)))
                }
              />
            </label>
            <label className="boq-stage-field">
              <span>Groove offset (mm)</span>
              <input
                type="number"
                min="0"
                value={options.grooveOffset}
                onChange={(event) =>
                  update(
                    'grooveOffset',
                    Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>
          </div>
          <div className="interior-cutlist-settings-inline">
            <input
              value={newLaminate}
              placeholder="Add laminate colour / code"
              onChange={(event) => setNewLaminate(event.target.value)}
            />
            <button
              className="boq-stage-outline"
              type="button"
              onClick={() => {
                const value = newLaminate.trim();
                if (value) {
                  update(
                    'laminateLibrary',
                    Array.from(new Set([...options.laminateLibrary, value])),
                  );
                  setNewLaminate('');
                }
              }}
            >
              + Add laminate
            </button>
          </div>
        </section>

        <section
          className="interior-cutlist-card interior-cutlist-settings-card"
          id="panel-deductions"
        >
          <div className="interior-cutlist-card-heading">
            <span>04</span>
            <div>
              <h2>Panel deductions</h2>
              <p>
                Choose a generated panel to set an exact deduction. Wardrobe
                panels are listed individually, including each shutter. Saved
                family rules remain available separately.
              </p>
            </div>
          </div>
          <div className="interior-cutlist-settings-grid">
            <label className="boq-stage-field">
              <span>Unit</span>
              <select
                value={itemKey}
                onChange={(event) => {
                  const item = event.currentTarget.value as CutlistItemKey;
                  setItemKey(item);
                  setPanelCode(`${prefixForItem(item)}-LV`);
                }}
              >
                {CUTLIST_ITEMS.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="boq-stage-field">
              <span>Panel (exact deduction)</span>
              <select
                value={panelCode}
                onChange={(event) => setPanelCode(event.currentTarget.value)}
              >
                <optgroup label="Generated panels">
                  {generatedPanelOptions.map(({ code, label }) => (
                    <option key={code} value={code}>
                      {label} · {code}
                    </option>
                  ))}
                </optgroup>
                {savedExactPanelOptions.length > 0 && (
                  <optgroup label="Saved exact rules">
                    {savedExactPanelOptions.map(({ code, label }) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Optional panel family rules">
                  {familyPanelOptions.map(({ code, label }) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
          </div>
          <div className="interior-cutlist-clearance-list">
            {rules.map((rule, index) => (
              <div className="interior-cutlist-clearance-row" key={index}>
                <label className="boq-stage-field">
                  <span>Deduction name</span>
                  <input
                    value={rule.name}
                    onChange={(event) =>
                      setRules(
                        rules.map((row, i) =>
                          i === index
                            ? { ...row, name: event.currentTarget.value }
                            : row,
                        ),
                      )
                    }
                  />
                </label>
                {CLEARANCE_FIELDS.map(([field, label]) => (
                  <label className="boq-stage-field" key={field}>
                    <span>{label}</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={rule[field]}
                      onChange={(event) =>
                        setRules(
                          rules.map((row, i) =>
                            i === index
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
                  className="boq-stage-outline"
                  type="button"
                  onClick={() => setRules(rules.filter((_, i) => i !== index))}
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
              aria-label="Clearance name"
            />
            {CLEARANCE_FIELDS.map(([field, label]) => (
              <label className="boq-stage-field" key={field}>
                <span>{label}</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={clearanceDraft[field]}
                  onChange={(event) =>
                    setClearanceDraft((current) => ({
                      ...current,
                      [field]: Math.max(0, Number(event.target.value)),
                    }))
                  }
                />
              </label>
            ))}
            <button
              className="boq-stage-outline"
              type="button"
              onClick={addClearance}
              disabled={!codeValid || rules.length >= 100}
            >
              + Add clearance
            </button>
          </div>
        </section>

        <section className="interior-cutlist-card interior-cutlist-settings-card">
          <div className="interior-cutlist-card-heading">
            <span>05</span>
            <div>
              <h2>Drawers, shelves &amp; accessories</h2>
              <p>Set the repeated factory parts used by each cabinet entry.</p>
            </div>
          </div>
          <div className="interior-cutlist-settings-grid">
            {(
              [
                ['fullFixedShelfCount', 'Full fixed shelves'],
                ['fullLooseShelfCount', 'Full loose shelves'],
                ['halfFixedShelfCount', 'Half fixed shelves'],
                ['halfLooseShelfCount', 'Half loose shelves'],
                ['fullDrawerCount', 'Full drawers'],
                ['halfDrawerCount', 'Half drawers'],
                ['drawerDummyCount', 'Drawer dummy / false fronts'],
                ['drawerDummyHeight', 'Drawer dummy height (mm)'],
                ['drawerHeight', 'Drawer height (mm)'],
                ['drawerRunnerClearance', 'Runner clearance (mm)'],
                ['drawerWidthClearance', 'Drawer width clearance (mm)'],
                ['drawerBottomThickness', 'Drawer bottom thickness (mm)'],
                ['backPanelThickness', 'Back panel thickness (mm)'],
                ['skirtingHeight', 'Skirting height (mm)'],
                ['skirtingLength', 'Skirting length (mm)'],
                ['fillerHeight', 'Filler height (mm)'],
                ['fillerWidth', 'Filler width (mm)'],
                ['fillerQuantity', 'Filler quantity'],
                ['centerVerticalCount', 'Centre vertical panels (CV)'],
                ['platformDividerCount', 'Platform dividers'],
                ['glassShelfCount', 'Glass shelves'],
                ['tieCount', 'Tie / rail panels'],
                ['tieHeight', 'Tie / rail height (mm)'],
                ['pattiCount', 'Patti / loft rails'],
                ['pattiLength', 'Patti length (mm)'],
                ['pattiHeight', 'Patti height (mm)'],
                ['slidingDummyCount', 'Sliding dummy / track rails'],
                ['slidingDummyLength', 'Sliding dummy length (mm)'],
                ['slidingDummyWidth', 'Sliding dummy width (mm)'],
              ] as const
            ).map(([key, label]) => (
              <label className="boq-stage-field" key={key}>
                <span>{label}</span>
                <input
                  type="number"
                  min="0"
                  value={options[key]}
                  onChange={(event) =>
                    update(key, Math.max(0, Number(event.target.value)))
                  }
                />
              </label>
            ))}
            <label className="boq-stage-field">
              <span>Construction</span>
              <select
                value={options.construction}
                onChange={(event) =>
                  update(
                    'construction',
                    event.target.value as CutlistBuildOptions['construction'],
                  )
                }
              >
                <option value="box">Box work</option>
                <option value="frame">Frame work</option>
              </select>
            </label>
            <label className="boq-stage-field">
              <span>Hardware preset</span>
              <select
                value={options.hardware}
                onChange={(event) => update('hardware', event.target.value)}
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
                value={options.finish}
                onChange={(event) => update('finish', event.target.value)}
              >
                <option>Laminate</option>
                <option>Acrylic</option>
                <option>PU</option>
                <option>Veneer</option>
              </select>
            </label>
            <label className="boq-stage-field">
              <span>Skirting type</span>
              <select
                value={options.skirtingType}
                onChange={(event) =>
                  update(
                    'skirtingType',
                    event.target.value as CutlistBuildOptions['skirtingType'],
                  )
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
                value={options.fillerType}
                onChange={(event) =>
                  update(
                    'fillerType',
                    event.target.value as CutlistBuildOptions['fillerType'],
                  )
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
                value={options.shelfVerticalHeights.join(', ')}
                onChange={(event) =>
                  update(
                    'shelfVerticalHeights',
                    event.target.value
                      .split(',')
                      .map((value) => Number(value.trim()))
                      .filter((value) => value > 0),
                  )
                }
                placeholder="900, 1200"
              />
            </label>
          </div>
        </section>

        <section className="interior-cutlist-card interior-cutlist-settings-card">
          <div className="interior-cutlist-card-heading">
            <span>06</span>
            <div>
              <h2>Holes &amp; machining</h2>
              <p>
                Match the drilling and routing schedule to the workshop hardware
                templates.
              </p>
            </div>
          </div>
          <label className="interior-cutlist-rotation-toggle">
            <input
              type="checkbox"
              checked={options.includeMachining}
              onChange={(event) =>
                update('includeMachining', event.currentTarget.checked)
              }
            />
            <span>
              Generate draft machining from workshop settings
              <small>
                Applies to new panels. Review the draft positions before using
                them for drilling or routing.
              </small>
            </span>
          </label>
          <div className="interior-cutlist-settings-grid">
            {(
              [
                ['minifixCamDiameter', 'Minifix cam diameter (mm)'],
                ['minifixCamDepth', 'Minifix cam depth (mm)'],
                [
                  'minifixCamEndOffset',
                  'Minifix cam offset from panel end (mm)',
                ],
                [
                  'minifixCamSideOffset',
                  'Minifix cam offset from panel side (mm)',
                ],
                ['minifixConnectorDiameter', 'Minifix connector diameter (mm)'],
                ['minifixConnectorDepth', 'Minifix connector depth (mm)'],
                ['hingeCupDiameter', 'Hinge cup diameter (mm)'],
                ['hingeCupDepth', 'Hinge cup depth (mm)'],
                ['shelfPinDiameter', 'Shelf pin diameter (mm)'],
                ['shelfPinDepth', 'Shelf pin depth (mm)'],
                ['holeEdgeOffset', 'Hole edge offset (mm)'],
                ['system32Pitch', 'Shelf system pitch (mm)'],
              ] as const
            ).map(([key, label]) => (
              <label className="boq-stage-field" key={key}>
                <span>{label}</span>
                <input
                  type="number"
                  min="0"
                  value={options[key]}
                  onChange={(event) =>
                    update(key, Math.max(0, Number(event.target.value)))
                  }
                />
              </label>
            ))}
          </div>
        </section>
      </fieldset>
    </main>
  );
}
