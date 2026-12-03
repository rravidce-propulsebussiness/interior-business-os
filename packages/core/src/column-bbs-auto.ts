import type {
  DesignColumnType,
  DesignBeamType,
  StructuralSettings,
} from './construction-boq';
import type { DesignFootingType } from './footing-takeoff';
import { footingMeshStartMm } from './footing-takeoff';
import { gradeForMember, type ConcreteMix } from './structural-concrete';
import {
  columnAnchorageExtraMm,
  columnCrossTieFormula,
  columnDevelopmentMm,
  columnRingFormula,
  columnTensionLapMm,
  type ColumnBbsDetails,
} from './column-bbs';

/** Matches individual column IDs and contained groups such as C1-12 / C1-C12. */
export function columnReferenceMatches(reference: string, column: string) {
  if (!reference.trim() || !column.trim()) return false;
  const clean = (s: string) => s.replace(/\s/g, '').toLowerCase();
  if (clean(reference) === clean(column)) return true;
  const range = (s: string) =>
    /^([a-z]+)(\d+)(?:-([a-z]*)(\d+))?$/.exec(clean(s));
  const r = range(reference),
    c = range(column);
  if (
    !r ||
    !c ||
    r[1] !== c[1] ||
    (r[3] && r[3] !== r[1]) ||
    (c[3] && c[3] !== c[1])
  )
    return false;
  return (
    Number(c[2]) >= Number(r[2]) && Number(c[4] || c[2]) <= Number(r[4] || r[2])
  );
}

export function columnJointDepthMm(
  beams: DesignBeamType[],
  settings: StructuralSettings,
  floor: number,
) {
  const depths = beams
    .filter((b) => (b.runFeet[floor] ?? 0) > 0)
    .map((b) => b.depthIn);
  return Math.round(
    (depths.length ? Math.max(...depths) : settings.beamDepthIn) * 25.4,
  );
}

/** Live BOQ defaults: never persisted as overrides, so changing geometry/grades
 * recalculates both editor values and procurement. Anchorage extras are a
 * development shortfall allowance, not an approved bar bend or fit check. */
