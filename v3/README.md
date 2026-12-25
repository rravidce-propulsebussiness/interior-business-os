# Business OS 3.0

Isolated development on business-os-v3 from PR #748 head 63a98e19.
Production remains unchanged. The V3 source is the only replacement candidate.

## Evidence and checklist

- [x] All 765 branch heads, 48 open PRs, four tags and four releases enumerated.
  See repository-inventory.json. No branches or release references were removed.
- [x] Read-only Git ancestry/patch auditor added and tested on synthetic history
  (two tests). Full remote graph evaluation still requires a complete checkout.
- [x] Static dashboard (134), API (49), client portal (10) route/handler inventory.
  See route-parity.json. Dynamic actions and permission parity remain unverified.
- [x] Immutable scoped outbox and SQLite repository; 14 local tests and strict
  TypeScript checking passed with Node 22.16 and synthetic temporary databases.
- [x] Isolated SDK 58 universal app source: Expo Router shell, shared design
  tokens, synthetic fixture route, native SQLCipher/SecureStore adapter and
  browser IndexedDB adapter. Runtime compilation and device verification pending.
- [x] Dedicated V3 CI workflow for candidate lockfile resolution, compatibility,
  typecheck, three bundle exports and native prebuild; exact results pending.
- [x] Scoped synchronization worker with eight additional SQLite/fixture-transport
  tests: disabled sync, offline, revocation, lost responses, exact receipt lookup,
  bounded retry, wrong-original receipt and overlapping ticks.
- [x] Scoped record projection store: atomic snapshot/delta and cursor commits,
  exact body coverage, deletions, rollback, generation rotation and paging;
  six additional SQLite tests passed. JSON projections are not final normalized
  module schemas. Verified server snapshot/record retrieval remains required.
- [x] Session-grant and feed-coordinator source; see the separate tests and
  PowerSync decision record. Cryptographic verification remains pending.
- [x] Leads projection validation and synthetic record persistence (seven tests).
- [x] Shared Leads directory screen, local search and lifecycle filters, cached
  resource across navigation, and serialized native database operations.
  Three additional local-resource tests passed; UI build/device checks pending.
- [x] Separate revisioned unfinished-form store; four additional real SQLite
  tests passed (reopen, concurrent edit, scope isolation, feed invalidation).
  Shared synthetic lead draft editor saves locally but never submits a command.
- [ ] Complete full quick-add field/configuration parity and canonical lead
  creation receipts before allowing real submissions. Existing quick-add action
  returns a success flag, not an exact durable original receipt.
- [x] Isolated dependency lockfile committed. Earlier CI run 51777873748
  passed dependency resolution, Expo checks, TypeScript, web/Android/iOS
  bundle exports, data tests and native prebuild at 37023d18.
- [x] Projects, Quotations, Finance and Employees directory decoder sources
  added; latest CI and full UI/action parity remain pending.
- [x] Frozen-lock validation and isolated test-signed Android preview gate.
  See RELEASE-GATE.md; no original-app release is created by this workflow.
- [x] Separate read-only full ancestry inventory workflow; results pending.
- [ ] Verify latest commit and actual native Android build, run device and
  browser tests, verify production upgrade and data migration.
- [ ] Move the validated application into apps/universal and root pnpm workspace.
- [ ] Authenticate existing server sessions; signed, expiring scoped grants;
  per-user/org encrypted storage; protected browser storage; worker ownership.
- [ ] Canonical server delivery and receipt adapter, normalized incremental
  record feeds, reactive queries, attachments, tombstones and reset handling.
- [ ] PowerSync feasibility: replication authorization independent of RLS,
  scope changes/revocation, encryption, transaction receipts, costs and capacity.
  Do not install a competing production synchronization engine.
- [ ] Complete every route and action in parity inventory, plus discovered routes;
  preserve existing core, database, calculation packages and verified tests.
- [ ] Native calling/notifications, Google auth, update channels, release signing,
  hosted acceptance, physical-device evidence and production rollback.

## Development boundaries

The app is intentionally isolated outside the root pnpm workspace until its
lockfile is resolved and verified. Development package IDs cannot upgrade
production applications. The fixture adapter only stores synthetic records and never connects to Supabase
or any server. Browser IndexedDB v3 preserves the original outbox and synthetic lead directory,
and adds revisioned synthetic unfinished forms. Browser fixture storage
is not approved for real tenant data. Native startup requires SQLCipher and
does not fall back to plaintext, but actual encryption and wrong-key recovery
must still be tested on built Android and iOS binaries.

The SQL outbox repository is not an authorization or cryptographic receipt
verification boundary. Real callers require verified identities, session
ownership and exact server receipts. Never replay uncertain financial work.

Run local dependency-free tests from repository root:

```sh
node --experimental-strip-types --test v3/universal/src/data/*.test.mjs
node --test v3/scripts/audit-refs.test.mjs
tsc --strict --noEmit --target es2022 --module esnext --allowImportingTsExtensions v3/universal/src/data/outbox.ts v3/universal/src/data/sqlite-outbox.ts v3/universal/src/data/sync-worker.ts v3/universal/src/data/record-store.ts
```

After a complete checkout, run the read-only ref audit:

```sh
node v3/scripts/audit-refs.mjs > repository-ancestry.json
```

This is not deletion authorization. Review exact release/deployment refs,
unique changes, merge resolutions and verified recoverability before cleanup.

SDK 58 versions were selected from Expo's official sdk-58 bundledNativeModules
manifest and repository React 19.3 baseline. The current local runner lacks
GitHub/npm DNS and native SDKs. The earlier CI bundle/prebuild checks passed. No current native binary,
SQLCipher runtime, browser runtime, production API integration or production
release is claimed.

Worker tests use simulated transport with actual SQLite. They do not prove
server receipt authenticity or live integration. Scope retirement must close or
serialize outstanding database operations before another owner is activated.
No automatic background scheduler is enabled yet.
The local resource singleton is for synthetic development only; real records
require session-owned resources with expiry and revocation invalidation.
