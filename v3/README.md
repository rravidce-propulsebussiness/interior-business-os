# Business OS 3.0

Isolated development on business-os-v3 from PR #748 head 63a98e19.
Production is unchanged.

## Verified local-first foundation

- [x] Scoped immutable command transition rules (eight tests).
- [x] Durable SQLite outbox repository (six tests using real temporary databases).
- [x] Idempotent enqueue, scope-bound queries, atomic compare-and-swap dispatch,
  exact receipt recovery, bounded retry scheduling and stale attempt rejection.
- [x] Strict TypeScript check for both data modules.
- [ ] Hosted CI confirmation and full repository lint/format checks.
- [ ] Expo workspace with validated dependency lockfile and shared UI.
- [ ] Native SQLCipher and secure key storage, browser database protection,
  authorization verification and session/worker ownership.
- [ ] Automatic interrupted-worker recovery, canonical server adapter, PowerSync
  evaluation, scoped record feeds and reactive business screens.
- [ ] All remaining module parity, native calling/push and update/release gates.

Run from the root:

```sh
node --experimental-strip-types --test v3/universal/src/data/*.test.mjs
tsc --strict --noEmit --target es2022 --module esnext --allowImportingTsExtensions v3/universal/src/data/outbox.ts v3/universal/src/data/sqlite-outbox.ts
```

Local tests used Node 22.16 and unencrypted test SQLite databases containing
only synthetic data. They exercised database close/reopen, two independent
connections and scoped compare-and-swap transitions. The SQL repository is
not an authorization or cryptographic verification boundary. A trusted
authenticated caller must supply an isolated database, verified scope, and
authoritative receipt. Only confirmed non-commit proofs may trigger a retry.
Restart detection must establish exclusive worker ownership before holding
interrupted work. No production data or release may use this incomplete
foundation yet.
