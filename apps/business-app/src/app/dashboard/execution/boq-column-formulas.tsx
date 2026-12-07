import { BoqAdvanced, useBoqEditorUnit } from './boq-compact-editor';
import {
  type automaticColumnBbs,
  type ColumnBbsDetails,
  type DesignFootingType,
  columnRingFormula,
  columnTensionLapMm,
  parseBars,
  type DesignColumnType,
  normalizeColumnBbs,
  columnDevelopmentUnroundedMm,
  columnLapConditionFactor,
} from '@business-os/core/construction-boq';

export function BoqColumnSpliceMethod({
  column,
  onChange,
}: {
  column: DesignColumnType;
  onChange: (bbs: ColumnBbsDetails) => void;
}) {
  const bbs = column.bbs ?? {};
  const coupler = bbs.spliceMethod === 'coupler';
  return (
    <div className="boq-stage-subcard">
      <label className="boq-stage-field">
        <span>Connection to next stage</span>
        <select
          aria-label={`${column.label} splice method`}
          value={bbs.spliceMethod ?? 'overlap'}
          onChange={(e) =>
            onChange(
              normalizeColumnBbs({
                ...bbs,
                spliceMethod:
                  e.target.value === 'coupler' ? 'coupler' : 'overlap',
              }),
            )
          }
        >
          <option value="overlap">Overlap / lap splice (default)</option>
          <option value="coupler">Mechanical coupler</option>
        </select>
      </label>
      {coupler ? (
        <>
          <p>
            No lap allowance is added at this connection. Use the approved IS
            16172 coupler detail.
          </p>
          <label className="boq-stage-field">
            <span>Coupler specification</span>
            <input
              aria-label={`${column.label} coupler specification`}
              value={bbs.couplerSpecification ?? ''}
              placeholder="Type, class and bar grade from approved detail"
              maxLength={120}
              onChange={(e) =>
                onChange({ ...bbs, couplerSpecification: e.target.value })
              }
            />
          </label>
          <div className="boq-stage-input-grid">
            {(['couplerLevelMm', 'couplerExtraMm'] as const).map((key) => (
              <label className="boq-stage-field" key={key}>
                <span>
                  {key === 'couplerLevelMm'
                    ? 'Coupler level above next-stage base (mm)'
                    : 'Manufacturer extra cut per connected end (mm)'}
                </span>
                <input
                  type="number"
                  min={0}
                  max={30000}
                  aria-label={`${column.label} ${key}`}
                  value={bbs[key] ?? ''}
                  onChange={(e) => {
                    const next = { ...bbs };
                    if (e.target.value === '') delete next[key];
                    else
                      next[key] = Math.min(
                        30000,
                        Math.max(0, Math.round(Number(e.target.value))),
                      );
                    onChange(next);
                  }}
                />
              </label>
            ))}
          </div>
        </>
      ) : (
        <>
          <p>
            IS 456 tension lap formula; IS 13920 column placement checks:
            maximum 50% steel area per section, staggered within the permitted
            zone, and closed links at no more than 100 mm through the overlap.
          </p>
          <label className="boq-stage-field">
            <span>Lap conditions from structural detail</span>
            <select
              aria-label={`${column.label} lap condition factor`}
              value={bbs.lapConditionFactor ?? 1}
              onChange={(e) =>
                onChange({ ...bbs, lapConditionFactor: Number(e.target.value) })
              }
            >
              <option value={1}>Automatic corner-cover check</option>
              <option value={1.4}>
                Top-bar poor bond or close laps — minimum 1.4×
              </option>
              <option value={2}>Both adverse conditions — 2.0×</option>
            </select>
          </label>
          <small>
            Corner cover is checked automatically using cover to links + link
            diameter. Confirm actual lap spacing and casting conditions from the
            structural detail. An overlap fit warning does not switch this
            method to couplers.
          </small>
        </>
      )}
    </div>
  );
}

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
    development: columnDevelopmentUnroundedMm(dia, concreteGrade, fy),
    factor: columnLapConditionFactor(
      dia,
      coverMm + column.tieDia,
      column.bbs?.lapConditionFactor,
    ),
    mm: columnTensionLapMm(
      dia,
      concreteGrade,
      fy,
      coverMm + column.tieDia,
      column.bbs?.lapConditionFactor,
    ),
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
        Ld = Ø × 0.87 × fy ÷ (4 × 1.6 × bond stress). Overlap = max(Ld, 30Ø, 200
        mm) × applicable lap-condition factor. IS 456:2000 clauses 26.2.1 and
        26.2.5.1; tension basis for ductile columns. Drawing minimum can
        increase it.
      </small>
      {column.bbs?.spliceMethod === 'coupler' ? (
        <p>
          Outgoing connection: mechanical coupler; overlap is not added to the
          cut length. Incoming connection follows the previous stage.
        </p>
      ) : laps.length ? (
        <table className="boq-stage-table">
          <thead>
            <tr>
              <th>Bar diameter</th>
              <th>Development Ld (mm)</th>
              <th>Lap condition factor</th>
              <th>Calculated minimum lap</th>
            </tr>
          </thead>
          <tbody>
            {laps.map(({ dia, mm, development, factor }) => (
              <tr key={dia}>
                <td>Ø{dia} mm</td>
                <td>
                  {development === undefined
                    ? 'Pending grades'
                    : Number(development.toFixed(3))}
                </td>
                <td>{factor}×</td>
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
      {column.bbs?.spliceMethod !== 'coupler' && usedLap !== undefined && (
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
        and bend allowances with the BBS. Automatic anchorage allowances and
        specified cross-ties are shown below; drawing overrides take priority.
      </small>
    </div>
  );
}

const automaticFields = [
  [
    'effectiveDepthMm',
    'Column effective depth d',
    'Overall column depth − cover to longitudinal bar centre; used for the 2d exclusion',
  ],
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
    'Only explicitly entered cross-ties are included',
  ],
  [
    'crossTieCutLengthMm',
    'Cross-tie cutting length',
    'Specified cross-ties: section span + two hook tails',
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
              normalizeColumnBbs({
                footingRef: overrides.footingRef,
                spliceMethod: overrides.spliceMethod,
                couplerSpecification: overrides.couplerSpecification,
                couplerLevelMm: overrides.couplerLevelMm,
                couplerExtraMm: overrides.couplerExtraMm,
                lapConditionFactor: overrides.lapConditionFactor,
                crossTieCount: overrides.crossTieCount,
                crossTieCutLengthMm: overrides.crossTieCutLengthMm,
              }),
            )
          }
        >
          Use automatic formulas
        </button>
      </div>
      <p>
        Cross-ties are excluded unless a count is explicitly entered. A zero
        quantity is a BOQ input, not confirmation that the drawing requires
        none.
      </p>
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
            ([key]) => key !== 'lapMm' || overrides.spliceMethod !== 'coupler',
          )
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
                  {isOverride
                    ? 'Drawing override'
                    : key === 'crossTieCount'
                      ? 'Not specified — excluded'
                      : 'Automatic'}{' '}
                  · {source}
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
