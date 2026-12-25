import type { TenantAccessContext } from '@business-os/core';
import type { AuthConfiguration } from './config';
import { AuthClientError } from './errors';
import type {
  SessionEpoch} from './session-epoch';
import {
  validIdentity,
  type SessionScope,
} from './session-epoch';

export const directoryEntities = [
  'leads',
  'customers',
  'projects',
  'quotations',
  'boq',
  'cutlist',
  'invoices',
] as const;
export type DirectoryEntity = (typeof directoryEntities)[number];
export type Pagination = Readonly<{
  nextCursor: string | null;
  hasMore: boolean;
}>;
export type OrganizationChoice = Readonly<{
  id: string;
  name: string;
  slug: string;
  status: string;
  membershipId: string;
}>;
export type SessionDirectory = Readonly<{
  version: 1;
  user: { id: string; email?: string };
  organizations: OrganizationChoice[];
  pagination: Pagination;
  activeContext: TenantAccessContext | null;
}>;
export type DirectoryRecord = Readonly<
  Record<string, unknown> & {
    id: string;
    organization_id: string;
    version: number;
    updated_at: string;
  }
>;
export type DirectoryPage = Readonly<{
  version: 1;
  scope: { userId: string; organizationId: string };
  entity: DirectoryEntity;
  records: DirectoryRecord[];
  pagination: Pagination;
  snapshot: {
    kind: 'directory-page';
    complete: false;
    deletionsAuthoritative: false;
  };
}>;
export interface ScopedTokenSource {
  readonly scope: SessionEpoch;
  getAccessToken(scope: SessionScope): Promise<string>;
}
export type UniversalFetch = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

const maxResponseBytes = 2 * 1024 * 1024;
const maxCursorLength = 1024;
const opaqueCursor = /^[A-Za-z0-9_-]+$/;
const encoder = new TextEncoder();

function invalid(): never {
  throw new AuthClientError('INVALID_RESPONSE');
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return invalid();
  return value as Record<string, unknown>;
}
function text(value: unknown, max = 256): string {
  if (typeof value !== 'string' || !value.length || value.length > max)
    return invalid();
  return value;
}
function pagination(value: unknown): Pagination {
  const page = object(value);
  if (
    typeof page.hasMore !== 'boolean' ||
    (page.nextCursor !== null &&
      (typeof page.nextCursor !== 'string' ||
        page.nextCursor.length > maxCursorLength ||
        !opaqueCursor.test(page.nextCursor))) ||
    page.hasMore !== (page.nextCursor !== null)
  )
    return invalid();
  return {
    hasMore: page.hasMore,
    nextCursor: page.nextCursor as string | null,
  };
}
function strings(value: unknown, max: number): string[] {
  if (!Array.isArray(value) || value.length > max) return invalid();
  return value.map((item) => text(item));
}
function accessContext(
  value: unknown,
  scope: SessionScope,
  organizationId?: string,
): TenantAccessContext | null {
  if (value === null && organizationId === undefined) return null;
  const context = object(value);
  if (
    !organizationId ||
    context.userId !== scope.userId ||
    context.organizationId !== organizationId ||
    context.membershipStatus !== 'active' ||
    !Array.isArray(context.grants) ||
    context.grants.length > 2000
  )
    return invalid();
  const grants = context.grants.map((item) => {
    const grant = object(item);
    const grantScope = object(grant.scope);
    const permission = text(grant.permission);
    if (grantScope.kind === 'organization')
      return { permission, scope: { kind: 'organization' as const } };
    if (grantScope.kind === 'branch' && validIdentity(grantScope.branchId))
      return {
        permission,
        scope: { kind: 'branch' as const, branchId: grantScope.branchId },
      };
    return invalid();
  });
  return {
    userId: scope.userId!,
    organizationId,
    membershipStatus: 'active',
    grants,
    entitlements: strings(context.entitlements, 300),
    ...(context.industryKeys === undefined
      ? {}
      : { industryKeys: strings(context.industryKeys, 100) }),
  };
}

