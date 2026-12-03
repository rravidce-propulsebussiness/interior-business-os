import {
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
        and bend allowances with the BBS. Anchorage extra lengths and cross-tie
        arrangement follow the drawing.
      </small>
    </div>
  );
}