export function automaticColumnBbs(input: {
  column: DesignColumnType;
  bars: { dia: number; count: number }[];
  footings: DesignFootingType[];
  beams: DesignBeamType[];
  settings: StructuralSettings;
  concreteMix: ConcreteMix;
  steelGrade?: string | null | undefined;
  floorCount: number;
}) {
  const {
    column: col,
    bars,
    footings,
    beams,
    settings: s,
    concreteMix: mix,
  } = input;
  const override = col.bbs ?? {};
  const matches = footings.filter(
    (f) =>
      f.count > 0 &&
      (override.footingRef
        ? f.label === override.footingRef
        : f.columnRefs
            .split(/[,;+]/)
            .some((ref) => columnReferenceMatches(ref, col.label))),
  );
  const footing = matches.length === 1 ? matches[0] : undefined;
  const notes: string[] = [];
  const columnCover = s.coverColumnMm || s.coverMm;
  const footingCover = s.coverFootingMm || s.coverMm;
  const maxDia = Math.max(0, ...bars.map((b) => b.dia));
  const fy = Number(input.steelGrade?.match(/\d+/)?.[0] ?? 0);
  const calculatedLap = columnTensionLapMm(
    maxDia,
    gradeForMember(mix, 'Column'),
    fy,
    columnCover + col.tieDia,
    override.lapConditionFactor,
  );
  const lap =
    maxDia > 0
      ? (calculatedLap ?? Math.ceil(s.lapDiameters * maxDia))
      : undefined;
  const development = (grade: number) =>
    maxDia > 0
      ? (columnDevelopmentMm(maxDia, grade, fy) ??
        Math.ceil(s.lapDiameters * maxDia))
      : undefined;
  if (!calculatedLap)
    notes.push(
      'Package steel grade or main bars missing; development/lap uses the provisional company multiplier.',
    );
  if (!footing)
    notes.push(
      'Link exactly one footing type to calculate mesh and footing anchorage.',
    );
  const defaults: ColumnBbsDetails = {
    effectiveDepthMm: Math.max(
      0,
      Math.max(col.widthIn, col.depthIn) * 25.4 -
        columnCover -
        col.tieDia -
        maxDia / 2,
    ),
    footingBottomDepthMm: s.foundationDepthFeet * 304.8,
    jointDepthMm: columnJointDepthMm(
      beams,
      s,
      Math.max(0, input.floorCount - 1),
    ),
  };
  const mesh = footing ? footingMeshStartMm(footing, footingCover) : undefined;
  if (mesh !== undefined) defaults.meshOffsetMm = Math.round(mesh);
  else
    notes.push(
      'Complete both bottom mesh directions to calculate the column start level.',
    );
  if (lap !== undefined) defaults.lapMm = lap;
  const meshUsed = override.meshOffsetMm ?? defaults.meshOffsetMm;
  const footingThickness = footing
    ? (footing.thicknessIn +
        (footing.geometry === 'stepped' ? footing.stepThicknessIn : 0)) *
      25.4
    : undefined;
  const baseDemand = development(gradeForMember(mix, 'Footing'));
  if (
    footingThickness !== undefined &&
    meshUsed !== undefined &&
    meshUsed < footingThickness &&
    baseDemand !== undefined
  )
    defaults.baseExtraMm = columnAnchorageExtraMm(
      baseDemand,
      footingThickness - meshUsed,
    );
  const jointUsed = override.jointDepthMm ?? defaults.jointDepthMm!;
  const roofDemand = development(gradeForMember(mix, 'Beam'));
  if (jointUsed > columnCover && roofDemand !== undefined)
    defaults.roofExtraMm = columnAnchorageExtraMm(
      roofDemand,
      jointUsed - columnCover,
    );
  if (override.baseExtraMm === undefined || override.roofExtraMm === undefined)
    notes.push(
      'Automatic anchorage = development demand minus existing embedment; extra steel is a BOQ allowance. Verify termination bends and available space with the BBS.',
    );
  const ring = columnRingFormula(
    col.widthIn * 25.4,
    col.depthIn * 25.4,
    columnCover,
    col.tieDia,
  );
  if (ring.valid) defaults.ringCutLengthMm = ring.cutLengthMm;
  const cross = columnCrossTieFormula(
    col.widthIn * 25.4,
    col.depthIn * 25.4,
    columnCover,
    col.tieDia,
    bars,
  );
  if (cross) {
    defaults.crossTieCount = cross.count;
    defaults.crossTieCutLengthMm = cross.cutLengthMm;
    if (override.crossTieCount === undefined && cross.count > 0)
      notes.push(
        `Cross-ties estimated from a symmetric perimeter layout (${cross.widthBars} / ${cross.depthBars} bars per opposite face); longest tie cut used for procurement. Confirm actual bar positions.`,
      );
  } else
    notes.push(
      'Cross-tie layout cannot be inferred; enter the drawing arrangement.',
    );
  // A manual count without a drawing length uses a conservative section span.
  if (
    (override.crossTieCount ?? 0) > 0 &&
    !defaults.crossTieCutLengthMm &&
    ring.valid
  )
    defaults.crossTieCutLengthMm = Math.ceil(
      Math.max(ring.centreW, ring.centreD) + 2 * ring.hookMm,
    );
  const resolved: ColumnBbsDetails = { ...defaults, ...override };
  if (defaults.lapMm !== undefined)
    resolved.lapMm = Math.max(defaults.lapMm, override.lapMm ?? 0);
  const invalid =
    (resolved.footingBottomDepthMm ?? 0) < (footingThickness ?? 0) ||
    (meshUsed !== undefined &&
      footingThickness !== undefined &&
      meshUsed >= footingThickness);
  if (invalid)
    notes.push(
      'Footing depth/mesh dimensions are inconsistent. Check units or reset to automatic values.',
    );
  return {
    defaults,
    resolved,
    notes,
    footing,
    invalid,
    provisional: !calculatedLap,
  };
}
