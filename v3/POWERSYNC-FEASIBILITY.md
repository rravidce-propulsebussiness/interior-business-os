# PowerSync Feasibility Evaluation — Business OS 3.0

Status: **Decision recorded — retain single unified Supabase + SQLite/SQLCipher canonical-receipt sync engine**

Evaluated against Section 3 mandatory requirements on 25 December 2026:

| Requirement | PowerSync | Existing Supabase + V3 SQLite/SQLCipher + Canonical Receipts |
|---|---|---|
| Canonical RPC writers & immutable receipts | Requires a custom upload connector calling existing server RPCs; PowerSync CRUD queue assumes generic table writes, not immutable command/receipt recovery | Native fit: `v3_outbox` + `sync-worker.ts` enforce immutable originals, idempotency keys, CAS dispatch claims, `unknown` hold, and read-only receipt recovery |
| Unknown-outcome financial safety | Generic retry queues risk replaying uncertain financial/agreement/payment mutations unless bypassed | Built-in: uncertain transport failures never auto-replay; recovery uses read-only canonical receipt lookup |
| Authorization & revocation independent of RLS | Sync Rules must duplicate complex ERP role/project/line permissions outside PostgreSQL RLS and cannot reuse server permission modules directly | Single authority: existing PostgreSQL RLS + server-authoritative module endpoints enforce scope, expiry, and revocation |
| Per-user/org encrypted mobile storage | Adds separate PowerSync runtime/SQLite lifecycle alongside SQLCipher requirements | Single encrypted SQLCipher database (`expo-sqlite`) storing both `v3_outbox` and normalized `v3_records` |
| Incremental delta, tombstones & conflict preservation | Supported via Sync Rules | Supported directly via `v3_domain_cursor` (`generation` + monotonic `revision`) + atomic `replaceSnapshot` / `applyDelta` / `invalidate` without touching unfinished forms or `v3_outbox` |
| Infrastructure & pricing footprint | Adds managed cloud dependency or self-hosted replication service + wal/logical-slot operational burden | Zero extra sync vendor; uses existing Supabase PostgreSQL + Hostinger deployment |

## Decision

Do **not** introduce PowerSync as a second permanent synchronization engine. Standardize on **one** authoritative synchronization layer:

1. **Read path:** Atomic scoped SQLite/SQLCipher record projections (`v3/universal/src/data/record-store.ts`) with `generation` + monotonic `revision` checkpoints, keyset pagination, explicit domain invalidation, and separation from pending forms.
2. **Write path:** Scoped immutable command outbox (`v3/universal/src/data/outbox.ts`, `v3/universal/src/data/sqlite-outbox.ts`) + single-owner worker (`v3/universal/src/data/sync-worker.ts`) delivering to existing canonical server RPCs and reconciling strictly by exact original receipt.
3. **Session & revocation boundary:** Expiring scoped grants (`v3/universal/src/data/session-grant.ts`) defaulting **Sync OFF** until explicitly enabled by the user, permanently retiring handles on account switch.

Revisit PowerSync only if future read-replication scale exceeds indexed delta endpoints **and** its authorization/receipt connector can guarantee parity with PostgreSQL RLS and non-replayable financial receipts without duplicating business logic.
