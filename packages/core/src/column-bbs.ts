/** Tension development length of deformed bars, IS 456:2000 26.2.1.
 * Ld = diameter × 0.87 fy / (4 × bond). No compression reduction. */
export function columnDevelopmentUnroundedMm(
  diameter: number,
  grade: number,
  fy: number,
) {
  const bond =
    grade >= 40
      ? 1.9
      : ({ 20: 1.2, 25: 1.4, 30: 1.5, 35: 1.7 } as Record<number, number>)[
          grade
        ];
  return bond && fy > 0 && diameter > 0
    ? (diameter * 0.87 * fy) / (4 * bond * 1.6)
    : undefined;
}

export function columnDevelopmentMm(
  diameter: number,
  grade: number,
  fy: number,
) {
  const length = columnDevelopmentUnroundedMm(diameter, grade, fy);
  return length === undefined ? undefined : Math.ceil(length);
}

export function columnLapConditionFactor(
  diameter: number,
  minimumMainBarCoverMm?: number,
  drawingConditionFactor = 1,
) {
  return Math.max(
    minimumMainBarCoverMm !== undefined && minimumMainBarCoverMm < 2 * diameter
      ? 1.4
      : 1,
    [1, 1.4, 2].includes(drawingConditionFactor) ? drawingConditionFactor : 1,
  );
}

/** Flexural tension lap: max(Ld, 30 diameters), IS 456:2000 26.2.5.1. */
export function columnTensionLapMm(
  diameter: number,
  grade: number,
  fy: number,
  minimumMainBarCoverMm?: number,
  drawingConditionFactor = 1,
) {
  const development = columnDevelopmentUnroundedMm(diameter, grade, fy);
  return development === undefined
    ? undefined
    : Math.ceil(
        Math.max(development, 30 * diameter, 200) *
          columnLapConditionFactor(
            diameter,
            minimumMainBarCoverMm,
            drawingConditionFactor,
          ),
      );
}

/** Preliminary symmetric rectangular perimeter layout. Extra pairs are placed
 * on the faces with the largest remaining spacing. Each interior pair receives
 * one cross-tie; a drawing count/shape always overrides this estimate. */
export function columnCrossTieFormula(
  widthMm: number,
  depthMm: number,
  coverMm: number,
  ringDia: number,
  bars: { dia: number; count: number }[],
) {
  const total = bars.reduce((n, b) => n + b.count, 0);
  const maxDia = Math.max(0, ...bars.map((b) => b.dia));
  const w = widthMm - 2 * (coverMm + ringDia) - maxDia;
  const d = depthMm - 2 * (coverMm + ringDia) - maxDia;
  if (total < 4 || total % 2 || w <= 0 || d <= 0) return undefined;
  let widthBars = 2,
    depthBars = 2;
  for (let remaining = total - 4; remaining > 0; remaining -= 2) {
    if (w / (widthBars - 1) >= d / (depthBars - 1)) widthBars++;
    else depthBars++;
  }
  const count = widthBars + depthBars - 4;
  const hook = Math.max(8 * ringDia, 75);
  // A single override field represents one standard cut; use the longest
  // required cross-tie as a conservative purchasing allowance for all ties.
  const span = Math.max(widthBars > 2 ? d : 0, depthBars > 2 ? w : 0);
  return {
    count,
    cutLengthMm: count ? Math.ceil(span + 2 * hook) : 0,
    widthBars,
    depthBars,
  };
}

/** Preliminary rectangular ring centreline length; exact mandrel/bend shape
 * remains a drawing override. Shared by procurement and the formula preview. */
export function columnRingFormula(
  widthMm: number,
  depthMm: number,
  coverMm: number,
  ringDia: number,
) {
  const centreW = widthMm - 2 * coverMm - ringDia;
  const centreD = depthMm - 2 * coverMm - ringDia;
  const hookMm = Math.max(8 * ringDia, 75);
  return {
    centreW,
    centreD,
    hookMm,
    cutLengthMm: Math.ceil(2 * (centreW + centreD) + 2 * hookMm),
    valid: centreW > 0 && centreD > 0 && ringDia > 0 && coverMm >= 0,
  };
}

export function parseColumnBars(
  text: string,
): { dia: number; count: number }[] {
  return String(text ?? '')
    .split(/[+,]/)
    .map((part) => /(\d+)\s*(?:no\.?s?)?\s*[-×x*#]\s*(\d+)/i.exec(part.trim()))
    .filter((match): match is RegExpExecArray => Boolean(match))
    .map((match) => ({ count: Number(match[1]), dia: Number(match[2]) }))
    .filter(
      (bar) =>
        bar.count > 0 && bar.count <= 40 && bar.dia >= 6 && bar.dia <= 40,
    );
}
