import { vi } from 'vitest';
import {
  leadCreateIds,
  leadCreateScope,
  leadCreateBody,
  leadCreateAdmissionFixture,
} from '../../../../packages/core/src/universal-lead-create.test-support';
import {
  universalLeadCreateExpected,
  universalLeadCreateOrigin,
  type UniversalLeadCreateAdmission,
  type UniversalLeadCreatePurpose,
} from '@business-os/core/universal-lead-create-admission';
import type { UniversalLeadCreateRequest } from '@business-os/core/universal-lead-create';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import {
  bootstrapFixture,
  configuration,
} from './lead-read-v2-fixture.test-support';
import { LeadReadV2Transport } from './lead-read-v2-transport';
import { LeadCreateAdmissionTransport } from './lead-create-admission-transport';
import type { UniversalFetch } from './scoped-api';
import { SessionEpoch } from './session-epoch';

export {
  leadCreateIds,
  leadCreateScope,
  leadCreateBody,
  leadCreateAdmissionFixture,
  configuration,
};
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
export function leadCreateWire(
  purpose: 'command' | 'receipt-recovery' = 'command',
): UniversalLeadCreateRequest {
  return {
    version: 1,
    original: {
      scope: { ...leadCreateScope },
      id: leadCreateIds.submission,
      operation: 'lead_create',
      body: JSON.stringify(leadCreateBody(), null, 2),
    },
    origin: universalLeadCreateOrigin(leadCreateAdmissionFixture('command')),
    expected: universalLeadCreateExpected(leadCreateAdmissionFixture(purpose)),
  };
}
export function leadAuthPorts() {
  const epoch = new SessionEpoch();
  epoch.set(leadCreateIds.user, leadCreateIds.org);
  let clock = 1000,
    sequence = 0,
    foreground = true;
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
  const requestId = vi.fn(
    () => '99999999-9999-4999-8999-' + String(++sequence).padStart(12, '0'),
  );
  return {
    epoch,
    lifecycle,
    getAccessToken,
    requestId,
    tokens: { scope: epoch, getAccessToken },
    monotonic: () => clock,
    setClock(value: number) {
      clock = value;
    },
    transition(value: boolean) {
      foreground = value;
      for (const listener of [...listeners]) listener();
    },
    listenerCount: () => listeners.size,
  };
}
/** Actual read-v2/client composition with synthetic HTTP; no provider access. */
export async function leadCreateAuthFixture() {
  const f = leadAuthPorts();
  const readRequest = vi.fn<UniversalFetch>(async (url) => {
    const value = bootstrapFixture();
    value.requestId = new URL(url).searchParams.get('requestId')!;
    value.authority = leadCreateAdmissionFixture().authority.readAuthority;
    value.snapshot.records = [];
    value.snapshot.recordCount = 0;
    return Response.json(value);
  });
  const parent = await new LeadReadV2Transport(configuration, f.tokens, {
    lifecycle: f.lifecycle,
    requestId: f.requestId,
    monotonic: f.monotonic,
    request: readRequest,
  }).load();
  const wire = (url: string): UniversalLeadCreateAdmission => {
    const q = new URL(url).searchParams;
    const value = leadCreateAdmissionFixture(
      q.get('purpose') as UniversalLeadCreatePurpose,
    );
    value.requestId = q.get('requestId')!;
    if (value.purpose === 'command' || value.purpose === 'receipt-recovery') {
      value.authority.target.draftId = q.get('draftId')!;
      value.authority.capabilities[0].scope.id = q.get('draftId')!;
    }
    return value;
  };
  const request = vi.fn<UniversalFetch>(async (url) =>
    Response.json(wire(url)),
  );
  const create = () =>
    new LeadCreateAdmissionTransport(configuration, f.tokens, parent, {
      lifecycle: f.lifecycle,
      requestId: f.requestId,
      monotonic: f.monotonic,
      request,
    });
  f.getAccessToken.mockClear();
  return {
    ...f,
    parent,
    readRequest,
    wire,
    request,
    create,
    transport: create(),
  };
}
