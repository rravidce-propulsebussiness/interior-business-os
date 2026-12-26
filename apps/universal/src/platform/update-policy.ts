export type UpdateActivity = Readonly<{
  activeCall: boolean;
  activeTransaction: boolean;
  dirtyForms: boolean;
  appInactive?: boolean;
}>;
export type UpdateRuntime = Readonly<{
  enabled: boolean;
  url: string | null;
  runtimeVersion: string | null;
  channel: string | null;
  signingCertificateConfigured: boolean;
  signingKeyId: string | null;
  signingCertificateSha256?: string | null;
  antiBrickingEnabled: boolean;
  automaticNativeChecksDisabled: boolean;
}>;
export type AvailableUpdate = Readonly<{
  available: boolean;
  rollback: boolean;
  runtimeVersion: string | null;
  id: string | null;
}>;
export interface UpdateAdapter {
  runtime(): UpdateRuntime;
  check(): Promise<AvailableUpdate>;
  fetch(): Promise<AvailableUpdate>;
  reload(): Promise<void>;
}
export type UpdateStatus = Readonly<{
  state:
    | 'unconfigured'
    | 'deferred'
    | 'checking'
    | 'current'
    | 'downloading'
    | 'ready'
    | 'activating'
    | 'failed'
    | 'stopped';
  reason?: string;
  updateId?: string;
}>;
export type UpdateCoordinatorOptions = Readonly<{
  getActivity: () => UpdateActivity;
  // Must await every local draft/outbox/database write. No data clearing or resubmission occurs here.
  flushLocalWrites: () => Promise<void>;
  now?: () => number;
  minimumCheckIntervalMs?: number;
  onStatus?: (status: UpdateStatus) => void;
}>;

export function updateConfigurationProblem(
  runtime: UpdateRuntime,
): string | null {
  if (!runtime.enabled) return 'Expo Updates is disabled in this binary';
  if (!runtime.url) return 'Production update endpoint is not configured';
  try {
    const url = new URL(runtime.url);
    if (url.protocol !== 'https:' || url.username || url.password)
      return 'A secure update endpoint is required';
  } catch {
    return 'Update endpoint is invalid';
  }
  if (!runtime.runtimeVersion)
    return 'Native runtime compatibility is not configured';
  if (!runtime.channel) return 'Release channel is not configured';
  if (!runtime.signingCertificateConfigured || !runtime.signingKeyId)
    return 'Native update signature verification is not configured';
  if (!runtime.antiBrickingEnabled)
    return 'Expo recovery protection must remain enabled';
  if (!runtime.automaticNativeChecksDisabled)
    return 'Native launch checks must defer to the safe update coordinator';
  return null;
}

export function updateActivityProblem(activity: UpdateActivity): string | null {
  if (activity.appInactive) return 'The app is not in the foreground';
  if (activity.activeCall) return 'An active call is in progress';
  if (activity.activeTransaction)
    return 'A business transaction is in progress';
  if (activity.dirtyForms) return 'An unfinished form is being edited';
  return null;
}

// A checked manifest belongs to a release configuration, not just a runtime.
function releaseIdentity(runtime: UpdateRuntime): string {
  return JSON.stringify([
    runtime.enabled,
    runtime.url,
    runtime.runtimeVersion,
    runtime.channel,
    runtime.signingCertificateConfigured,
    runtime.signingKeyId,
    runtime.signingCertificateSha256 ?? null,
    runtime.antiBrickingEnabled,
    runtime.automaticNativeChecksDisabled,
  ]);
}

