type Panel = { id: string; code: string; quantity: number };
type Layout = { placements: readonly { sourcePanelId: string; id: string }[] };

export function assertBoardCoverage(
  panels: readonly Panel[],
  layouts: readonly Layout[],
) {
  const remaining = new Map<string, number>();
  for (const panel of panels) {
    if (!panel.id || remaining.has(panel.id))
      throw Error('Check for missing or duplicate panel identifiers.');
    remaining.set(panel.id, panel.quantity);
  }
  const placed = new Set<string>();
  for (const board of layouts) {
    for (const piece of board.placements) {
      const count = remaining.get(piece.sourcePanelId);
      if (!count || placed.has(piece.id))
        throw Error('Unexpected or duplicate piece in the board layout.');
      placed.add(piece.id);
      remaining.set(piece.sourcePanelId, count - 1);
    }
  }
  const missing = panels.filter((panel) => remaining.get(panel.id));
  if (missing.length) {
    const codes = missing.slice(0, 5).map((panel) => panel.code);
    const extra =
      missing.length > 5 ? ' and ' + (missing.length - 5) + ' more' : '';
    throw Error(
      'Unplaced panels: ' +
        codes.join(', ') +
        extra +
        '. Check board size, trim, grain and panel dimensions before export.',
    );
  }
}
