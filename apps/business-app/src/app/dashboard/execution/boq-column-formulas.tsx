import { BoqAdvanced, useBoqEditorUnit } from './boq-compact-editor';
import {
  type automaticColumnBbs,
  type ColumnBbsDetails,
  type DesignFootingType,
  columnRingFormula,
  columnTensionLapMm,
  parseBars,
  type DesignColumnType,
} from '@business-os/core/construction-boq';

export function BoqColumnFormulas({
  column,
  concreteGrade,
  steelGrade,
  coverMm,
  lapDiameters,
}: {
  column: DesignColumnType;
  concreteGrade: number;
  steelGrade?: string | undefined;
  coverMm: number;
  lapDiameters: number;
}) {
  const diameters = [...new Set(parseBars(column.bars).map((bar) => bar.dia))];
  const fy = Number(steelGrade?.match(/\d+/)?.[0] ?? 0);
  const laps = diameters.map((dia) => ({
    dia,
    mm: columnTensionLapMm(dia, concreteGrade, fy),
  }));
  const usedLap = diameters.length
    ? Math.max(
        ...laps.map(({ dia, mm }) => mm ?? Math.ceil(lapDiameters * dia)),
        column.bbs?.lapMm ?? 0,
      )
    : undefined;
  const ring = columnRingFormula(
    column.widthIn * 25.4,
    column.depthIn * 25.4,
    coverMm,
    column.tieDia,
  );
  return (
    <div className="boq-stage-subcard">
      <strong>Calculated lap &amp; ring lengths</strong>
      <p>
        M{concreteGrade} · {steelGrade || 'Steel grade missing from package'} ·
        Cover {coverMm} mm
      </p>
      <small>
        Lap = max(Ø × 0.87 × fy ÷ (4 × 1.6 × bond stress), 30Ø). Flexural
        tension basis; drawing minimum can increase it.
      </small>
      {laps.length ? (
        <table className="boq-stage-table">
          <thead>
            <tr>
              <th>Bar diameter</th>
              <th>Calculated minimum lap</th>
            </tr>
          </thead>
          <tbody>
            {laps.map(({ dia, mm }) => (
              <tr key={dia}>
                <td>Ø{dia} mm</td>
                <td>
                  {mm === undefined
                    ? 'Needs concrete and steel grades'
                    : `${mm} mm`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>Enter main reinforcement to calculate lap length.</p>
      )}
      {usedLap !== undefined && (
        <p>
          Lap used for this column: <strong>{usedLap} mm</strong>
          {laps.some(({ mm }) => mm === undefined)
            ? ' — provisional company multiplier; confirm package grades.'
            : ' — longest bar requirement or drawing minimum.'}
        </p>
      )}
      <p>
        135° hook tail per end: <strong>{ring.hookMm} mm</strong> = max(8 ×{' '}
        {column.tieDia}, 75).
      </p>
      <p>
        Calculated ring cut:{' '}
        <strong>
          {ring.valid ? `${ring.cutLengthMm} mm` : 'Check dimensions and cover'}
        </strong>{' '}
        · Ring cut used:{' '}
        <strong>
          {column.bbs?.ringCutLengthMm ||
            (ring.valid ? ring.cutLengthMm : 'Pending')}{' '}
          mm
        </strong>
      </p>
      <small>
        Ring estimate = centreline perimeter + two hook tails; verify mandrel
        and bend allowances with the BBS. Automatic anchorage and cross-tie
        allowances are shown below; drawing overrides take priority.
      </small>
    </div>
  );
}

const automaticFields = [
  ['footingBottomDepthMm', 'Depth to footing bottom', 'Site foundation depth'],
  [
    'meshOffsetMm',
    'Mesh start above footing bottom',
    'Cover + crossing mesh bars',
  ],
  [
    'jointDepthMm',
    'Beam / joint depth',
    'Roof beam schedule; each storey uses its own joint',
  ],
  [
    'baseExtraMm',
    'Footing anchorage extra cut length',
    'Development demand − existing footing embedment',
  ],
  [
    'roofProjectionMm',
    'Projection above final roof slab',
    'Default 1067 mm (3.5 ft); adjustable to the drawing, not an outgoing lap',
  ],
  [
    'roofExtraMm',
    'Roof anchorage extra cut length',
    'Development demand − available roof embedment',
  ],
  [
    'lapMm',
    'Minimum lap length',
    'Concrete grade, steel grade and bar diameter',
  ],
  [
    'ringCutLengthMm',
    'Ring cutting length',
    'Centreline perimeter + two hook tails',
  ],
  [
    'crossTieCount',
    'Cross-ties per ring',
    'Estimated symmetric perimeter bar layout',
  ],
  [
    'crossTieCutLengthMm',
    'Cross-tie cutting length',
    'Longest required tie span + two hook tails',
  ],
] as const;

export function BoqColumnAutomaticDetails({
  automatic,
  overrides,
  footings,
  onChange,
  stage = 'Foundation',
  terminal = false,
}: {
  stage?: string;
  terminal?: boolean;
  automatic: ReturnType<typeof automaticColumnBbs>;
  overrides: ColumnBbsDetails;
  footings: DesignFootingType[];
  onChange: (bbs: ColumnBbsDetails) => void;
}) {
  const unit = useBoqEditorUnit();
  return (
    <>
      <div className="boq-stage-subhead">
        <strong>Automatic BOQ formulas</strong>
        <button
          type="button"
          className="boq-stage-outline"
          onClick={() =>
            onChange(
              overrides.footingRef ? { footingRef: overrides.footingRef } : {},
            )
          }
        >
          Use automatic formulas
        </button>
      </div>
      <div className="boq-stage-input-grid">
        {stage === 'Foundation' && (
          <label className="boq-stage-field">
            <span>Linked footing type</span>
            <select
              value={overrides.footingRef ?? ''}
              onChange={(e) =>
                onChange({ ...overrides, footingRef: e.target.value })
              }
            >
              <option value="">
                {automatic.footing
                  ? `Auto: ${automatic.footing.label}`
                  : 'Auto from column references'}
              </option>
              {footings.map((f, i) => (
                <option key={i} value={f.label}>
                  {f.label} — {f.columnRefs}
                </option>
              ))}
            </select>
          </label>
        )}
        {automaticFields
          .filter(
            ([key]) =>
              !(
                [
                  'footingBottomDepthMm',
                  'meshOffsetMm',
                  'baseExtraMm',
                ] as string[]
              ).includes(key) || stage === 'Foundation',
          )
          .filter(
            ([key]) =>
              !['roofExtraMm', 'roofProjectionMm'].includes(key) || terminal,
          )
          .map(([key, label, source]) => {
            const factor =
              key === 'footingBottomDepthMm' && unit === 'ft' ? 1 / 304.8 : 1;
            const suffix =
              key === 'crossTieCount' ? 'nos' : factor === 1 ? 'mm' : 'ft';
            const value = automatic.resolved[key];
            const isOverride = overrides[key] !== undefined;
            return (
              <label className="boq-stage-field" key={key}>
                <span>
                  {label} ({suffix})
                </span>
                <input
                  type="number"
                  min={0}
                  step={factor === 1 ? 1 : 0.001}
                  aria-label={`${label} (${suffix})`}
                  value={
                    value === undefined
                      ? ''
                      : Number((value * factor).toFixed(factor === 1 ? 0 : 3))
                  }
                  placeholder="Complete linked geometry"
                  onChange={(e) => {
                    const next = { ...overrides };
                    if (e.target.value === '') delete next[key];
                    else
                      next[key] = Math.min(
                        30000,
                        Math.max(
                          0,
                          key === 'footingBottomDepthMm'
                            ? Math.round(
                                (Number(e.target.value) / factor) * 1000,
                              ) / 1000
                            : Math.round(Number(e.target.value) / factor),
                        ),
                      );
                    onChange(next);
                  }}
                />
                <small>
                  {isOverride ? 'Drawing override' : 'Automatic'} · {source}
                </small>
                {isOverride && (
                  <button
                    type="button"
                    className="boq-stage-outline"
                    onClick={() => {
                      const next = { ...overrides };
                      delete next[key];
                      onChange(next);
                    }}
                  >
                    Reset to automatic
                  </button>
                )}
              </label>
            );
          })}
      </div>
      {stage === 'Foundation' && automatic.invalid && (
        <p role="alert">
          Saved depth or mesh levels are inconsistent. Check the units or use
          automatic formulas.
        </p>
      )}
      {automatic.notes.length > 0 && (
        <BoqAdvanced label="BOQ estimates — calculation assumptions">
          {automatic.notes.map((note) => (
            <p key={note}>
              <small>{note}</small>
            </p>
          ))}
        </BoqAdvanced>
      )}
      <small>
        Values recalculate with the drawing and package. Anchorage, rings and
        cross-ties are BOQ estimates until the termination shape, mandrel and
        actual bar layout are verified. Enter a drawing override where required;
        clear it to restore automatic calculation.
      </small>
    </>
  );
}
