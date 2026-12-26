// Keep invalid text in the editor without publishing a stale panel to the shop.
export function validPanelNumber(value: string, key: string): boolean {
  if (!/^\d+(?:\.\d*)?$/.test(value)) return false;
  const number = Number(value);
  if (key === 'quantity')
    return Number.isSafeInteger(number) && number > 0 && number <= 5000;
  if (key === 'length' || key === 'width') return number > 0 && number <= 6000;
  return ['L1', 'L2', 'W1', 'W2'].includes(key) && number >= 0 && number <= 10;
}

export function withinPieceLimit(panels: readonly { quantity: number }[]) {
  let total = 0;
  for (const panel of panels) {
    if (!Number.isSafeInteger(panel.quantity) || panel.quantity <= 0)
      return false;
    total += panel.quantity;
    if (total > 5000) return false;
  }
  return true;
}

export function boardPageIndex(page: number, boardCount: number) {
  return Math.min(page, Math.max(0, Math.ceil(boardCount / 4) - 1));
}

export function withoutPanelInputs(
  inputs: Record<string, string>,
  panelId: string,
) {
  return Object.fromEntries(
    Object.entries(inputs).filter(([key]) => !key.startsWith(panelId + ':')),
  );
}