function readSession(
  value: unknown,
  scope: SessionScope,
  organizationId?: string,
): SessionDirectory {
  const response = object(value);
  const user = object(response.user);
  if (
    response.version !== 1 ||
    user.id !== scope.userId ||
    !Array.isArray(response.organizations) ||
    response.organizations.length > 50
  )
    return invalid();
  const ids = new Set<string>();
  const organizations = response.organizations.map((item) => {
    const organization = object(item);
    if (
      !validIdentity(organization.id) ||
      !validIdentity(organization.membershipId) ||
      ids.has(organization.id)
    )
      return invalid();
    ids.add(organization.id);
    return {
      id: organization.id,
      membershipId: organization.membershipId,
      name: text(organization.name, 512),
      slug: text(organization.slug),
      status: text(organization.status, 64),
    };
  });
  return {
    version: 1,
    user: {
      id: scope.userId!,
      ...(user.email === undefined ? {} : { email: text(user.email, 320) }),
    },
    organizations,
    pagination: pagination(response.pagination),
    activeContext: accessContext(response.activeContext, scope, organizationId),
  };
}

function readDirectory(
  value: unknown,
  scope: SessionScope,
  entity: DirectoryEntity,
  pageSize: number,
): DirectoryPage {
  const response = object(value);
  const receivedScope = object(response.scope);
  const snapshot = object(response.snapshot);
  if (
    response.version !== 1 ||
    response.entity !== entity ||
    receivedScope.userId !== scope.userId ||
    receivedScope.organizationId !== scope.organizationId ||
    !Array.isArray(response.records) ||
    response.records.length > pageSize ||
    snapshot.kind !== 'directory-page' ||
    snapshot.complete !== false ||
    snapshot.deletionsAuthoritative !== false
  )
    return invalid();
  const ids = new Set<string>();
  const records = response.records.map((item) => {
    const record = object(item);
    if (
      !validIdentity(record.id) ||
      ids.has(record.id) ||
      record.organization_id !== scope.organizationId ||
      !Number.isSafeInteger(record.version) ||
      Number(record.version) < 0 ||
      typeof record.updated_at !== 'string' ||
      record.updated_at.length > 64 ||
      !Number.isFinite(Date.parse(record.updated_at))
    )
      return invalid();
    ids.add(record.id);
    return record as DirectoryRecord;
  });
  return {
    version: 1,
    scope: { userId: scope.userId!, organizationId: scope.organizationId! },
    entity,
    records,
    pagination: pagination(response.pagination),
    snapshot: {
      kind: 'directory-page',
      complete: false,
      deletionsAuthoritative: false,
    },
  };
}

async function boundedJson(response: Response): Promise<unknown> {
  if (
    !/^application\/json(?:\s*;|$)/i.test(
      response.headers.get('content-type') ?? '',
    )
  )
    return invalid();
  const declared = response.headers.get('content-length');
  if (
    declared !== null &&
    (!/^\d+$/.test(declared) || Number(declared) > maxResponseBytes)
  )
    return invalid();
  let content = '';
  // Browser streams can be bounded while reading. RN's fetch may expose only
  // text(); that fallback still rejects oversized data before parsing/caching.
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > maxResponseBytes) {
          await reader.cancel();
          return invalid();
        }
        content += decoder.decode(chunk.value, { stream: true });
      }
      content += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  } else {
    content = await response.text();
    if (encoder.encode(content).byteLength > maxResponseBytes) return invalid();
  }
  try {
    return JSON.parse(content, (key, value: unknown) => {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor')
        return invalid();
      return value;
    });
  } catch {
    return invalid();
  }
}

