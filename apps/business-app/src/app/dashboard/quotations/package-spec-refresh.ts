import { FLOOR_RATE_TITLE } from '../pricing/construction/floor-rate-rules';

type Specification = { title: string; description: string };
/** An explicit refresh replaces matching package rows but preserves custom
 * quote-only rows. Refuse overflow instead of silently dropping specifications. */
export function refreshQuotationPackageSections<T extends Specification>(
  current: readonly T[],
  packageSections: readonly T[],
): T[] {
  const key = (title: string) => title.trim().toLowerCase();
  const source = packageSections.filter((s) => s.title !== FLOOR_RATE_TITLE);
  const titles = new Set(source.map((s) => key(s.title)));
  const custom = current.filter(
    (s) => s.title !== FLOOR_RATE_TITLE && !titles.has(key(s.title)),
  );
  if (source.length + custom.length > 32)
    throw new Error(
      'This quote has custom specifications. Remove enough rows to fit the updated package within 32 specifications.',
    );
  return [...source, ...custom].map((s) => ({ ...s }));
}
