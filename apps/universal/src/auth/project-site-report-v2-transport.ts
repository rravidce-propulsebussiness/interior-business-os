import {
  decodeUniversalProjectSiteReportV2Request,
  decodeUniversalProjectSiteReportV2Response,
  type UniversalProjectSiteReportV2Request,
} from '@business-os/core/universal-project-site-report-admission';
import { UNIVERSAL_SITE_REPORT_RESPONSE_MAX_BYTES } from '@business-os/core/universal-project-site-report';
import type { Entry, ExactReceipt } from '../data/outbox';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import type { AuthConfiguration } from './config';
import { AuthClientError } from './errors';
import { RetainedCommandHttpTransport } from './retained-command-http-transport';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';

export type ProjectSiteReportRequestAuthority = Readonly<{
  origin: UniversalProjectSiteReportV2Request['origin'];
  expected: UniversalProjectSiteReportV2Request['expected'];
  assertCurrent(): void;
  subscribeRetirement(listener: () => void): () => void;
}>;
export type ProjectSiteReportRequestAuthorityResolver = (
  entry: Entry,
  action: 'commit' | 'receipt',
) => ProjectSiteReportRequestAuthority;
type Prepared = Readonly<{
  original: UniversalProjectSiteReportV2Request['original'];
  wire: UniversalProjectSiteReportV2Request;
  envelope: string;
  assertAuthority(): void;
  subscribeAuthority(listener: () => void): () => void;
}>;

/** Report codec over the existing retained-command HTTP lifecycle. The shared
 * controller supplies a live report child for this exact immutable original;
 * a saved fingerprint, context response or gate grant cannot authorize it. */
export class ProjectSiteReportV2Transport extends RetainedCommandHttpTransport<Prepared> {
  constructor(
    configuration: AuthConfiguration,
    tokens: ScopedTokenSource,
    lifecycle: AdmissionLifecycle,
    resolveAuthority: ProjectSiteReportRequestAuthorityResolver,
    request: UniversalFetch = (url, init) => fetch(url, init),
  ) {
    super(
      configuration,
      tokens,
      lifecycle,
      {
        prepare(entry, action): Prepared {
          const snapshot = Object.freeze({
            ...entry,
            scope: Object.freeze({ ...entry.scope }),
          });
          if (typeof resolveAuthority !== 'function')
            throw new AuthClientError('FORBIDDEN');
          const authority = resolveAuthority(snapshot, action);
          if (
            typeof authority?.assertCurrent !== 'function' ||
            typeof authority.subscribeRetirement !== 'function'
          )
            throw new AuthClientError('FORBIDDEN');
          const assertAuthority = authority.assertCurrent.bind(authority);
          const subscribeAuthority =
            authority.subscribeRetirement.bind(authority);
          assertAuthority();
          const parsed = decodeUniversalProjectSiteReportV2Request(
            {
              version: 2,
              original: {
                scope: snapshot.scope,
                id: snapshot.id,
                operation: snapshot.operation,
                body: snapshot.body,
              },
              origin: authority.origin,
              expected: authority.expected,
            },
            action,
          );
          const wire = Object.freeze({
            ...parsed,
            original: Object.freeze({
              ...parsed.original,
              scope: Object.freeze({ ...parsed.original.scope }),
            }),
            origin: Object.freeze({ ...parsed.origin }),
            expected: Object.freeze({ ...parsed.expected }),
          });
          assertAuthority();
          return {
            original: wire.original,
            wire,
            envelope: JSON.stringify(wire),
            assertAuthority,
            subscribeAuthority,
          };
        },
        readReceipt(raw, prepared): ExactReceipt | null {
          const value = decodeUniversalProjectSiteReportV2Response(
            raw,
            prepared.wire,
          );
          if (value.outcome === 'unknown') return null;
          return Object.freeze({
            ...prepared.original,
            receipt: JSON.stringify(value.receipt),
          });
        },
        paths: {
          commit: '/api/universal/project-site-report/v2/commit',
          receipt: '/api/universal/project-site-report/v2/receipt',
        },
        responseMaxBytes: UNIVERSAL_SITE_REPORT_RESPONSE_MAX_BYTES,
      },
      request,
    );
  }
}
