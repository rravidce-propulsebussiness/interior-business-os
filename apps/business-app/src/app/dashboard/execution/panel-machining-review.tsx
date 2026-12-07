import { useState } from 'react';
import type { CutlistPanel } from './interior-cutlist';
import type { MachiningOperation } from './manufacturing-rules';
import {
  machiningNeedsReview,
  machiningSurfaces,
  panelOperations,
  positionText,
  surfaceFrame,
  surfaceName,
  validPosition,
  type MachiningPanel,
} from './panel-machining';

const edges = ['L1', 'L2', 'W1', 'W2'] as const;
type Surface = (typeof machiningSurfaces)[number];

function SurfaceDiagram({
  panel,
  surface,
  activeHole,
}: {
  panel: MachiningPanel;
  surface: Surface;
  activeHole?: string;
}) {
  const frame = surfaceFrame(panel, surface);
  const onSurface = panelOperations(panel).filter(
    ({ op }) => op.surface === surface,
  );
  const viewWidth = 288;
  const viewHeight = Math.max(
    38,
    Math.min(112, (frame.y / frame.x) * viewWidth),
  );
  return (
    <svg
      role="img"
      aria-label={`${panel.code}, ${surfaceName(panel, surface)}. Origin ${frame.origin}. Positions are measured along ${frame.xLabel.toLowerCase()} and in from the ${frame.yLabel.toLowerCase()} side.`}
      viewBox={`0 0 320 ${viewHeight + 48}`}
    >
      <rect
        x="16"
        y="16"
        width={viewWidth}
        height={viewHeight}
        rx="2"
        fill="white"
        stroke="currentColor"
      />
      {(surface === 'A' || surface === 'B') && (
        <g fill="currentColor" fontSize="8">
          <text x="2" y={viewHeight / 2 + 16}>
            W1
          </text>
          <text x="318" y={viewHeight / 2 + 16} textAnchor="end">
            W2
          </text>
        </g>
      )}
      <circle cx="16" cy={16 + viewHeight} r="3" fill="currentColor" />
      <text x="16" y={viewHeight + 35} fontSize="10" fill="currentColor">
        0 · {frame.origin}
      </text>
      {(surface === 'A' || surface === 'B') && (
        <text
          x="304"
          y={surface === 'A' ? viewHeight + 35 : 12}
          textAnchor="end"
          fontSize="10"
          fill="currentColor"
        >
          {surface === 'A' ? '↓ FRONT · L1' : '↑ FRONT · L1'}
        </text>
      )}
      {onSurface
        .filter(({ op }) => validPosition(panel, op))
        .map(({ op, code }) => {
          const x = 16 + (op.x / frame.x) * viewWidth;
          const y = 16 + viewHeight - (op.y / frame.y) * viewHeight;
          const active = activeHole === code;
          return (
            <g key={code} data-active-hole={active ? code : undefined}>
              {active && (
                <path
                  d={`M 16 ${y} H ${x} V ${16 + viewHeight}`}
                  stroke="currentColor"
                  strokeDasharray="3 2"
                  fill="none"
                />
              )}
              {op.type === 'groove' ? (
                <line
                  x1={x}
                  y1={y}
                  x2={
                    op.grooveAxis === 'Y'
                      ? x
                      : x + ((op.length ?? 0) / frame.x) * viewWidth
                  }
                  y2={
                    op.grooveAxis === 'Y'
                      ? y - ((op.length ?? 0) / frame.y) * viewHeight
                      : y
                  }
                  stroke="currentColor"
                  strokeDasharray="4 3"
                />
              ) : (
                <circle
                  cx={x}
                  cy={y}
                  r={active ? 4.5 : 3}
                  fill={active ? 'currentColor' : 'white'}
                  stroke="currentColor"
                />
              )}
              <text
                x={Math.min(x + 5, 289)}
                y={Math.max(y - 5, 12)}
                fill="currentColor"
                fontSize="9"
                fontWeight={active ? 750 : undefined}
              >
                {code}
              </text>
            </g>
          );
        })}
    </svg>
  );
}