export function createUpdateCoordinator(
  adapter: UpdateAdapter,
  options: UpdateCoordinatorOptions,
) {
  const now = options.now ?? Date.now;
  const interval = options.minimumCheckIntervalMs ?? 3_600_000;
  if (!Number.isSafeInteger(interval) || interval < 60_000)
    throw new Error('Update polling interval must be at least one minute');
  let status: UpdateStatus = {
    state: 'unconfigured',
    reason:
      updateConfigurationProblem(adapter.runtime()) ??
      'Updates have not been checked',
  };
  let lastCheck: number | null = null;
  let lastCheckIdentity: string | null = null;
  let staged: { update: AvailableUpdate; identity: string } | null = null;
  let stopped = false;
  let reloadRequested = false;
  let checking: Promise<UpdateStatus> | null = null;
  let activating: Promise<UpdateStatus> | null = null;
  function report(value: UpdateStatus): UpdateStatus {
    status = value;
    try {
      options.onStatus?.(status);
    } catch {
      /* UI observers cannot change release behavior. */
    }
    return status;
  }
  function gate(expectedIdentity?: string): UpdateStatus | null {
    if (stopped)
      return report({
        state: 'stopped',
        reason: 'Update coordinator is closed',
      });
    const runtime = adapter.runtime();
    const identity = releaseIdentity(runtime);
    if (
      (expectedIdentity !== undefined && expectedIdentity !== identity) ||
      (staged !== null && staged.identity !== identity)
    ) {
      staged = null;
      lastCheck = null;
      lastCheckIdentity = null;
      return report({
        state: 'failed',
        reason:
          'Update configuration changed; a new verified check is required',
      });
    }
    const configuration = updateConfigurationProblem(runtime);
    if (configuration)
      return report({ state: 'unconfigured', reason: configuration });
    const busy = updateActivityProblem(options.getActivity());
    if (busy) return report({ state: 'deferred', reason: busy });
    return null;
  }
  function compatible(update: AvailableUpdate): boolean {
    return (
      typeof update.id === 'string' &&
      update.id.trim().length > 0 &&
      (update.rollback ? update.id === 'embedded' : update.id !== 'embedded') &&
      Boolean(update.runtimeVersion) &&
      update.runtimeVersion === adapter.runtime().runtimeVersion
    );
  }
  async function checkAndStage(force: boolean): Promise<UpdateStatus> {
    if (reloadRequested) return status;
    const blocked = gate();
    if (blocked) return blocked;
    if (staged)
      return report({
        state: 'ready',
        updateId: staged.update.id ?? undefined,
      });
    const identity = releaseIdentity(adapter.runtime());
    if (lastCheckIdentity !== identity) lastCheck = null;
    const time = now();
    if (!Number.isSafeInteger(time) || time < 0)
      return report({ state: 'failed', reason: 'Invalid update clock' });
    if (
      !force &&
      lastCheck !== null &&
      time >= lastCheck &&
      time - lastCheck < interval
    )
      return status;
    lastCheck = time;
    lastCheckIdentity = identity;
    try {
      report({ state: 'checking' });
      const beforeCheck = gate(identity);
      if (beforeCheck) {
        lastCheck = null;
        return beforeCheck;
      }
      const available = await adapter.check();
      const afterCheck = gate(identity);
      if (afterCheck) {
        // A call or edit interrupted the check before a download was possible.
        // Allow the next safe poll to revalidate the manifest immediately.
        if (afterCheck.state === 'deferred') lastCheck = null;
        return afterCheck;
      }
      if (!available.available && !available.rollback)
        return report({ state: 'current' });
      if (!compatible(available))
        return report({
          state: 'failed',
          reason:
            'Available update lacks a valid identity or compatible native runtime',
        });
      report({ state: 'downloading' });
      const beforeFetch = gate(identity);
      if (beforeFetch) {
        lastCheck = null;
        return beforeFetch;
      }
      // Expo verifies the signed manifest/assets in the configured native updates module.
      const downloaded = await adapter.fetch();
      // A downloaded candidate is usable only under the checked configuration.
      if (stopped) return report({ state: 'stopped' });
      if (releaseIdentity(adapter.runtime()) !== identity)
        return gate(identity) ?? report({ state: 'failed' });
      if (
        (!downloaded.available && !downloaded.rollback) ||
        !compatible(downloaded) ||
        downloaded.id !== available.id ||
        downloaded.rollback !== available.rollback
      ) {
        return report({
          state: 'failed',
          reason:
            'Downloaded update does not match the checked identity and runtime',
        });
      }
      staged = { update: { ...downloaded }, identity };
      const afterDownload = gate(identity);
      return (
        afterDownload ??
        report({ state: 'ready', updateId: downloaded.id ?? undefined })
      );
    } catch {
      return stopped
        ? report({ state: 'stopped' })
        : report({
            state: 'failed',
            reason:
              'Update check or verified download failed; the installed app remains active',
          });
    }
  }
  async function activate(): Promise<UpdateStatus> {
    if (reloadRequested) return status;
    const blocked = gate();
    if (blocked) return blocked;
    const candidate = staged;
    if (!candidate) return status;
    if (!compatible(candidate.update))
      return report({
        state: 'failed',
        reason: 'Staged update runtime no longer matches this binary',
      });
    try {
      await options.flushLocalWrites();
      const afterFlush = gate(candidate.identity);
      if (afterFlush) return afterFlush;
      if (staged !== candidate || !compatible(candidate.update))
        return report({
          state: 'failed',
          reason: 'Staged update changed before activation',
        });
      report({
        state: 'activating',
        updateId: candidate.update.id ?? undefined,
      });
      const beforeReload = gate(candidate.identity);
      if (beforeReload) return beforeReload;
      if (staged !== candidate || !compatible(candidate.update))
        return report({
          state: 'failed',
          reason: 'Staged update changed before reload',
        });
      reloadRequested = true;
      await adapter.reload();
      return status;
    } catch {
      reloadRequested = false;
      return stopped
        ? report({ state: 'stopped' })
        : report({
            state: 'failed',
            reason: 'Update activation was stopped; local work was retained',
          });
    }
  }
  return {
    getStatus: () => status,
    getConfiguration: () => ({ ...adapter.runtime() }),
    checkAndStage(force = false): Promise<UpdateStatus> {
      if (checking) return checking;
      // Install the shared promise before any status observer can re-enter.
      checking = Promise.resolve()
        .then(() => checkAndStage(force))
        .finally(() => {
          checking = null;
        });
      return checking;
    },
    activateWhenSafe(): Promise<UpdateStatus> {
      if (activating) return activating;
      activating = Promise.resolve()
        .then(activate)
        .finally(() => {
          activating = null;
        });
      return activating;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      staged = null;
      report({ state: 'stopped' });
    },
  };
}
export type UpdateCoordinator = ReturnType<typeof createUpdateCoordinator>;
