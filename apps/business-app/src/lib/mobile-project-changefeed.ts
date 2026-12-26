import 'server-only';
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import type { serverServices } from '@business-os/auth/server';
import { z } from 'zod';
import { DomainError } from '@business-os/shared';

export type ProjectWorkspaceFeedClient = Awaited<
  ReturnType<typeof serverServices>
>['client'];
export const projectWorkspaceCheckpointSchema = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
const uuid = z.uuid().refine((value) => value === value.toLowerCase());
const revision = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,18})$/)
  .refine((value) => BigInt(value) <= 9223372036854775807n);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const instant = z.iso.datetime({ offset: true });
const contextSchema = z
  .object({
    schemaVersion: z.literal(1),
    actor_id: uuid,
    organization_id: uuid,
    project_id: uuid,
    readable: z.boolean(),
    complete: z.boolean(),
    source: uuid.nullable(),
    change: uuid.nullable(),
    revision: revision.nullable(),
    floor: revision.nullable(),
    tenant: uuid.nullable(),
    global: uuid.nullable(),
    observed_at: instant,
    expires_at: instant.nullable(),
    grant_expires_at: instant.nullable(),
  })
  .strict();
type Context = z.infer<typeof contextSchema>;
const payloadSchema = z
  .object({
    format: z.literal('project-workspace-feed-v1'),
    scope: z.string(),
    module: z.string(),
    source: uuid,
    change: uuid,
    revision,
    tenant: uuid,
    global: uuid,
    projection: hash,
    authority: hash,
    version: hash,
    expiresAt: instant,
  })
  .strict();
type Payload = z.infer<typeof payloadSchema>;
const processProjection = randomUUID();
const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
function projection() {
  return digest(
    'project-workspace-feed-v1\0' +
      (process.env.NEXT_DEPLOYMENT_ID?.trim() || processProjection),
  );
}
function secret() {
  return (
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    null
  );
}
function signature(value: string, key: string) {
  return createHmac('sha256', key)
    .update('business-os/project-workspace-checkpoint/v1\0')
    .update(value)
    .digest();
}
function decode(value: string | undefined, key: string | null): Payload | null {
  if (!key || !projectWorkspaceCheckpointSchema.safeParse(value).success)
    return null;
  try {
    const [body, mac] = value!.split('.');
    const supplied = Buffer.from(mac!, 'base64url');
    if (supplied.toString('base64url') !== mac) return null;
    const expected = signature(body!, key);
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    )
      return null;
    const bytes = Buffer.from(body!, 'base64url');
    if (bytes.toString('base64url') !== body) return null;
    return payloadSchema.parse(JSON.parse(bytes.toString('utf8')));
  } catch {
    return null;
  }
}
function encode(value: Payload, key: string) {
  const body = Buffer.from(JSON.stringify(payloadSchema.parse(value))).toString(
    'base64url',
  );
  return projectWorkspaceCheckpointSchema.parse(
    body + '.' + signature(body, key).toString('base64url'),
  );
}
const unavailable =
  'The complete project refresh could not be confirmed. Its previous saved copy remains held.';
export type ProjectWorkspaceFeedStart = Readonly<{
  state: 'load' | 'unchanged' | 'retired';
  reset: boolean;
  checkpoint?: string;
}>;
type Input = {
  client: ProjectWorkspaceFeedClient;
  actorId: string;
  organizationId: string;
  projectId: string;
  module: string;
  version: string;
  checkpoint?: string | undefined;
  authority: string;
};
type Pending = {
  input: Input;
  before: Context;
  latest: Context;
  authority: string;
  projection: string;
  enabled: boolean;
};
const pending = new WeakMap<ProjectWorkspaceFeedStart, Pending>();
function comparable(value: Context) {
  return JSON.stringify([
    value.readable,
    value.complete,
    value.source,
    value.change,
    value.revision,
    value.floor,
    value.tenant,
    value.global,
    value.expires_at,
    value.grant_expires_at,
  ]);
}
async function current(
  input: Pick<Input, 'client' | 'actorId' | 'organizationId' | 'projectId'>,
): Promise<Context> {
  const result = await input.client.rpc(
    'mobile_project_workspace_feed_context',
    { p_org: input.organizationId, p_project: input.projectId },
  );
  if (result.error?.code === '42501') throw new DomainError('FORBIDDEN');
  if (result.error) throw Error(unavailable);
  const value = contextSchema.parse(result.data);
  if (
    value.actor_id !== input.actorId ||
    value.organization_id !== input.organizationId ||
    value.project_id !== input.projectId ||
    !value.complete
  )
    throw Error(unavailable);
  const fields = [
    value.source,
    value.change,
    value.revision,
    value.floor,
    value.tenant,
    value.global,
    value.expires_at,
  ];
  if (!value.readable) {
    if (
      fields.some((field) => field !== null) ||
      value.grant_expires_at !== null
    )
      throw Error(unavailable);
  } else if (
    fields.some((field) => field === null) ||
    BigInt(value.floor!) > BigInt(value.revision!) ||
    Date.parse(value.expires_at!) <= Date.parse(value.observed_at) ||
    (value.grant_expires_at !== null &&
      Date.parse(value.grant_expires_at) <= Date.parse(value.observed_at))
  )
    throw Error(unavailable);
  return value;
}
function validIdentity(input: Input) {
  if (
    !uuid.safeParse(input.actorId).success ||
    !uuid.safeParse(input.organizationId).success ||
    !uuid.safeParse(input.projectId).success ||
    input.module !== 'project-workspaces:' + input.projectId ||
    typeof input.authority !== 'string' ||
    input.authority.length === 0 ||
    (input.version !== '' && !hash.safeParse(input.version).success) ||
    (input.checkpoint !== undefined &&
      !projectWorkspaceCheckpointSchema.safeParse(input.checkpoint).success)
  )
    throw Error(unavailable);
}
/** Current database scope is checked even when the caller supplies a valid old
 * checkpoint. A checkpoint never acts as an authorization grant. */
