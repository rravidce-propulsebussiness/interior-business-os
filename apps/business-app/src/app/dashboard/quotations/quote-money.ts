export function currencyValue(
  currency: string,
  amount: string | null | undefined,
) {
  const numeric = Number(amount);
  if (amount === null || amount === undefined || !Number.isFinite(numeric))
    return '—';
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(numeric);
  } catch {
    return (
      currency +
      ' ' +
      numeric.toLocaleString('en-IN', { maximumFractionDigits: 0 })
    );
  }
}
