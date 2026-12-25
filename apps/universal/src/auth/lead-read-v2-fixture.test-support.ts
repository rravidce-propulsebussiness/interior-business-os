import type {
  UniversalLeadReadV2Bootstrap,
  UniversalLeadReadV2Delta,
  UniversalLeadReadV2DeltaRequest,
} from '@business-os/core/universal-lead-read-v2';
import {
  leadReadFixture,
  leadReadFixtureIds,
} from '../../../../tests/fixtures/universal-lead-snapshot';
import type { AuthConfiguration } from './config';

export const ids = leadReadFixtureIds;
export const configuration: AuthConfiguration = {
  enabled: true,
  config: {
    environment: 'staging',
    apiOrigin: 'https://staging.example.test',
    supabaseUrl: 'https://testprojectref.supabase.co',
    projectRef: 'testprojectref',
    publishableKey: 'sb_publishable_fixture',
    googleWebClientId: null,
    googleIosClientId: null,
  },
};
/** Synthetic wire data only; this helper supplies no authenticated issuer proof. */
export function bootstrapFixture(): UniversalLeadReadV2Bootstrap {
  const old = leadReadFixture();
  return {
    ...old,
    version: 2,
    authority: {
      ...old.authority,
      issuer: 'business-os/universal-lead-read-v2',
      fingerprint: 'b'.repeat(64),
      epochs: { authorization: 'c'.repeat(64), staging: ids.membership },
    },
  };
}
export function deltaRequest(url: string): UniversalLeadReadV2DeltaRequest {
  const query = new URL(url).searchParams;
  return {
    version: 2,
    requestId: query.get('requestId')!,
    scope: { userId: ids.user, organizationId: query.get('organizationId')! },
    expected: {
      cursor: {
        generation: query.get('generation')!,
        revision: query.get('afterRevision')!,
      },
      authorityFingerprint: query.get('authorityFingerprint')!,
      epochs: {
        authorization: query.get('authorizationEpoch')!,
        staging: query.get('stagingEpoch')!,
      },
    },
    limit: Number(query.get('limit')),
  };
}
export function deltaFixture(
  url: string,
  changes = true,
): UniversalLeadReadV2Delta {
  const input = deltaRequest(url);
  const bootstrap = bootstrapFixture();
  const after = BigInt(input.expected.cursor.revision);
  const next = String(after + (changes ? 1n : 0n));
  return {
    ...input,
    authority: structuredClone(bootstrap.authority),
    delta: {
      kind: 'delta',
      domain: 'lead',
      projection: 'lead-root-v1',
      complete: true,
      deletionsAuthoritative: true,
      cursor: { generation: input.expected.cursor.generation, revision: next },
      floorRevision: '0',
      headRevision: next,
      hasMore: false,
      changeCount: changes ? 1 : 0,
      changes: changes
        ? [{ recordId: ids.record, revision: next, action: 'upsert' }]
        : [],
      recordCount: changes ? 1 : 0,
      records: changes
        ? [
            {
              ...bootstrap.snapshot.records[0]!,
              version: 2,
              name: 'Updated through a proven delta',
              branch_id: ids.other,
            },
          ]
        : [],
    },
  };
}
export function resetFixture(url: string): UniversalLeadReadV2Delta {
  const input = deltaRequest(url);
  return {
    ...input,
    authority: bootstrapFixture().authority,
    delta: {
      kind: 'reset-required',
      domain: 'lead',
      projection: 'lead-root-v1',
      complete: false,
      deletionsAuthoritative: false,
      reason: 'generation-changed',
      observedCursor: { generation: ids.membership, revision: '0' },
      floorRevision: '0',
    },
  };
}
