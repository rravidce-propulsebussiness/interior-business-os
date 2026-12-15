import type { CutlistBuildOptions } from './interior-cutlist';

import { withUnitFinish, type UnitFinish } from './interior-cutlist';

const carcassFields = [
  ['innerLaminate', 'Carcass inner laminate'],
  ['outerLaminate', 'Carcass outer laminate'],
] as const;
const shutterFields = [
  ['shutterLaminateIn', 'Shutter inner laminate'],
  ['shutterLaminateOut', 'Shutter outer laminate'],
] as const;

export function UnitFinishFields({
  options,
  finish,
  laminateShutters = true,
  onChange,
}: {
  options: CutlistBuildOptions;
  finish: UnitFinish;
  laminateShutters?: boolean;
  onChange: (finish: UnitFinish) => void;
}) {
  const selected = withUnitFinish(options, finish, laminateShutters);
  const fields = laminateShutters
    ? [...carcassFields, ...shutterFields]
    : carcassFields;
  return (
    <div className="unit-grid unit-grid-three">
      {fields.map(([key, label]) => {
        const value =
          !selected.shutterFinishSeparate && key === 'shutterLaminateIn'
            ? selected.innerLaminate
            : !selected.shutterFinishSeparate && key === 'shutterLaminateOut'
              ? selected.outerLaminate
              : selected[key];
        const choices = Array.from(
          new Set([...options.laminateLibrary, value]),
        );
        return (
          <label className="unit-field" key={key}>
            <span>{label}</span>
            <select
              value={value}
              onChange={(event) =>
                onChange({ ...finish, [key]: event.currentTarget.value })
              }
            >
              {choices.map((choice) => (
                <option key={choice} value={choice}>
                  {choice || 'No laminate'}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      <label className="unit-field">
        <span>Edge-band thickness (mm)</span>
        <input
          type="number"
          min="0"
          max="10"
          step="0.1"
          value={finish.edgeBandThickness ?? ''}
          placeholder={String(options.edgeBandThickness)}
          onChange={(event) => {
            const value = event.currentTarget.value;
            const next = { ...finish };
            if (value === '') delete next.edgeBandThickness;
            else
              next.edgeBandThickness = Math.min(10, Math.max(0, Number(value)));
            onChange(next);
          }}
        />
      </label>
    </div>
  );
}
