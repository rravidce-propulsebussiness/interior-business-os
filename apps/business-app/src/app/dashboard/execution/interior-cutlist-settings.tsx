'use client';

import Link from 'next/link';
import { useState } from 'react';
import { saveInteriorDefaults } from './cutlist/actions';
import {
  DEFAULT_CUTLIST_OPTIONS,
  resolveCutlistOptions,
  type CutlistBuildOptions,
  type EdgeBandSide,
} from './interior-cutlist';

const EDGE_SIDES: EdgeBandSide[] = ['L1', 'L2', 'W1', 'W2'];
const EDGE_SIDE_LABELS: Record<EdgeBandSide, string> = {
  L1: 'L1 · front long edge',
  L2: 'L2 · rear long edge',
  W1: 'W1 · left short edge',
  W2: 'W2 · right short edge',
};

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
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');

  const update = <K extends keyof CutlistBuildOptions>(
    key: K,
    value: CutlistBuildOptions[K],
  ) => {
    setOptions((current) => ({ ...current, [key]: value }));
    setSaved(false);
    setMessage('');
  };
  const laminates = Array.from(
    new Set(
      [
        ...options.laminateLibrary,
        options.innerLaminate,
        options.outerLaminate,
      ].filter(Boolean),
    ),
  );
  const addLaminate = () => {
    const value = newLaminate.trim();
    if (!value || options.laminateLibrary.includes(value)) return;
    update('laminateLibrary', [...options.laminateLibrary, value]);
    setNewLaminate('');
  };
  const removeLaminate = (value: string) => {
    const library = options.laminateLibrary.filter((item) => item !== value);
    setOptions((current) => ({
      ...current,
      laminateLibrary: library,
      innerLaminate:
        current.innerLaminate === value
          ? (library[0] ?? '')
          : current.innerLaminate,
      outerLaminate:
        current.outerLaminate === value
          ? (library[0] ?? '')
          : current.outerLaminate,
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

  return (
    <main className="erp-page interior-cutlist-page interior-cutlist-settings-page">
      <header className="interior-cutlist-hero">
        <div className="interior-cutlist-hero-copy">
          <h1>Cutlist Settings</h1>
          <p>
            Manage laminate colours, board thickness and edge-band defaults.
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
        <strong>Panel-specific work happens with the unit.</strong>
        <span>
          Choose a unit, generate its panels, then select a panel to set
          clearances, edge bands, grooves and hole positions.
        </span>
      </div>

      <section className="interior-cutlist-card interior-cutlist-settings-card">
        <div className="interior-cutlist-card-heading">
          <span>01</span>
          <div>
            <h2>Laminate colours &amp; thickness</h2>
            <p>
              Add the finishes available to the workshop and choose default
              faces.
            </p>
          </div>
        </div>
        <div className="interior-cutlist-settings-grid">
          <label className="boq-stage-field">
            <span>Default inner laminate</span>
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
          <label className="interior-cutlist-rotation-toggle">
            <input
              type="checkbox"
              checked={options.matchLaminateSides}
              disabled={!canEdit}
              onChange={(event) =>
                update('matchLaminateSides', event.currentTarget.checked)
              }
            />
            <span>Match both-side laminate colour and thickness</span>
          </label>
        </div>

        <div className="interior-cutlist-settings-subsection">
          <h3>Laminate colour library</h3>
          <div className="interior-cutlist-settings-laminate-library">
            {options.laminateLibrary.map((value) => (
              <span
                className="interior-cutlist-settings-laminate-chip"
                key={value}
              >
                {value}
                <button
                  type="button"
                  aria-label={'Remove ' + value}
                  disabled={!canEdit}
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
        </div>
      </section>

      <section className="interior-cutlist-card interior-cutlist-settings-card">
        <div className="interior-cutlist-card-heading">
          <span>02</span>
          <div>
            <h2>Board thickness</h2>
            <p>Set the default carcass and back-panel board specifications.</p>
          </div>
        </div>
        <div className="interior-cutlist-settings-grid">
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
            <span>Backing thickness (mm)</span>
            <input
              type="number"
              min="1"
              max="100"
              step="0.1"
              value={options.backingThickness}
              disabled={!canEdit}
              onChange={(event) =>
                update(
                  'backingThickness',
                  Math.max(1, Number(event.currentTarget.value)),
                )
              }
            />
          </label>
          <label className="boq-stage-field">
            <span>Back panel thickness (mm)</span>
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
            <span>Carcass board / material</span>
            <input
              value={options.carcassMaterial}
              disabled={!canEdit}
              onChange={(event) =>
                update('carcassMaterial', event.currentTarget.value)
              }
            />
          </label>
          <label className="boq-stage-field">
            <span>Back panel material</span>
            <input
              value={options.backingMaterial}
              disabled={!canEdit}
              onChange={(event) =>
                update('backingMaterial', event.currentTarget.value)
              }
            />
          </label>
        </div>
      </section>

      <section className="interior-cutlist-card interior-cutlist-settings-card">
        <div className="interior-cutlist-card-heading">
          <span>03</span>
          <div>
            <h2>Edge-band details</h2>
            <p>
              Set workshop defaults; fine-tune each panel side after generating
              the unit.
            </p>
          </div>
        </div>
        <div className="interior-cutlist-settings-grid">
          <label className="boq-stage-field">
            <span>Default edge-band material / code</span>
            <input
              value={options.edgeBandingMaterial}
              disabled={!canEdit}
              onChange={(event) =>
                update('edgeBandingMaterial', event.currentTarget.value)
              }
            />
          </label>
          <label className="boq-stage-field">
            <span>Default edge-band thickness (mm)</span>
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
            <span>Default edge-band sides</span>
            <select
              value={options.edgeBandingPreset}
              disabled={!canEdit}
              onChange={(event) =>
                update(
                  'edgeBandingPreset',
                  event.currentTarget
                    .value as CutlistBuildOptions['edgeBandingPreset'],
                )
              }
            >
              <option value="all">All four sides</option>
              <option value="lengths">Long sides (L1/L2)</option>
              <option value="widths">Short sides (W1/W2)</option>
              <option value="none">No edge band</option>
            </select>
          </label>
          <label className="interior-cutlist-rotation-toggle">
            <input
              type="checkbox"
              checked={options.edgeBandThicknessAffectsCutSize}
              disabled={!canEdit}
              onChange={(event) =>
                update(
                  'edgeBandThicknessAffectsCutSize',
                  event.currentTarget.checked,
                )
              }
            />
            <span>Include edge-band thickness in panel cut dimensions</span>
          </label>
        </div>
        <div className="interior-cutlist-settings-subsection">
          <h3>Default material by side</h3>
          <p>L1/L2 run along panel length. W1/W2 run along panel width.</p>
          {EDGE_SIDES.map((side) => (
            <label
              className="boq-stage-field interior-cutlist-settings-side"
              key={side}
            >
              <span>{EDGE_SIDE_LABELS[side]} · material / colour code</span>
              <input
                value={options.edgeBandingSideMaterials[side]}
                disabled={!canEdit}
                onChange={(event) =>
                  update('edgeBandingSideMaterials', {
                    ...options.edgeBandingSideMaterials,
                    [side]: event.currentTarget.value,
                  })
                }
              />
            </label>
          ))}
        </div>
      </section>
    </main>
  );
}
