const version = /^[a-f0-9]{64}$/;

export function retainedWorkflowSource(value: unknown): string {
  if (typeof value !== 'string') return 'unbound';
  return value === 'missing' || version.test(value) ? value : 'unbound';
}

/** Missing means the server confirmed the complete industry inventory.
 * An older cached payload without that inventory is not a new industry. */
export function currentWorkflowSource(
  versions: Record<string, string> | undefined,
  industry: string,
): string {
  if (!versions) return 'unbound';
  return Object.hasOwn(versions, industry)
    ? retainedWorkflowSource(versions[industry])
    : 'missing';
}

export function workflowSourceConflict(
  retained: string | undefined,
  current: string,
): boolean {
  if (retained === undefined) return false;
  return (
    retained === 'unbound' || current === 'unbound' || retained !== current
  );
}
