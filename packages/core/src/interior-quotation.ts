const dimension = /^(?:[1-9]\d{0,3}|0)(?:\.\d{1,2})?$/;

function hundredths(raw: string): bigint {
  if (!dimension.test(raw)) throw new Error('Invalid interior dimension');
  const [whole = '0', fraction = ''] = raw.split('.');
  const value = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
  if (value <= 0n) throw new Error('Positive interior dimension required');
  return value;
}

/** The saved line quantity is rounded to two decimal places before its selling
 * rate is applied. Website, packaged preview and server use this same rule. */
export function interiorAreaSqft(length: string, width: string): string {
  const quantity = (hundredths(length) * hundredths(width) + 50n) / 100n;
  return (
    (quantity / 100n).toString() +
    '.' +
    (quantity % 100n).toString().padStart(2, '0')
  );
}
