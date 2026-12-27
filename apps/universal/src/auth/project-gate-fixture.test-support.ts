import { vi } from 'vitest';
import {
  projectGateAdmissionFixture,
  projectGateIds,
  projectGateV2Fixture,
} from '../../../../packages/core/src/universal-project-gate-admission.test-support';
import type {
  UniversalProjectGateAdmission,
  UniversalProjectGatePurpose,
} from '@business-os/core/universal-project-gate-admission';
import type { ScopedWorkspaceStore } from '../data/workspace-types';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import { configuration } from './lead-read-v2-fixture.test-support';
import {
  ProjectGateAdmissionTransport,
  type ProjectGateReadAdmission,
} from './project-gate-admission-transport';
import type { UniversalFetch } from './scoped-api';
import { SessionEpoch } from './session-epoch';

export {
  projectGateAdmissionFixture,
  projectGateIds,
  projectGateV2Fixture,
  configuration,
};
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
/** Synthetic transport services only; no provider or server authority. */
export function projectAuthFixture() {
  const epoch = new SessionEpoch();
  epoch.set(projectGateIds.user, projectGateIds.organization);
  let clock = 1000;
  let sequence = 0;
  let foreground = true;
  const listeners = new Set<() => void>();
  const lifecycle: AdmissionLifecycle = {
    isForeground: () => foreground,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const getAccessToken = vi.fn(async () => 'fixture.access.token');
  const wire = (url: string): UniversalProjectGateAdmission => {
    const query = new URL(url).searchParams;
    const value = projectGateAdmissionFixture(
      query.get('purpose') as UniversalProjectGatePurpose,
    );
    const projectId = query.get('projectId')!;
    value.requestId = query.get('requestId')!;
    value.authority.target.projectId = projectId;
    value.authority.readAuthority.target.projectId = projectId;
    value.authority.readAuthority.capabilities[0].scope.projectId = projectId;
    value.authority.capabilities[0].scope.projectId = projectId;
    value.snapshot.scope.projectId = projectId;
    value.snapshot.records[0].id = projectId;
    return value;
  };
  const request = vi.fn<UniversalFetch>(async (url) =>
    Response.json(wire(url)),
  );
  const requestId = vi.fn(
    () => '99999999-9999-4999-8999-' + String(++sequence).padStart(12, '0'),
  );
  const tokens = { scope: epoch, getAccessToken };
  const dependencies = {
    lifecycle,
    requestId,
    request,
    monotonic: () => clock,
  };
  const transport = new ProjectGateAdmissionTransport(
    configuration,
    tokens,
    dependencies,
  );
  return {
    epoch,
    lifecycle,
    request,
    requestId,
    getAccessToken,
    tokens,
    dependencies,
    transport,
    wire,
    create: () =>
      new ProjectGateAdmissionTransport(configuration, tokens, dependencies),
    transition(value: boolean) {
      foreground = value;
      for (const listener of [...listeners]) listener();
    },
    clock(value: number) {
      clock = value;
    },
    listenerCount: () => listeners.size,
  };
}
export function projectStoreFixture(parent: ProjectGateReadAdmission) {
  const snapshots: unknown[] = [];
  const store = {
    mode: 'verified',
    scope: parent.options.scope,
    isActive: () => true,
    cursor: vi.fn(async () => null),
    can: (action: string, module: string, target?: { projectId?: string }) =>
      module === 'projects' &&
      target?.projectId === parent.projectId &&
      ['record:read', 'projection:replace'].includes(action),
    replaceSnapshot: vi.fn(async (value: unknown, guard: () => void) => {
      guard();
      snapshots.push(value);
      guard();
    }),
  } as unknown as ScopedWorkspaceStore;
  return { store, snapshots };
}
