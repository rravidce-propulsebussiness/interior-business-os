/**
 * Optional dashboard reads must not hold up the authenticated workspace.
 * Required user, company, and permission checks remain outside this helper.
 * A late rejection is observed even after the deadline, so it cannot become
 * an unhandled promise rejection or mutate a later render.
 */
export async function optionalRead<T>(
  value: PromiseLike<T>,
  timeoutMs = 8000,
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(value).catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
