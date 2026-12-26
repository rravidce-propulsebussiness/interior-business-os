/** Keep a saved quotation editable even if its source package was retired.
 * This value is UI-only; the server verifies the historical package against
 * the existing quotation line before accepting a save. */
export const SAVED_PACKAGE_OPTION = '__saved-quotation-package__';

type PackageChoice = { id: string; code: string; name?: string | undefined };
type SavedSchedule = {
  package?:
    | {
        id?: string | undefined;
        code: string;
        name?: string | undefined;
      }
    | undefined;
} | null;

export function initialConstructionPackageSelection(
  activePackages: readonly PackageChoice[],
  saved: SavedSchedule,
  hasCustomQuote: boolean,
  initialMode: 'sft' | 'custom',
  requestedPackageId?: string,
): string {
  if (hasCustomQuote) return 'custom';
  const matches = activePackages.filter((pkg) =>
    saved?.package?.id
      ? pkg.id === saved.package.id
      : Boolean(saved?.package?.name) &&
        pkg.code === saved?.package?.code &&
        pkg.name === saved?.package?.name,
  );
  if (matches.length === 1) return matches[0]!.id;
  // Do not open an empty editor (or silently substitute a new package) for
  // quotations already containing measured floors and customer edits.
  if (saved) return SAVED_PACKAGE_OPTION;
  if (initialMode === 'custom' || requestedPackageId === 'custom')
    return 'custom';
  return (
    activePackages.find((pkg) => pkg.id === requestedPackageId)?.id ??
    (activePackages.length ? '' : 'custom')
  );
}

/** Only the package already captured by this quotation may be reused after
 * retirement. The server independently verifies the saved revision snapshot. */
export function isSavedConstructionPackage(
  saved: SavedSchedule,
  selectedId: string | undefined,
): boolean {
  return Boolean(selectedId && saved?.package?.id === selectedId);
}