/** Explicit GETs only: no command dispatch, automatic retry or mutation replay. */
export class ScopedApiTransport {
  constructor(
    private readonly configuration: AuthConfiguration,
    private readonly tokens: ScopedTokenSource,
    private readonly request: UniversalFetch = (url, init) => fetch(url, init),
  ) {}

  session(
    input: { organizationId?: string; cursor?: string } = {},
  ): Promise<SessionDirectory> {
    const scope = this.tokens.scope.capture();
    if (
      input.organizationId !== undefined &&
      (!validIdentity(input.organizationId) ||
        input.organizationId !== scope.organizationId)
    )
      return Promise.reject(new AuthClientError('SESSION_CHANGED'));
    return this.get('session', input, scope, (value) =>
      readSession(value, scope, input.organizationId),
    );
  }

  records(input: {
    organizationId: string;
    entity: DirectoryEntity;
    pageSize?: number;
    cursor?: string;
  }): Promise<DirectoryPage> {
    const scope = this.tokens.scope.capture();
    const pageSize = input.pageSize ?? 50;
    if (
      !validIdentity(input.organizationId) ||
      input.organizationId !== scope.organizationId
    )
      return Promise.reject(new AuthClientError('SESSION_CHANGED'));
    if (
      !directoryEntities.includes(input.entity) ||
      !Number.isSafeInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    )
      return Promise.reject(new AuthClientError('VALIDATION_FAILED'));
    return this.get(
      'records',
      { ...input, pageSize: String(pageSize) },
      scope,
      (value) => readDirectory(value, scope, input.entity, pageSize),
    );
  }

  private async get<T>(
    path: 'session' | 'records',
    query: Record<string, string | undefined>,
    scope: SessionScope,
    parse: (value: unknown) => T,
  ): Promise<T> {
    if (!this.configuration.enabled) throw new AuthClientError('UNAVAILABLE');
    if (!scope.userId) throw new AuthClientError('AUTHENTICATION_FAILED');
    if (
      query.cursor !== undefined &&
      (!opaqueCursor.test(query.cursor) ||
        query.cursor.length > (path === 'session' ? 512 : maxCursorLength))
    )
      throw new AuthClientError('VALIDATION_FAILED');
    const url = new URL(
      `/api/universal/${path}`,
      this.configuration.config.apiOrigin,
    );
    for (const [key, value] of Object.entries(query))
      if (value !== undefined) url.searchParams.set(key, value);
    const controller = new AbortController();
    const unsubscribe = this.tokens.scope.subscribe(() => {
      if (!this.tokens.scope.isCurrent(scope)) controller.abort();
    });
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const token = await this.tokens.getAccessToken(scope);
      if (!this.tokens.scope.isCurrent(scope))
        throw new AuthClientError('SESSION_CHANGED');
      if (controller.signal.aborted)
        throw new AuthClientError('NETWORK_UNAVAILABLE');
      const response = await this.request(url.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      });
      if (!this.tokens.scope.isCurrent(scope))
        throw new AuthClientError('SESSION_CHANGED');
      if (!response.ok) {
        if (response.status === 401)
          throw new AuthClientError('AUTHENTICATION_FAILED');
        if (response.status === 403) throw new AuthClientError('FORBIDDEN');
        if (response.status === 400)
          throw new AuthClientError('VALIDATION_FAILED');
        throw new AuthClientError('NETWORK_UNAVAILABLE');
      }
      const value = parse(await boundedJson(response));
      if (!this.tokens.scope.isCurrent(scope))
        throw new AuthClientError('SESSION_CHANGED');
      if (controller.signal.aborted)
        throw new AuthClientError('NETWORK_UNAVAILABLE');
      return value;
    } catch (error) {
      if (!this.tokens.scope.isCurrent(scope))
        throw new AuthClientError('SESSION_CHANGED');
      if (error instanceof AuthClientError) throw error;
      throw new AuthClientError('NETWORK_UNAVAILABLE');
    } finally {
      clearTimeout(timeout);
      unsubscribe();
    }
  }
}