function MachiningPositionTable({
  panel,
  surface,
  activeHole,
  onSelect,
}: {
  panel: MachiningPanel;
  surface: Surface;
  activeHole?: string;
  onSelect?: (hole: string) => void;
}) {
  const holes = panelOperations(panel).filter(
    ({ op }) => op.type === 'drill' && op.surface === surface,
  );
  if (!holes.length) return null;
  return (
    <div className="interior-minifix-table-wrap">
      <table className="interior-minifix-positions">
        <caption>
          Hole centre positions (mm)
          <small>Zero point: {surfaceFrame(panel, surface).origin}</small>
        </caption>
        <thead>
          <tr>
            <th scope="col">Hole</th>
            <th scope="col">
              Along {surfaceFrame(panel, surface).xLabel} from marked corner
              (mm)
            </th>
            <th scope="col">
              In from {surfaceFrame(panel, surface).yLabel} side (mm)
            </th>
            <th scope="col">Ø</th>
            <th scope="col">Depth</th>
          </tr>
        </thead>
        <tbody>
          {holes.map(({ op, code }) => (
            <tr key={code} data-selected={activeHole === code}>
              <th scope="row">
                {onSelect ? (
                  <button
                    type="button"
                    aria-pressed={activeHole === code}
                    aria-label={`${code} ${op.operation}`}
                    onClick={() => onSelect(code)}
                  >
                    {code}
                  </button>
                ) : (
                  code
                )}
                <small>
                  {op.operation
                    .replace(/^minifix\s+/i, '')
                    .replace(/ hole$/i, '')}
                </small>
              </th>
              <td>{op.x}</td>
              <td>{op.y}</td>
              <td>{op.diameter ?? '—'}</td>
              <td>{op.depth ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MachiningCallouts({
  panel,
  preview = false,
  diagram = false,
}: {
  panel: MachiningPanel;
  preview?: boolean;
  diagram?: boolean;
}) {
  const operations = panelOperations(panel);
  if (!operations.length) return null;
  if (!preview && machiningNeedsReview(panel)) {
    return <strong>Machining pending review</strong>;
  }
  const surfaces = [
    ...new Set(
      operations.flatMap(({ op }) => (op.surface ? [op.surface] : [])),
    ),
  ];
  return (
    <div className="interior-machining-callouts">
      {preview && machiningNeedsReview(panel) && (
        <strong>Draft · verify positions</strong>
      )}
      <strong>FRONT · L1</strong>
      {surfaces.map((surface) => (
        <div key={surface}>
          <strong>
            {surfaceName(panel, surface)}
            {surface === 'A' || surface === 'B' ? ' up' : ''}
          </strong>
          {diagram && <SurfaceDiagram panel={panel} surface={surface} />}
          {diagram && (
            <MachiningPositionTable panel={panel} surface={surface} />
          )}
          {operations
            .filter(
              ({ op }) =>
                op.surface === surface && (!diagram || op.type !== 'drill'),
            )
            .map(({ op, code }) => (
              <div key={code}>
                {code} {op.operation} · {positionText(panel, op)}
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}

export function PanelMachiningReview({
  panel,
  onChange,
}: {
  panel: CutlistPanel;
  onChange?: ((panel: CutlistPanel) => void) | undefined;
}) {
  const operations = panelOperations(panel);
  const [surface, setSurface] = useState<Surface>(
    () =>
      operations.find(({ op }) => op.type === 'drill' && op.surface)?.op
        .surface ?? 'A',
  );
  const [selectedHole, setSelectedHole] = useState('');
  const surfaceHoles = operations.filter(
    ({ op }) => op.type === 'drill' && op.surface === surface,
  );
  const activeHole =
    surfaceHoles.find(({ code }) => code === selectedHole)?.code ??
    surfaceHoles[0]?.code ??
    '';
  const canConfirm = operations.every(({ op }) => validPosition(panel, op));
  const updateOperation = (
    index: number,
    change: Partial<MachiningOperation>,
  ) => {
    onChange?.({
      ...panel,
      machiningReviewed: false,
      machining: panel.machining.map((op, current) =>
        current === index ? { ...op, ...change } : op,
      ),
    });
  };
  return (
    <div className="interior-machining-review">
      {operations.length > 0 && (
        <>
          <div className="interior-machining-help">
            <p>
              <strong>Face A</strong> is the inside broad face;{' '}
              <strong>Face B</strong> is the outside broad face. The laminate
              shown with each face tells the finish. The black dot marks the 0
              corner.
            </p>
            <p>
              Hole positions are measured in millimetres from the marked corner.
              The first value follows the named panel edge; the second is the
              distance in from the adjacent edge. Screw, Minifix and wooden
              dowel bores are listed separately.
            </p>
          </div>
          <div className="interior-machining-surface-bar">
            {machiningSurfaces
              .filter(
                (side) =>
                  side === 'A' ||
                  side === 'B' ||
                  side === surface ||
                  operations.some(({ op }) => op.surface === side),
              )
              .map((side) => (
                <button
                  key={side}
                  type="button"
                  className="boq-stage-outline"
                  aria-pressed={side === surface}
                  onClick={() => setSurface(side)}
                >
                  {surfaceName(panel, side)}
                </button>
              ))}
          </div>
          <div className="interior-minifix-review-grid">
            <div className="interior-machining-map">
              <strong>
                {surfaceName(panel, surface)}
                {surface === 'A' || surface === 'B' ? ' up' : ''}
              </strong>
              <SurfaceDiagram
                panel={panel}
                surface={surface}
                activeHole={activeHole}
              />
              <small>
                Along {surfaceFrame(panel, surface).xLabel} · in from{' '}
                {surfaceFrame(panel, surface).yLabel} · mm from the marked
                corner
              </small>
              {surfaceHoles.length === 0 && (
                <small>No drill holes assigned to this surface.</small>
              )}
            </div>
            {surfaceHoles.length > 0 && (
              <MachiningPositionTable
                panel={panel}
                surface={surface}
                activeHole={activeHole}
                onSelect={setSelectedHole}
              />
            )}
          </div>
        </>
      )}
      {onChange && (
        <div className="interior-machining-add-actions">
          <span>
            Add a hole or groove to this selected panel. New operations start on
            Face A and can be moved.
          </span>
          <button
            type="button"
            className="boq-stage-outline"
            onClick={() =>
              onChange({
                ...panel,
                machiningReviewed: false,
                machining: [
                  ...panel.machining,
                  {
                    type: 'drill',
                    operation: 'Custom screw / fitting hole',
                    face: 'inside',
                    surface: 'A',
                    x: Math.round(panel.length / 2),
                    y: Math.round(panel.width / 2),
                    diameter: 5,
                    depth: 13,
                    tool: '5 mm drill',
                  },
                ],
              })
            }
          >
            ＋ Add hole
          </button>
          <button
            type="button"
            className="boq-stage-outline"
            onClick={() =>
              onChange({
                ...panel,
                machiningReviewed: false,
                machining: [
                  ...panel.machining,
                  {
                    type: 'groove',
                    operation: 'Panel groove',
                    face: 'inside',
                    surface: 'A',
                    grooveAxis: 'X',
                    x: 60,
                    y: Math.min(60, Math.round(panel.width / 2)),
                    length: Math.max(0, panel.length - 120),
                    grooveWidth: 4,
                    depth: 8,
                    tool: '4 mm grooving cutter',
                  },
                ],
              })
            }
          >
            ＋ Add groove
          </button>
        </div>
      )}
      <div className="interior-machining-edges">
        {edges.map((edge) => (
          <span key={edge}>
            <strong>
              {edge}
              {edge === 'L1' ? ' FRONT' : edge === 'L2' ? ' REAR' : ''}
            </strong>{' '}
            · {panel.edgeBanding?.[edge]?.material ?? 'See panel edging'}{' '}
            {panel.edgeBanding?.[edge]?.code}
          </span>
        ))}
      </div>
      {onChange && panel.edgeBanding && (
        <details className="interior-machining-edge-editor">
          <summary>Edit edge banding</summary>
          {edges.map((side) => {
            const edge = panel.edgeBanding[side];
            if (!edge) return null;
            const editEdge = (patch: Partial<typeof edge>) => {
              const edgeBanding = {
                ...panel.edgeBanding,
                [side]: { ...edge, ...patch },
              };
              const summary = edges
                .map(
                  (key) =>
                    `${key}: ${edgeBanding[key]?.material || 'Unbanded'}`,
                )
                .join(' · ');
              onChange({
                ...panel,
                edgeBanding,
                edge: summary,
                machiningReviewed: false,
              });
            };
            return (
              <div key={side} className="interior-machining-fields">
                <label className="boq-stage-field">
                  {side} material
                  <input
                    maxLength={200}
                    value={edge.material}
                    onChange={(event) =>
                      editEdge({ material: event.target.value })
                    }
                  />
                </label>
                <label className="boq-stage-field">
                  {side} code
                  <input
                    maxLength={100}
                    value={edge.code ?? ''}
                    onChange={(event) => editEdge({ code: event.target.value })}
                  />
                </label>
                <label className="boq-stage-field">
                  {side} thickness (mm)
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={edge.thickness}
                    onChange={(event) =>
                      editEdge({
                        thickness: Math.max(0, Number(event.target.value)),
                      })
                    }
                  />
                </label>
              </div>
            );
          })}
        </details>
      )}
      {operations.length > 0 && (
        <div className="interior-machining-operations">
          {operations
            .filter(
              ({ op, code }) =>
                !op.surface || op.type === 'groove' || code === activeHole,
            )
            .map(({ op, index, code }) => (
              <div key={code} data-selected={code === activeHole}>
                <strong>
                  {code} · {op.operation}
                </strong>
                <div>{positionText(panel, op)}</div>
                {onChange && (
                  <div className="interior-machining-fields">
                    <label className="boq-stage-field">
                      Machining face or edge
                      <select
                        value={op.surface ?? ''}
                        onChange={(event) => {
                          const next = event.target.value as Surface | '';
                          if (!next) return;
                          setSurface(next);
                          setSelectedHole(code);
                          updateOperation(index, {
                            surface: next,
                            face:
                              next === 'A'
                                ? 'inside'
                                : next === 'B'
                                  ? 'outside'
                                  : 'edge',
                          });
                        }}
                      >
                        <option value="" disabled>
                          Select surface
                        </option>
                        {machiningSurfaces.map((side) => (
                          <option key={side} value={side}>
                            {surfaceName(panel, side)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {(op.type === 'groove'
                      ? [
                          [
                            'x',
                            op.grooveAxis === 'Y'
                              ? 'Centre along panel length'
                              : 'Start along panel length',
                          ],
                          [
                            'y',
                            op.grooveAxis === 'Y'
                              ? 'Start across panel width'
                              : 'Centre across panel width',
                          ],
                          ['length', 'Groove length'],
                          ['grooveWidth', 'Groove width'],
                          ['depth', 'Cut depth'],
                        ]
                      : [
                          ['x', 'Along panel length from marked corner'],
                          ['y', 'In from adjacent panel edge'],
                          ['diameter', 'Hole diameter'],
                          ['depth', 'Hole depth'],
                        ]
                    ).map(([field, title]) => {
                      const key = field as
                        | 'x'
                        | 'y'
                        | 'length'
                        | 'grooveWidth'
                        | 'diameter'
                        | 'depth';
                      return (
                        <label key={key} className="boq-stage-field">
                          {title} (mm)
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            value={op[key] ?? ''}
                            onChange={(event) =>
                              updateOperation(index, {
                                [key]:
                                  event.target.value === ''
                                    ? 0
                                    : Number(event.target.value),
                              })
                            }
                          />
                        </label>
                      );
                    })}
                  </div>
                )}
                {onChange && !validPosition(panel, op) && (
                  <small>
                    Set a surface and dimensions that fit this panel.
                  </small>
                )}
              </div>
            ))}
          {onChange && (
            <label className="interior-machining-confirm">
              <input
                type="checkbox"
                checked={!machiningNeedsReview(panel)}
                disabled={!canConfirm}
                onChange={(event) =>
                  onChange({
                    ...panel,
                    machiningReviewed: event.target.checked,
                  })
                }
              />
              I confirmed the drill face, front edge and positions against the
              workshop drawing
            </label>
          )}
        </div>
      )}
    </div>
  );
}
