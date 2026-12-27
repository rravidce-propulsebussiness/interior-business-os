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

const batchId =
  /^batch-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function cutlistId(value: unknown) {
  if (value === undefined || value === 'working-cutlist')
    return 'working-cutlist';
  return typeof value === 'string' && batchId.test(value) ? value : null;
}

export function batchPath(page: 'cutlist' | 'manufacturing', id: string) {
  if (!cutlistId(id)) throw Error('Invalid manufacturing batch');
  return '/' + page + (id === 'working-cutlist' ? '' : '?batch=' + id);
}

export function labelBatchCode(id: string) {
  if (!cutlistId(id)) throw Error('Invalid manufacturing batch');
  return id === 'working-cutlist' ? '' : id.slice(-8).toUpperCase();
}

export function labelMachining(instructions: string[], reviewed: boolean) {
  if (!instructions.length) return 'No machining specified';
  return (reviewed ? '' : 'Review required · ') + instructions.join('; ');
}