export async function beginProjectWorkspaceFeed(
  input: Input,
): Promise<ProjectWorkspaceFeedStart> {
  validIdentity(input);
  const key = secret();
  const prior = decode(input.checkpoint, key);
  const before = await current(input);
  const authority = digest(input.authority);
  const build = projection();
  const bound =
    prior !== null &&
    prior.scope === input.actorId + ':' + input.organizationId &&
    prior.module === input.module &&
    prior.version === input.version;
  if (!before.readable) {
    if (!bound) throw new DomainError('FORBIDDEN');
    return Object.freeze({ state: 'retired', reset: true });
  }
  const reset =
    !bound ||
    prior!.source !== before.source ||
    (prior!.revision === before.revision && prior!.change !== before.change) ||
    prior!.tenant !== before.tenant ||
    prior!.global !== before.global ||
    prior!.projection !== build ||
    prior!.authority !== authority ||
    BigInt(prior!.revision) < BigInt(before.floor!) ||
    BigInt(prior!.revision) > BigInt(before.revision!);
  const unchanged =
    bound &&
    !reset &&
    prior!.revision === before.revision &&
    prior!.tenant === before.tenant &&
    prior!.global === before.global &&
    prior!.expiresAt === before.expires_at &&
    Date.parse(prior!.expiresAt) > Date.parse(before.observed_at);
  const start: ProjectWorkspaceFeedStart = Object.freeze({
    state: unchanged ? 'unchanged' : 'load',
    reset,
    ...(unchanged ? { checkpoint: input.checkpoint! } : {}),
  });
  pending.set(start, {
    input,
    before,
    latest: before,
    authority,
    projection: build,
    enabled: key !== null,
  });
  return start;
}
/** Finish runs after a successful complete projection (or a proven unchanged
 * read) and a fresh outer authorization read. Nothing can checkpoint a partial
 * view, a changed-only probe, or a source that changed during the read. */
export async function finishProjectWorkspaceFeed(
  start: ProjectWorkspaceFeedStart,
  input: {
    client: ProjectWorkspaceFeedClient;
    version: string;
    authority: string;
    complete: true;
  },
): Promise<string | null> {
  const saved = pending.get(start);
  if (
    !saved ||
    start.state === 'retired' ||
    input.complete !== true ||
    !hash.safeParse(input.version).success ||
    (start.state === 'unchanged' && input.version !== saved.input.version) ||
    digest(input.authority) !== saved.authority ||
    projection() !== saved.projection
  )
    throw Error(unavailable);
  const after = await current({ ...saved.input, client: input.client });
  if (
    !after.readable ||
    comparable(after) !== comparable(saved.before) ||
    Date.parse(after.observed_at) >= Date.parse(saved.before.expires_at!)
  )
    throw Error(unavailable);
  saved.latest = after;
  const key = secret();
  if (!saved.enabled || !key) return null;
  return encode(
    {
      format: 'project-workspace-feed-v1',
      scope: saved.input.actorId + ':' + saved.input.organizationId,
      module: saved.input.module,
      source: after.source!,
      change: after.change!,
      revision: after.revision!,
      tenant: after.tenant!,
      global: after.global!,
      projection: saved.projection,
      authority: saved.authority,
      version: input.version,
      expiresAt: after.expires_at!,
    },
    key,
  );
}
/** Cap the existing offlineSeconds lease using the final database observation.
 * This is deliberately separate from the opaque checkpoint wire format. */
export function projectWorkspaceFeedLeaseSeconds(
  start: ProjectWorkspaceFeedStart,
): number {
  const value = pending.get(start)?.latest;
  if (!value?.readable) return 0;
  if (!value.grant_expires_at) return 86400;
  return Math.max(
    0,
    Math.min(
      86400,
      Math.floor(
        (Date.parse(value.grant_expires_at) - Date.parse(value.observed_at)) /
          1000,
      ),
    ),
  );
}
