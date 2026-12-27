import { normalizePhoneNumber } from './contact-review.ts';
import type {
  ScopedWorkspaceStore,
  WorkspaceRecord,
} from './workspace-types.ts';
import type { DeviceServices } from '../platform/device-types.ts';

export function confirmedContactPhone(
  row: WorkspaceRecord | null | undefined,
  moduleId: string,
  id: string,
): string | null {
  if (
    (moduleId !== 'leads' && moduleId !== 'customers') ||
    row?.confirmation !== 'server' ||
    row.module !== moduleId ||
    row.id !== id ||
    typeof row.data.phone !== 'string'
  )
    return null;
  try {
    return normalizePhoneNumber(row.data.phone);
  } catch {
    return null;
  }
}

/** Re-read the confirmed record through the scoped store, never a local draft. */
export async function openConfirmedContactDialer(
  store: Pick<ScopedWorkspaceStore, 'get' | 'scope'>,
  devices: Pick<DeviceServices, 'openPhoneDialer'>,
  assertCurrent: () => void,
  moduleId: string,
  id: string,
  displayedPhone: string,
): Promise<void> {
  assertCurrent();
  const row = await store.get(moduleId, id);
  assertCurrent();
  const phone = confirmedContactPhone(row, moduleId, id);
  if (
    !phone ||
    phone !== displayedPhone ||
    !row ||
    row.scope.userId !== store.scope.userId ||
    row.scope.organizationId !== store.scope.organizationId
  )
    throw new Error('The confirmed contact is unavailable or has changed');
  await devices.openPhoneDialer(phone);
}
