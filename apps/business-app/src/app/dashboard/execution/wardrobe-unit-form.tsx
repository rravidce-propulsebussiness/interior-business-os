'use client';

import { useState, type ReactNode } from 'react';
import type {
  CutlistBuildOptions,
  CutlistItem,
  CutlistPanel,
} from './interior-cutlist';
import {
  generateWardrobePanels,
  wardrobeDefaults,
  type WardrobeEntry,
  type WardrobeFiller,
  type WardrobeShelf,
} from './wardrobe-cutlist';

const shelfTypes = { none: 'None', loose: 'Loose', fixed: 'Fixed' } as const;
const fillerPositions = {
  Left: 'Left',
  Right: 'Right',
  Top: 'Top',
  Centre: 'Centre',
} as const;

function NumberField({
  label,
  value,
  onChange,
  min = 1,
  max,
  step = 1,
  placeholder,
  optional = false,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  optional?: boolean;
}) {
  return (
    <label className="unit-field">
      <span>{label}</span>
      <input
        type="number"
        required={!optional}
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        value={value === 0 && (min > 0 || optional) ? '' : value}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
    </label>
  );
}

function Choice<K extends string>({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: K;
  choices: Readonly<Partial<Record<K, string>>>;
  onChange: (value: K) => void;
}) {
  return (
    <label className="unit-field">
      <span>{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value as K)}
      >
        {(Object.keys(choices) as K[]).map((key) => (
          <option key={key} value={key}>
            {choices[key]}
          </option>
        ))}
      </select>
    </label>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="unit-form-section">
      <h3>{title}</h3>
      <div>{children}</div>
    </section>
  );
}

