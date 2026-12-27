# Staging lead read-v2: complete bootstrap and bounded deltas

This is a separate, versioned read boundary for the existing lead-root projection. It reuses canonical membership, organization-wide `lead.view`, CRM entitlement, RLS, the committed lead changefeed, and the private reviewed staging scope. It adds no business writer and grants no command, replay, notification or calling capability.

The existing read-v1 snapshot and its wire contract remain unchanged. V1 conservatively includes a tenant marker that also changes on ordinary lead writes. V2 has separately reviewed authority markers so a normal lead update can produce a delta while a permission revoke-and-restore still invalidates the old authority.

## Fixed endpoints

Both routes use the existing verified bearer/public-key database client, same-origin browser checks, server staging flag and explicit tenant allowlist. Ambient cookies cannot authenticate them. Responses have private `no-store` headers.

| Endpoint                               | Exact query                                                                                                                                  |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/universal/leads/v2/snapshot` | `organizationId`, `requestId`                                                                                                                |
| `GET /api/universal/leads/v2/delta`    | `organizationId`, `requestId`, `generation`, `afterRevision`, `authorityFingerprint`, `authorizationEpoch`, `stagingEpoch`, optional `limit` |

UUIDs and fingerprints must use their canonical lowercase form. Revisions are canonical nonnegative decimal strings within PostgreSQL bigint range; they are never converted to JavaScript numbers. `limit` is an integer from 1 through 200, defaulting to 100. Unknown or duplicated query keys are rejected.

The shared types and strict decoders are exported from `@business-os/core/universal-lead-read-v2`. Envelope version is `2`; the issuer is `business-os/universal-lead-read-v2`. Its epoch tuple is `{authorization, staging}`: an opaque digest of the reviewed private authorization guards and the existing staging-enrollment UUID. Neither the digest nor parsing a saved object authenticates it or grants local access.

The database entry points are `universal_lead_read_v2_authority(uuid)`, `universal_lead_read_v2_snapshot(uuid)` and `universal_lead_read_v2_delta(uuid,jsonb,integer)`. They require the same private enrollment as v1, which is empty by default. The HTTP gate additionally requires `BUSINESS_OS_UNIVERSAL_STAGING_ENABLED=true`, `APP_ENV=staging` or `development`, and the organization in `BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS`. A production environment label or arbitrary valid user token does not bypass these checks. This migration has only been applied in disposable local proof databases during development.

## Authority and its transaction boundary

V2 first calls the existing v1 authority function for the canonical gates, complete scoped context and original database observation/deadline. It preserves those fields and replaces only the issuer, epoch tuple and fingerprint. It reads the existing company source/version and company-global marker; it does not change their triggers or mutate their values.

Dedicated extra markers cover the missing actor lifecycle, industry-assignment and catalog/reset dependencies. They retain history without foreign keys to their source records, so deleting and recreating the same actor or organization cannot erase an earlier incarnation.

| Extra marker         | Source changes                                                                         | Existing canonical parent lock                |
| -------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------- |
| Actor                | Old/new IDs from `auth.users` and `public.profiles` insert, update and delete          | Global project-feed scope                     |
| Organization context | Old/new organization IDs from `organization_industries`; new organization provisioning | That organization's tenant project-feed scope |
| Catalog/reset        | Industry catalog changes and dependency truncation                                     | Global project-feed scope                     |

A source trigger first collects its transaction-owned extra key, then explicitly enqueues that key's canonical parent. An `AFTER UPDATE` hook on `mobile_project_feed_scopes` rotates only the current transaction's keys for that exact parent. The canonical flusher already holds the parent row lock at that point. The extra-marker hook does not acquire source, domain or other-parent locks and does not register its own tables as canonical dependencies. There is no second independently ordered marker flusher.

This ordering was tested with real competing actor and tenant writers. It does not claim that arbitrary multi-statement SQL using immediate constraints is free of every deadlock inherited from the original collectors. Missing markers and relevant pending writes fail closed. All marker/pending tables have forced RLS and no direct client privileges; reads do not provision missing proof.

## Bootstrap and delta semantics

A bootstrap returns the same explicit 17-field root body as v1. The count, all visible rows, authority and real committed cursor share one STABLE statement's MVCC observation. It is complete only within that authenticated organization-wide lead projection. Maximums are 5,000 rows, 64KiB per row and 2MiB for the complete response; overflow rejects the whole result.

A delta binds the exact expected cursor, authority fingerprint, epoch tuple, page limit, user/organization and request ID. It reuses `mobile_domain_feed_since`, which retains the latest head per lead root, including deletion tombstones. This is a latest-state feed, not an immutable history of every intermediate edit. Child changes can enqueue their parent root even when the root version itself did not change.

Changes have strictly increasing decimal revisions and unique root IDs. Upsert bodies exactly cover the upsert IDs in change order. Delete IDs have no body. A missing upsert or a tombstone whose root is still visible cannot silently become a deletion; it produces a reset without data. The count and UTF-8 byte proof run in the same STABLE observation as the feed and RLS body reads.

When more changes remain, the next cursor is the last returned revision. Only the final page reaches the observed head, and the final page must account for that head. A no-op page stays at the expected cursor. Page completeness concerns this bounded cursor interval; deletion authority concerns explicit tombstones. An absent row on a page is never a deletion instruction.

An authority change, generation change, retention floor beyond the expected cursor, cursor ahead of the head, missing feed, or inconsistent projection returns a strict `reset-required` variant. It has `complete:false`, `deletionsAuthoritative:false` and no `records`, `changes` or applicable `cursor`. Its `observedCursor` is diagnostic metadata for resetting; it is not permission to advance the local cursor. Revoked identity, membership, permission, entitlement or enrollment remains an authorization failure.

After the database observation, the route re-verifies the provider user, canonical organization context and current v2 authority. A changed fingerprint/epoch/context, replaced user, or elapsed original deadline discards the result. A later fresh deadline never renews the original observation's lease. Pure data writes can occur after a consistent page; the following delta catches them without treating them as authority changes.

| HTTP result          | Meaning                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------- |
| `200`                | Valid complete bootstrap, bounded delta, or explicit reset variant                           |
| `400`                | Invalid or unrecognized request query                                                        |
| `401` / `403`        | Missing/revoked identity or required scope/permission/enrollment                             |
| `409 READ_CHANGED`   | Authority or original deadline changed during the read                                       |
| `413 READ_TOO_LARGE` | Database row/response bound exceeded                                                         |
| `503 UNAVAILABLE`    | Disabled configuration, missing proof, malformed upstream result or another unavailable read |

No response starts a worker, replays a command or opens a workspace by itself. The explicit client transport below supplies authenticated I/O and the existing storage boundary. The shared UI selects v2 only when the user chooses **Open staging leads**; application startup still opens the separate synthetic fixture workspace.

## Explicit client admission and refresh

`apps/universal/src/auth/lead-read-admission.ts` owns one ephemeral authority owner per `SessionEpoch`, shared by read-v1 and read-v2. Starting a newer request fences older in-flight results; accepting a replacement closes the previous admission. An older denial cannot retire a later v1 or v2 proof. The extraction retains the previous `LeadReadAdmission` type export from `lead-snapshot-transport.ts`.

`createLeadReadV2Transport()` is an explicit factory in `auth/client.ts`. Its `load()` performs a fresh bearer-authenticated request to the fixed v2 snapshot endpoint, validates the shared strict decoder, and returns a `LeadReadV2Admission`. The v1 factory and its narrower capability mapping remain available unchanged; the staging workspace provider now selects the v2 factory.

| Client API                                                       | Boundary                                                                                                                                                       |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `transport.load()`                                               | Fresh complete v2 bootstrap; exact request ID, actor, organization, issuer, authority and bounded root projection                                              |
| `admission.options`                                              | Existing workspace-open options with only `record:read`, `projection:replace` and `projection:delta` for organization-scoped `leads` / `lead` / `lead-root-v1` |
| `admission.install(store)`                                       | Complete bootstrap installation through the existing store's cursor CAS and atomic projection transaction                                                      |
| `admission.createSynchronizer(store, {enabled, online, limit?})` | One coordinator for that exact installed store, using the existing `createFeedSynchronizer`; no separate database or replay engine                             |
| `synchronizer.refresh()`                                         | At most one bounded delta page per explicit invocation; default 100 changes, maximum 200; the next invocation resumes the persisted decimal cursor             |
| `synchronizer.nextAllowedAt()`                                   | Existing coordinator backoff timestamp; it creates no timer or polling loop                                                                                    |
| `synchronizer.close()`                                           | Retires that admission and its owned confirmed projection/checkpoint; preserved drafts and unknown command originals are not replayed                          |

A v1 admission still has only read and replacement actions. Neither version grants drafts, settings, commands, exports, attachments or another module. Creating a v2 synchronizer requires successful bootstrap installation into the same verified store. Parsing previously saved response JSON does not mint an admission, and persisted activation metadata is not an offline reopening grant.

Each delta request carries the exact persisted generation/revision and original bootstrap fingerprint/epochs. The transport copies validated upsert bodies and explicit delete IDs into one existing `VerifiedDelta` transaction. Absence from a page is never deletion authority. The sequence fence remains active inside the store transaction, so a newer v1/v2 request can reject an older write even before that newer read completes.

The original bootstrap's server observation and deadline are immutable. Network time consumes that window using the same captured monotonic clock. A later delta cannot extend it. A delta with an earlier deadline, changed authority/context, reversed server observation or a valid reset retires the admission instead. Current 401/403/409 responses also retire it; stale responses are fenced before status handling. A missing cursor or real cursor-CAS conflict requires an explicit fresh bootstrap rather than silently installing a snapshot under the old grant. No delta request calls a business writer or receipt endpoint.

Request ownership is checked through the final public return and storage completion. Account changes, background/foreground transitions and expiry retire the admission; foreground requires fresh proof. Native lifecycle monitoring and the monotonic clock do not establish a persisted, sleep-inclusive offline lease. The shared response reader enforces the 2MiB decoded bound before JSON parsing; on native fetch implementations exposing only `text()`, the response is allocated before that byte check. A hard pre-allocation memory bound still requires a tested streaming native adapter.

## Shared UI and foreground scheduling

`WorkspaceSession` retains its existing single-store activation, installation, voluntary drain and retirement flow. After explicit staging opening, it owns the installed admission's one lead coordinator. **Refresh leads** performs one bounded read through that coordinator. Automatic updates use a 30-second foreground timer, limited to the same lead projection and original admission deadline. There is no overlapping automatic/manual request, all-domain worker, command delivery or automatic snapshot renewal. Existing coordinator backoff is honored. Regaining a connection or explicitly resuming automatic updates may schedule one immediate bounded read while the original admission is still valid.

**Pause automatic updates** is an in-memory app-session preference, separate from workspace settings permissions. A paused user can still choose one manual refresh. Pausing stops scheduled work and prevents an unfinished automatic refresh from committing; losing the connection also blocks unfinished manual reads. Neither action adds settings or business-write capability. A reset, current authorization denial, background transition or expiry ends access and removes the visible staging store immediately. Returning to the foreground or going online does not reopen it. The user must choose **Open staging leads** for fresh proof.

An already-started bounded read may finish under its unchanged live authority during a voluntary workspace switch. The old view is hidden, new refresh dispatch is blocked, and the session drains that read before the existing storage flush. Its completion promise is installed before publishing the refreshing state; a synchronous subscriber cannot make a switch miss that drain, and a switch started by that publication prevents dispatch. Fixture editor failure barriers remain unchanged.

A canceled cache write can leave the store's existing write-failure barrier. Only an owner constructed with the exact frozen, three-action lead read projection, which has never admitted editing, may handle that failure by retiring its admission and revoking/closing its owned confirmed cache before honoring the explicit switch or new bootstrap request. This does not clear the generic barrier, reuse the old proof, delete drafts or replay unknown outbox originals. A fixture or edit-capable owner still cannot switch past unresolved editor work. Future editor/command integration must call `noteEditingAdmitted(store)` before accepting editing authority or work into an owner; that fence is permanent for the owner's lifetime, including after the edit grant expires. The shortcut also checks the planned storage overlay's intrinsic `hasEverAdmittedEdit` getter, which must become permanently true before that store exposes any edit admission. The current store predates that overlay; absence is compatible only with its existing fixed read-only construction.

## Validation scope

The focused new and retained core/route suite passed 341 tests across four files. It covers the environment/tenant/origin/bearer boundary, strict query/RPC shapes, scope and expected-tuple correlation, bigint revisions, rows/tombstones/counts, byte bounds, no-data resets, and in-flight revocation/deadline checks. V1 tests remain part of that run.

The client transport suites passed 68 tests (39 v2 and 29 retained v1). The V2 actual Node SQLite suite passed 15 tests, including six UI-session orchestration cases; the retained V1 SQLite suite separately passed eight. They exercise the same workspace and feed coordinator, including exact cursors above 2^53, explicit tombstones, bounded page advancement, preserved unknown command originals, reset retirement, real transaction expiry/account/background barriers, a newer v1 request fencing a paused v2 insertion, and a synchronous subscriber initiating a switch before refresh dispatch. Late account and background/resume microtasks at public async return boundaries are covered.

The session suite passed 16 cases, including retained draft-drain/late-open races, separate read pause, no offline bootstrap, permanent protection for edit-capable owners, intrinsic edit history and the later-edit-admission fence, and a canceled queued timer that cannot dispatch or clear its successor. Targeted Chromium suites passed 17 cases: 11 shared staging UI cases and six retained provider/draft lifecycle cases. They cover read-only navigation, immediate removal of retired rows, explicit opening, manual refresh while paused and disappearance of retired controls. Full universal TypeScript, focused lint and formatting passed after integration. These use synthetic HTTP/provider responses, ordinary Node SQLite or browser IndexedDB fixtures, not hosted authentication or device SQLCipher.

`packages/database/scripts/test-universal-lead-read-v2.mjs` creates its own fresh loopback database, applies the migrations and repeatable seeds, and checks actual SQL outputs through the bundled shared decoder. Its proof covers ordinary update/delete/insert pagination, scoped auth churn without company-guard mutation, lifecycle/industry/catalog ABA, truncation and rollback, immediate/deferred collection and no orphan pending, revocation/deadlines, retention/generation/ahead resets, missing/inconsistent proof, UTF-8 bounds, revisions above 2^53, a paused RLS body read with a committed competing writer, and real parent-lock serialization. The suite is included in the canonical verifier; its nested initialization omits recursive regression imports.

These results establish the local bounded read boundary and foreground UI orchestration. They do not establish hosted staging, production migration, native-device behavior or synchronization parity for other business modules.
