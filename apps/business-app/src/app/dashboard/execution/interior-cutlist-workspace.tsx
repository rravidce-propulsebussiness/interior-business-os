'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  CUTLIST_ITEMS,
  cutlistPanels,
  DEFAULT_CUTLIST_OPTIONS,
  type CutlistItemKey,
  type CutlistPanel,
  type CutlistBuildOptions,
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

const STORAGE_KEY = 'business-os-interior-cutlist-v1';

export function InteriorCutlistWorkspace({
  canCreate,
}: {
  canCreate: boolean;
}) {
  const [projectName, setProjectName] = useState('Interior project');
  const [itemKey, setItemKey] = useState<CutlistItemKey>('wardrobe');
  const [width, setWidth] = useState(1200);
  const [height, setHeight] = useState(2100);
  const [depth, setDepth] = useState(600);
  const [cabinetCount, setCabinetCount] = useState(1);
  const [buildOptions, setBuildOptions] = useState<CutlistBuildOptions>(
    DEFAULT_CUTLIST_OPTIONS,
  );
  const [panels, setPanels] = useState<CutlistPanel[]>([]);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [boardKey, setBoardKey] = useState('2440x1220');
  const [allowRotation, setAllowRotation] = useState(true);
  const [labelPrintMode, setLabelPrintMode] = useState(false);
  const item = useMemo(
    () =>
      CUTLIST_ITEMS.find((entry) => entry.key === itemKey) ?? CUTLIST_ITEMS[0]!,
    [itemKey],
  );
  const board =
    BOARD_SIZES.find((entry) => entry.key === boardKey) ?? BOARD_SIZES[0]!;
  const layout = useMemo(
    () => optimizeBoardLayout(panels, board, 10, 3, allowRotation),
    [allowRotation, board, panels],
  );
  const factoryLabels = useMemo(() => buildFactoryLabels(layout), [layout]);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') as {
        projectName?: string;
        panels?: CutlistPanel[];
      } | null;
      if (saved?.projectName) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- Hydrate the browser-only draft after SSR.
        setProjectName(saved.projectName);
      }
      if (Array.isArray(saved?.panels)) {
        setPanels(saved.panels);
      }
    } catch {
      // A corrupt browser draft should not block the cutlist.
    } finally {
      setDraftLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!draftLoaded) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ projectName, panels }));
  }, [draftLoaded, projectName, panels]);

  const chooseItem = (key: CutlistItemKey) => {
    const next = CUTLIST_ITEMS.find((entry) => entry.key === key)!;
    setItemKey(key);
    setWidth(next.defaults.width);
    setHeight(next.defaults.height);
    setDepth(next.defaults.depth);
  };
  const addItem = () => {
    if (!canCreate || width <= 0 || height <= 0 || depth <= 0) return;
    setPanels((current) => [
      ...current,
      ...cutlistPanels(item, { width, height, depth }, cabinetCount, buildOptions),
    ]);
  };
  const totalPanels = panels.reduce((sum, row) => sum + row.quantity, 0);
  const manufacturingSummary = useMemo(() => {
    const hardware = new Map<string, HardwareInstruction>();
    const machining = new Map<string, MachiningOperation & { quantity: number }>();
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

  return (
    <main
      className={`erp-page interior-cutlist-page${
        labelPrintMode ? ' interior-cutlist-print-labels' : ''
      }`}
    >
      <header className="interior-cutlist-hero">
        <div>
          <p className="boq-register-eyebrow">
            BOQ &amp; Estimating / Interior
          </p>
          <h1>Interior Cutlist</h1>
          <p>
            Prepare cabinet panel schedules from the same Business OS workspace.
          </p>
        </div>
        <div className="interior-cutlist-actions">
          <Link className="erp-button" href="/dashboard/execution/boq">
            ← BOQ &amp; Estimating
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
            onClick={() => window.print()}
          >
            Print factory cutlist
          </button>
          <button
            className="erp-button"
            type="button"
            onClick={() => {
              setLabelPrintMode(true);
              window.addEventListener(
                'afterprint',
                () => setLabelPrintMode(false),
                { once: true },
              );
              window.print();
            }}
            disabled={!factoryLabels.length}
          >
            Print small labels
          </button>
        </div>
      </header>
      <section className="interior-cutlist-layout">
        <div className="interior-cutlist-card">
          <div className="interior-cutlist-card-heading">
            <span>01</span>
            <div>
              <h2>Cabinet details</h2>
              <p>Choose a unit and enter finished dimensions in millimetres.</p>
            </div>
          </div>
          <label className="boq-stage-field">
            <span>Project / customer</span>
            <input
              value={projectName}
              onChange={(event) => setProjectName(event.target.value)}
            />
          </label>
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
                <option>White 280 laminate</option>
                <option>Grey laminate</option>
                <option>Oak laminate</option>
                <option>None / paint grade</option>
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
                <option>White 280 laminate</option>
                <option>Oak laminate</option>
                <option>Walnut laminate</option>
                <option>Acrylic white</option>
                <option>PU paint</option>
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
                    laminateApplication: event.target.value as 'pre-cut' | 'post-cut',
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
                          outerLaminateThickness: current.innerLaminateThickness,
                        }
                      : {}),
                  }))
                }
              />
              <span>
                <strong>Match both-side colour</strong>
                <small>Keep laminate colour and thickness identical before cutting.</small>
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
            onClick={addItem}
            disabled={!canCreate}
          >
            ＋ Add to cutlist
          </button>
        </div>
        <aside className="interior-cutlist-card interior-cutlist-summary">
          <span className="interior-cutlist-summary-number">{totalPanels}</span>
          <strong>Panels in cutlist</strong>
          <small>{panels.length} cabinet entries · saved in this browser</small>
        </aside>
      </section>
      <section className="interior-cutlist-card interior-cutlist-table-card">
        <div className="interior-cutlist-card-heading">
          <span>02</span>
          <div>
            <h2>Factory cutlist / Panel schedule</h2>
            <p>
              Review the generated cutting list before sending it to production.
            </p>
          </div>
        </div>
        {panels.length ? (
          <div className="boq-volume-scroll">
            <table className="boq-volume-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Item / panel</th>
                  <th>Length</th>
                  <th>Width</th>
                  <th>Qty</th>
                  <th>Material</th>
                  <th>Thickness</th>
                  <th>Grain</th>
                  <th>Edge banding</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {panels.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <strong>{row.code}</strong>
                    </td>
                    <td>
                      {row.item}
                      <small>{row.panel}</small>
                    </td>
                    <td>{row.length} mm</td>
                    <td>{row.width} mm</td>
                    <td>{row.quantity}</td>
                    <td>
                      {row.material}
                      <small>{row.construction} work · {row.finish}</small>
                    </td>
                    <td>
                      {row.thickness} mm
                      <small>Backing {row.backingThickness} mm</small>
                    </td>
                    <td>
                      {row.grain}
                      <small>{row.doorCount} doors</small>
                    </td>
                    <td>
                      {row.edge}
                      <small>
                        In: {row.innerLaminate} ({row.innerLaminateThickness} mm)
                        {' · '}
                        Out: {row.outerLaminate} ({row.outerLaminateThickness} mm)
                      </small>
                      <small>
                        {row.laminateApplication === 'pre-cut'
                          ? 'Pre-laminate before cutting'
                          : 'Laminate after panel cutting'}
                        {row.matchLaminateSides ? ' · Both-side colour matched' : ''}
                      </small>
                    </td>
                    <td>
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
            No panels added yet. Start with a wardrobe, kitchen base or TV unit.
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
      <section className="interior-cutlist-card interior-cutlist-table-card">
        <div className="interior-cutlist-card-heading">
          <span>03</span>
          <div>
            <h2>Hardware &amp; machining schedule</h2>
            <p>
              Minifix, hinge, shelf-pin, drawer and frame-work instructions for the workshop.
            </p>
          </div>
        </div>
        {panels.length ? (
          <div className="interior-cutlist-manufacturing-grid">
            <div>
              <h3>Hardware BOQ</h3>
              <div className="boq-volume-scroll">
                <table className="boq-volume-table">
                  <thead>
                    <tr><th>Type</th><th>Hardware</th><th>Qty</th><th>Notes</th></tr>
                  </thead>
                  <tbody>
                    {manufacturingSummary.hardware.map((entry) => (
                      <tr key={`${entry.type}-${entry.name}`}>
                        <td>{entry.type}</td>
                        <td>{entry.name}</td>
                        <td>{entry.quantity}</td>
                        <td>{entry.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div>
              <h3>Drilling / CNC operations</h3>
              <div className="boq-volume-scroll">
                <table className="boq-volume-table">
                  <thead>
                    <tr><th>Operation</th><th>Tool</th><th>Depth</th><th>Qty</th></tr>
                  </thead>
                  <tbody>
                    {manufacturingSummary.machining.map((entry) => (
                      <tr key={`${entry.operation}-${entry.diameter}-${entry.depth}`}>
                        <td>{entry.operation}<small>{entry.face} face</small></td>
                        <td>{entry.tool ?? 'Routing/drilling tool'}</td>
                        <td>{entry.depth ? `${entry.depth} mm` : '—'}</td>
                        <td>{entry.quantity}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : (
          <div className="boq-volume-empty">Add panels to generate hardware and drilling details.</div>
        )}
      </section>
      <section className="interior-cutlist-card interior-cutlist-table-card">
        <div className="interior-cutlist-card-heading">
          <span>04</span>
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
                  <strong>{entry.material} · {entry.thickness} mm</strong>
                  <span>
                    Inner: {entry.innerLaminate} ({entry.innerLaminateThickness} mm)
                  </span>
                  <span>
                    Outer: {entry.outerLaminate} ({entry.outerLaminateThickness} mm)
                  </span>
                  <span>
                    {entry.laminateApplication === 'pre-cut'
                      ? 'Paste board first, then cut'
                      : 'Cut first, then paste'}
                    {entry.matchLaminateSides ? ' · Both-side colour matched' : ''}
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
          Layout includes a 10 mm trim allowance and 3 mm saw kerf. Confirm the
          final nesting with the workshop saw/CNC operator before cutting.
        </small>
      </section>
      <section className="interior-cutlist-label-sheet" aria-label="Factory labels">
        {factoryLabels.map((label) => (
          <article className="interior-cutlist-label" key={label.id}>
            <div className="interior-cutlist-label-heading">
              <strong>{label.code}</strong>
              <span>B{label.board}</span>
            </div>
            <b>{label.panel}</b>
            <strong>{label.dimensions}</strong>
            <small>{label.material}</small>
            <small>Grain: {label.grain}</small>
            <small>
              In: {label.innerLaminate} {label.innerLaminateThickness} mm · Out:{' '}
              {label.outerLaminate} {label.outerLaminateThickness} mm
            </small>
            <em>
              {label.laminateApplication === 'post-cut'
                ? 'PASTE AFTER CUTTING'
                : 'PRE-LAMINATE BEFORE CUTTING'}
              {label.matchLaminateSides ? ' · MATCH BOTH SIDES' : ''}
            </em>
          </article>
        ))}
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