export function WardrobeUnitForm({
  item,
  options,
  hasDraft,
  canCreate,
  onChange,
  onGenerate,
}: {
  item: CutlistItem;
  options: CutlistBuildOptions;
  hasDraft: boolean;
  canCreate: boolean;
  onChange: () => void;
  onGenerate: (panels: CutlistPanel[]) => void;
}) {
  const [entry, setEntry] = useState(() => wardrobeDefaults(item, options));
  const [shelfType, setShelfType] = useState<keyof typeof shelfTypes>('none');
  const [error, setError] = useState('');
  const update = <K extends keyof WardrobeEntry>(
    key: K,
    value: WardrobeEntry[K],
  ) => {
    setEntry((current) => ({ ...current, [key]: value }));
    setError('');
    onChange();
  };
  const newShelf = (kind: WardrobeShelf['kind']): WardrobeShelf => ({
    kind,
    bay: 'Full span',
    height: 0,
    width: 0,
    depth: 0,
  });
  const changeShelfType = (kind: keyof typeof shelfTypes) => {
    setShelfType(kind);
    if (kind === 'none') update('shelves', []);
    else if (!entry.shelves.length) update('shelves', [newShelf(kind)]);
    else if (entry.shelves.length === 1)
      update('shelves', [{ ...entry.shelves[0]!, kind }]);
  };
  const editShelf = (index: number, patch: Partial<WardrobeShelf>) =>
    update(
      'shelves',
      entry.shelves.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  const newFiller = (position: WardrobeFiller['position']): WardrobeFiller => ({
    position,
    height: position === 'Top' ? 0 : entry.height,
    width: position === 'Top' ? entry.width : 0,
    quantity: 1,
  });
  const editFiller = (index: number, patch: Partial<WardrobeFiller>) =>
    update(
      'fillers',
      entry.fillers.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  const changeFillerPosition = (
    index: number,
    position: WardrobeFiller['position'] | 'none',
  ) => {
    if (position === 'none')
      update(
        'fillers',
        entry.fillers.filter((_, i) => i !== index),
      );
    else if (!entry.fillers.length) update('fillers', [newFiller(position)]);
    else editFiller(index, newFiller(position));
  };
  const number = (
    label: string,
    key: {
      [K in keyof WardrobeEntry]: WardrobeEntry[K] extends number ? K : never;
    }[keyof WardrobeEntry],
    props?: {
      min?: number;
      max?: number;
      step?: number;
      placeholder?: string;
      optional?: boolean;
    },
  ) => (
    <NumberField
      label={label}
      value={entry[key]}
      onChange={(value) => update(key, value)}
      {...props}
    />
  );
  const finishes = Array.from(
    new Set([
      ...options.laminateLibrary,
      entry.inner,
      entry.outer,
      entry.shutterInner,
      entry.shutterOuter,
    ]),
  );
  const laminate = (
    label: string,
    key: 'inner' | 'outer' | 'shutterInner' | 'shutterOuter',
  ) => (
    <select
      aria-label={label}
      value={entry[key]}
      onChange={(event) => update(key, event.currentTarget.value)}
    >
      {finishes.map((finish) => (
        <option key={finish}>{finish}</option>
      ))}
    </select>
  );
  const sheetThickness = (
    label: string,
    key: 'ply' | 'backing',
    sizes: number[],
  ) => (
    <label className="unit-field">
      <span>{label}</span>
      <select
        value={entry[key]}
        onChange={(event) => update(key, Number(event.currentTarget.value))}
      >
        {Array.from(new Set([...sizes, entry[key]]))
          .sort((a, b) => a - b)
          .map((size) => (
            <option key={size} value={size}>
              {size} mm
            </option>
          ))}
      </select>
    </label>
  );
  const corner = entry.shape === 'corner';
  return (
    <form
      className="wardrobe-unit-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canCreate) return;
        const draft = generateWardrobePanels(item, entry, options);
        const invalid = draft.find(
          (panel) => panel.length <= 0 || panel.width <= 0,
        );
        if (invalid) {
          setError(
            `${invalid.panel} has no cutting size. Check the cabinet dimensions and factory deductions.`,
          );
          return;
        }
        setError('');
        onGenerate(draft);
      }}
    >
      <Section title="Dimensions">
        <div className="unit-grid unit-grid-four">
          {number('Length (mm)', 'width', { min: 2 * entry.ply + 1 })}
          {number('Height (mm)', 'height')}
          {number('Depth (mm)', 'depth', {
            min: options.deductions.carcassDepthDeduction + 1,
          })}
          {number('Qty', 'quantity')}
        </div>
        <div className="unit-grid unit-grid-four unit-row-gap">
          <Choice
            label="Cabinet shape"
            value={entry.shape}
            choices={{ straight: 'Straight', corner: 'L-shaped corner' }}
            onChange={(value) => {
              update('shape', value);
              if (value === 'corner') update('opening', 'hinged');
            }}
          />
        </div>
        {corner && (
          <div className="unit-grid unit-grid-four unit-row-gap">
            {number('Left run (mm)', 'cornerLeftWidth', {
              min: 100,
              optional: true,
              placeholder: 'Half unit length',
            })}
            {number('Right run (mm)', 'cornerRightWidth', {
              min: 100,
              optional: true,
              placeholder: 'Half unit length',
            })}
            {number('Return depth (mm)', 'cornerReturnDepth', {
              min: 100,
              optional: true,
              placeholder: 'Use unit depth',
            })}
            {number('Post width (mm)', 'cornerPostWidth', { min: 25 })}
          </div>
        )}
      </Section>
      <Section title="Doors">
        <div className="unit-grid unit-grid-three">
          <Choice
            label="Opening"
            value={entry.opening}
            choices={
              corner
                ? { hinged: 'Hinged' }
                : { hinged: 'Hinged', sliding: 'Sliding' }
            }
            onChange={(value) => {
              update('opening', value);
              if (value === 'sliding' && entry.doors !== 3) update('doors', 2);
            }}
          />
          <Choice
            label="Door type"
            value={entry.doorType}
            choices={{ Laminate: 'Laminate', Glass: 'Glass', PU: 'PU' }}
            onChange={(value) => update('doorType', value)}
          />
          {entry.opening === 'sliding' ? (
            <Choice
              label="Doors"
              value={entry.doors === 3 ? '3' : '2'}
              choices={{ '2': '2', '3': '3' }}
              onChange={(value) => update('doors', Number(value))}
            />
          ) : (
            number('Doors', 'doors', { max: corner ? 2 : 12 })
          )}
          {entry.doorType === 'Glass' &&
            number('Glass thickness (mm)', 'glassThickness', { step: 0.1 })}
        </div>
      </Section>
      <Section title="Carcass & shutters">
        <table className="unit-materials">
          <thead>
            <tr>
              <th scope="col">Part</th>
              <th scope="col">Inner laminate</th>
              <th scope="col">Outer laminate</th>
              <th scope="col">Edge (mm)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Carcass</th>
              <td>{laminate('Carcass inner laminate', 'inner')}</td>
              <td>{laminate('Carcass outer laminate', 'outer')}</td>
              <td>
                <input
                  aria-label="Carcass edge thickness"
                  type="number"
                  required
                  min="0"
                  max="5"
                  step="0.1"
                  value={entry.carcassEdge}
                  onChange={(event) =>
                    update('carcassEdge', Number(event.currentTarget.value))
                  }
                />
              </td>
            </tr>
            {entry.doorType === 'Laminate' && (
              <tr>
                <th scope="row">Shutters</th>
                <td>{laminate('Shutter inner laminate', 'shutterInner')}</td>
                <td>{laminate('Shutter outer laminate', 'shutterOuter')}</td>
                <td>
                  <input
                    aria-label="Shutter edge thickness"
                    type="number"
                    required
                    min="0"
                    max="5"
                    step="0.1"
                    value={entry.shutterEdge}
                    onChange={(event) =>
                      update('shutterEdge', Number(event.currentTarget.value))
                    }
                  />
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="unit-grid unit-grid-three unit-row-gap">
          {sheetThickness('Ply', 'ply', [12, 15, 16, 18, 19, 25])}
          {sheetThickness('Back', 'backing', [4, 6, 8, 9, 12, 18])}
          <Choice
            label="Panel fit"
            value={entry.fit}
            choices={{
              'inner-to-inner': 'Inner to inner',
              'outer-to-outer': 'Outer to outer',
            }}
            onChange={(value) => update('fit', value)}
          />
        </div>
      </Section>
      <Section title="Shelves">
        <div className="unit-grid unit-grid-three">
          <Choice
            label="Shelf type"
            value={shelfType}
            choices={shelfTypes}
            onChange={changeShelfType}
          />
        </div>
        {entry.shelves.map((shelf, index) => (
          <div
            className="unit-grid unit-accessory-row unit-row-gap"
            key={index}
          >
            <Choice
              label={`Shelf ${index + 1} type`}
              value={shelf.kind}
              choices={{ loose: 'Loose', fixed: 'Fixed' }}
              onChange={(kind) => editShelf(index, { kind })}
            />
            <Choice
              label="Bay"
              value={shelf.bay}
              choices={{
                'Full span': 'Full span',
                Left: 'Left',
                Right: 'Right',
                Centre: 'Centre',
              }}
              onChange={(bay) => editShelf(index, { bay })}
            />
            <NumberField
              label="Height from bottom (mm)"
              min={0}
              max={entry.height - entry.ply}
              value={shelf.height}
              onChange={(height) => editShelf(index, { height })}
            />
            <NumberField
              label="Shelf width (mm)"
              max={entry.width}
              value={shelf.width}
              onChange={(width) => editShelf(index, { width })}
            />
            <NumberField
              label="Shelf depth (mm)"
              max={
                corner
                  ? Math.max(entry.depth, entry.cornerReturnDepth)
                  : entry.depth
              }
              value={shelf.depth}
              onChange={(depth) => editShelf(index, { depth })}
            />
            <button
              type="button"
              className="boq-stage-outline unit-remove"
              aria-label={`Remove shelf ${index + 1}`}
              onClick={() => {
                if (entry.shelves.length === 1) changeShelfType('none');
                else
                  update(
                    'shelves',
                    entry.shelves.filter((_, i) => i !== index),
                  );
              }}
            >
              ×
            </button>
          </div>
        ))}
        {shelfType !== 'none' && (
          <button
            type="button"
            className="boq-stage-outline unit-row-gap"
            onClick={() =>
              update('shelves', [...entry.shelves, newShelf(shelfType)])
            }
          >
            ＋ Shelf
          </button>
        )}
      </Section>
      <Section title="Drawers">
        <div className="unit-grid unit-grid-three">
          <Choice
            label="Drawer type"
            value={entry.drawerType}
            choices={{ none: 'None', full: 'Full width', half: 'Half width' }}
            onChange={(value) => update('drawerType', value)}
          />
          {entry.drawerType !== 'none' && (
            <>
              {number('Drawer quantity', 'drawers', { max: 12 })}
              {number('Drawer height (mm)', 'drawerHeight', {
                min: 50,
                max: entry.height - entry.ply,
              })}
            </>
          )}
        </div>
      </Section>
      <Section title="Skirting & fillers">
        <div className="unit-grid unit-grid-four">
          <Choice
            label="Skirting"
            value={entry.skirting}
            choices={{
              none: 'None',
              front: 'Front',
              'one-side': 'Front + one side',
              'both-sides': 'Front + both sides',
            }}
            onChange={(value) => update('skirting', value)}
          />
          {entry.skirting !== 'none' && (
            <>
              {number('Skirting height (mm)', 'skirtingHeight', {
                max: entry.height,
              })}
              {number('Front length (mm)', 'skirtingLength', {
                optional: true,
                placeholder: 'Use unit length',
              })}
            </>
          )}
          {entry.skirting === 'one-side' && (
            <Choice
              label="Skirting side"
              value={entry.skirtingSide}
              choices={{ Left: 'Left', Right: 'Right' }}
              onChange={(value) => update('skirtingSide', value)}
            />
          )}
        </div>
        {!entry.fillers.length && (
          <div className="unit-grid unit-grid-four unit-row-gap">
            <Choice
              label="Fillers"
              value="none"
              choices={{ none: 'None', ...fillerPositions }}
              onChange={(position) => changeFillerPosition(0, position)}
            />
          </div>
        )}
        {entry.fillers.map((filler, index) => (
          <div
            className="unit-grid unit-grid-four unit-filler-row unit-row-gap"
            key={index}
          >
            <Choice<WardrobeFiller['position'] | 'none'>
              label={index === 0 ? 'Fillers' : `Filler ${index + 1} position`}
              value={filler.position}
              choices={{ none: 'None', ...fillerPositions }}
              onChange={(position) => changeFillerPosition(index, position)}
            />
            <NumberField
              label="Filler height (mm)"
              value={filler.height}
              onChange={(height) => editFiller(index, { height })}
            />
            <NumberField
              label="Filler width (mm)"
              value={filler.width}
              onChange={(width) => editFiller(index, { width })}
            />
            <NumberField
              label="Filler qty"
              value={filler.quantity}
              onChange={(quantity) => editFiller(index, { quantity })}
            />
            {index === 0 && (
              <button
                type="button"
                className="boq-stage-outline"
                onClick={() =>
                  update('fillers', [
                    ...entry.fillers,
                    newFiller(filler.position),
                  ])
                }
              >
                ＋ Add filler
              </button>
            )}
          </div>
        ))}
      </Section>
      {error && <p role="alert">{error}</p>}
      <div className="unit-form-footer">
        <button
          className="boq-guided-primary"
          type="submit"
          disabled={!canCreate}
        >
          {hasDraft ? 'Regenerate Panels' : 'Generate Panels'}
        </button>
        <span>Review panels → Add Unit</span>
      </div>
    </form>
  );
}
