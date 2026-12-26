# Project workspace database changefeed

The first feed-backed record family is `project-workspaces:<project UUID>`.
The whole project is the existing normalized record unit. Changed projects use
the existing options, batches, ordering and removals. A proven unchanged project
can skip its rich projection. The feed does not dispatch business commands.

## Source identity and commit order

Migration `20261223200000_mobile_project_workspace_changefeed.sql` adds private
project heads, a bounded journal, tenant/global epochs and a transaction-local
invalidation collector. It preserves canonical business writers.

Source triggers collect invalidations without taking feed-head locks while
canonical writes still acquire project, evidence and receipt locks. A deferred
constraint trigger flushes at commit in global, tenant and project order. Common
head locks serialize revisions before they become visible. An earlier write
that commits later therefore receives a later revision. Rollback removes its
business changes and invalidation together.

A project head has a source UUID, monotonic decimal revision and fresh UUID
marker for each committed change. Deletion leaves a tombstone; same-UUID
recreation receives a new source. The change marker distinguishes a restored
or forked numeric counter at the same revision. Counter exhaustion rotates the
source instead of wrapping it.

Each head keeps 512 events and an explicit retained-history floor. Each tenant
keeps at most 512 deleted heads. Project insertion/deletion also changes its
tenant epoch, so retiring older tombstones forces authorized full resync.
Truncating a tracked relation changes the global epoch; project truncation also
captures deleted identities before its rows disappear.

## Dependency coverage

The migration registers 77 canonical relations. The integration test walks the
installed source RPC definitions transitively, adds direct loader table reads,
and requires enabled change/truncate triggers for every dependency.

| Dependency                                                                                                          | Invalidation scope                                                  |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Site phase/team, reports, checks, gate, media, designs, materials and events                                        | Project                                                             |
| Construction stages, roles, workflows, dependencies, execution, inspections, reviews, clearances and record links   | Project                                                             |
| Work progress, optional items, work events, schedules, guidance and lifecycle/media generations                     | Project                                                             |
| Agreement events, preflight, advance requirements, curing, BOQ, tasks and inspections                               | Project                                                             |
| Public project identity, relationships, removal and status                                                          | Project and tenant                                                  |
| Quotations/revisions/items, leads, final choices, shares and customer responses                                     | Tenant, including cross-project associations                        |
| Customers, contracts, invoices, payments, purchase orders, payment requests/schedules and advance proformas         | Tenant                                                              |
| Client access, design decisions and requests                                                                        | Tenant or project according to canonical scope                      |
| Membership, branch/role assignments, role permissions, entitlements and organization industries                     | Tenant                                                              |
| Marketplace buyer orders                                                                                            | Buyer tenant                                                        |
| Marketplace material/project generations                                                                            | Project; unresolved/deleted/shared offer generations reset globally |
| Marketplace products/sellers, user profiles/auth records, organizations, industries, modules, permissions and plans | Global conservative reset                                           |

Private upload-preparation and immutable receipt tables are not project
presentation state. Accepted commands change tracked canonical business rows.
Receipt recovery remains independently authorized and never dispatches via feed.

## Time and current authority

`mobile_project_workspace_feed_context` is a stable read-only authenticated RPC.
Every call checks current membership, entitlement and the existing commercial
or assigned-project read policy. Missing metadata and the caller's own pending
business changes are incomplete. Reads never initialize source state.

Projection expiry is the earliest relevant database midnight, project-timezone
midnight, unrecorded curing start/grace deadline, entitlement transition or quote
share expiry. Thus daily policy and curing status refresh without DML. The
offline authorization lease is separately capped by entitlement transitions;
a curing transition does not shorten an otherwise valid offline grant.

The outer API freshly verifies actor, organization, role/scope, navigation,
industries and shell before/after reads. A quiet journal cannot renew stale
grants. Checkpoint helpers compare the exact database head and clock twice.

## Transport and atomic application

The existing POST may carry an opaque `checkpoint` of at most 4096 ASCII bytes.
The server uses established Node HMAC and the existing server-only Supabase
secret to bind actor, tenant, module, source/change/revision, dependency epochs,
deployment, fresh authority, saved content version and expiry. A checkpoint is
an optimization hint, never a bearer grant. Missing signing configuration uses
full snapshots without checkpoints. Tokens and secrets are not logged.

| Response                               | Required handling                                                         |
| -------------------------------------- | ------------------------------------------------------------------------- |
| Complete changed snapshot              | Existing options/batches protocol and optional checkpoint                 |
| Proven unchanged                       | Exact saved version, fresh authorized lease, optional checkpoint          |
| Changed-only probe                     | No checkpoint or lease renewal                                            |
| `feedReset:true`                       | Full `options`, with no `batches`, `changes` or `removed`                 |
| `{mobileScope,module,retired:true}`    | Previously proven exact project; no version, content, lease or checkpoint |
| Error, incomplete read or failed apply | Retain prior records/cursor; do not renew authority                       |

Native storage must commit checkpoint, matching bodies/indexes and authority in
one compare-and-swap transaction. HTTP success or a changed probe cannot advance
it. A successful legacy snapshot drops an older checkpoint. Retirement preserves
retained commands, drafts and evidence files.

## Complete rich projections

Mobile reads use `readOnly:true, requireComplete:true`. Queried table windows
need exact counts. Provider truncation, rejection, malformed success and nested
catalog/BOQ/quotation failures stop the snapshot. Ordinary website behavior is
preserved without this option.

An audited fixed read RPC may return `42501` for a denied panel while project
read access remains valid. The projection supplies human-readable
`deniedPanels`; the shared UI explains that omitted registers are not confirmed
empty. Editing grants still require independent typed sources and coherence.

Existing bounded historical display windows remain explicit projections. Task
progress instead reads complete ordered pages of 500 with one exact total,
rejects duplicate/changing/partial pages, and fails explicitly beyond a 50,000
task bootstrap bound. The existing 12,000 prior-reuse inventory and 900 KB POST
limits are unchanged. Incoming records are not truncated to the reuse inventory.

Other module families retain their existing authorized full-snapshot/delta path
until their dependency and completeness boundaries are audited. They cannot
reuse project checkpoints.
