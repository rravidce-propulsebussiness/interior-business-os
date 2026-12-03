type Line = { section: string; kind: string; inputs?: Record<string, unknown> };
/** Missing structural entries are omissions, not zero-cost work. */
export function structuralMeasurementWarnings(
  floors: readonly { name: string }[],
  lines: readonly Line[],
): string[] {
  const warnings: string[] = [];
  const check = (
    stage: string,
    work: string,
    kind: string,
    category: string,
  ) => {
    if (
      !lines.some(
        (line) =>
          line.section === stage &&
          (line.kind === kind || line.inputs?.stageCategory === category),
      )
    )
      warnings.push(`${stage}: Measurement pending — ${work}.`);
  };
  check('Foundation', 'footings', 'quote-footings', 'footings');
  check('Foundation', 'columns to plinth', 'quote-columns', 'columns');
  check('Foundation', 'plinth beams', 'quote-plinth-beam', 'plinth');
  for (const floor of floors) {
    check(floor.name, 'columns', 'quote-columns', 'columns');
    check(floor.name, 'roof beams', 'quote-beams', 'beams');
    check(floor.name, 'slab panels', 'quote-slab', 'slab');
  }
  return warnings;
}
