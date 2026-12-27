# Retained work orders and measurements

This family covers eight Operations actions through the shared hosted and bundled React forms, dedicated Android bridge, encrypted SQLite storage, and canonical database writer. It is implemented by `20261224010000_operation_work_order_receipts.sql` and the `OperationWorkOrder*` / `operation-work-order-*` modules.

## Supported actions

| Action                | Reviewed physical source                                                         | Canonical effect                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `work_order_create`   | Complete project creation source, eligible plan, subcontractor and optional area | Creates a draft order at version 1 and its private cost row. Each local preparation has an independent identity.    |
| `work_order_issue`    | Current draft order                                                              | Advances the order and freezes the existing canonical issued document.                                              |
| `work_order_cancel`   | Eligible current order                                                           | Cancels the order with decision evidence; completed orders and orders with certified measurements remain protected. |
| `work_order_progress` | Current issued or active order                                                   | Applies canonical completed/accepted percentage rules, status and actual dates; increments the order version.       |
| `work_order_measure`  | Current issued, active or completed order                                        | Creates a measured child at version 1, its private cost row, and increments the parent order version.               |
| `measurement_verify`  | Current measured child and exact parent order                                    | Verifies the child with evidence; increments only the child version.                                                |
| `measurement_reject`  | Current measured or verified child and exact parent order                        | Rejects the child with evidence; increments only the child version.                                                 |
| `measurement_certify` | Current verified child and exact parent order                                    | Certifies within ordered scope, records the actor and time, and increments only the child version.                  |

Register and detail screens expose these retained forms. A command link containing only a record ID resolves its project from the physical register record and then requires the separate project source grant. Project navigation and a cached register alone cannot authorize a write.

## Raw preparation, delivery and recovery

Saving a preparation preserves the exact strings, including whitespace, unfinished decimals and dates, NUL, and unfinished UTF-16 code units. Native JSON storage escapes unfinished code units before UTF-8 encoding and restores them when read. Submission separately requires complete scalar text and canonical business validation.

Each saved original binds its action, project, physical target/version/context, complete source, complete choices and local preparation identity. Saving does not acknowledge a business operation. Queueing assigns one immutable submission UUID; a claim records its original attempt before network delivery. Owner, menu generation, source, authority, local epoch, queue and archive stamps participate in the native checks.

The canonical commit wrapper checks an existing exact receipt before current submission rules. A matching repeat returns the original receipt without repeating effects. Otherwise it locks and rechecks the current source and authority, invokes `public.operations_work_order`, verifies the exact physical result and parent effect, and stores the receipt in the same transaction. Changed input under the same UUID cannot replace the original.

An uncertain attempt remains held and uses receipt-only recovery. Receipt lookup is read-only and does not submit an absent command. A changed or unavailable current source leaves an existing original readable under current project read authority, with editing and submission held. Starting from a new source requires an explicit archive operation; it does not overwrite the old preparation.

Cancellation of local work requires native proof that dispatch never began. Source, queue and cancellation archive change atomically. A lost cancellation reply is reconciled with the same cancellation UUID and proof token. Attempted originals cannot use this cancellation path. Saved preparations, original receipts and cancellation history have separate paged readers.

## Canonical business and cost authority

The existing writer continues to own numbering, business permissions, project membership, state transitions, quantity limits, monetary precision, cumulative measurement rounding, events and audit effects. The wrapper verifies those results rather than substituting local calculations for an acknowledgment.

Creation requires current work-order, execution, vendor and execution-cost access with eligible complete choices. Current source responses include private cost rows only when execution-cost access is present. Hidden cost and child aggregate state still bind source identity, including a change back to an earlier visible value. Receipts expose the public physical result and its exact parent effect; they do not newly disclose private cost rows. Earlier authorized originals remain preserved in encrypted local storage.

Acknowledgments persist refresh hints for both order and measurement registers, Operations, the project directory and the dedicated work-order project source. A late fetch carrying an older hint token cannot clear a newer acknowledgment or renew its access lease.

## Capacity and validation boundaries

| Boundary                               | Limit or rule                                                                                                                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Raw long fields                        | 32,768 UTF-16 code units for title, scope, unit, notes, measurement note and decision reason                                                                                               |
| Raw reference, decimal and date fields | 128 UTF-16 code units each                                                                                                                                                                 |
| Raw values object                      | 131,072 serialized UTF-8 bytes; exact action-specific keys and string values                                                                                                               |
| Canonical text                         | At most 10,000 code points per text field; scalar text only; existing required-field checks remain in force                                                                                |
| Canonical evidence                     | Scope has 3–10,000 code points, measurement note 3–3,000, and decision reason at least 3 after the canonical literal-space trim; required text must also satisfy the shared nonblank check |
| Decimal input                          | Complete signed decimal syntax, at most six fractional digits and 26 characters; canonical positivity, range, remaining-quantity and contract-precision rules apply                        |
| Dates                                  | Valid `YYYY-MM-DD` dates, years 0001–9999; existing date-order constraints apply                                                                                                           |
| Canonical command                      | 30,000-byte JSONB envelope; client conversion conservatively includes JSONB spacing                                                                                                        |
| Physical source inventory              | At most 500 orders and measurements combined per project                                                                                                                                   |
| Complete reference choices             | At most 500 plans, 500 eligible subcontractors and 500 active project areas                                                                                                                |
| Complete source payload                | 1 MiB; an overflow returns an explicitly incomplete, closed context with no truncated editable inventory                                                                                   |
| Original receipt                       | 2 MiB                                                                                                                                                                                      |
| Native retained storage                | At most 250 queue rows / 6 MiB, 1,000 source locators, 1,000 cancellation locators and 128 archive references per preparation; readers page at most four originals at a time               |
| Bundled project navigation             | Complete canonical pages of at most 25 projects, aggregated up to 250 projects; overflow is held instead of truncated                                                                      |
| Version                                | Positive physical versions up to 2,147,483,647; a new transition requires a source version no higher than 2,147,483,646                                                                    |

## Scope and release constraints

Originals remain bound to their actor, organization and originating menu. Cross-menu readers use current read authority; they do not copy an old command into a new writable workspace or renew old grants. Proven legacy records with an explicit project can be inspected as historical evidence. An unproven legacy scope is held, and legacy evidence does not manufacture a typed receipt or permit replay.

Native dispatch requires current scope and the existing Sync/connectivity gates. The automated SQLite and browser fixtures are not physical-device certification. Force-stop, process death, device restart, airplane-mode transitions, account/menu changes, signing and production authentication/configuration still require the repository's release gates. This work performs no production customer operation or production deployment.

## Verification evidence as of 2026-12-24

- **Finished:** the consolidated focused app run passed 9 files / 138 tests, including the existing protected-original model suite. It covers all eight source/receipt contracts, raw retention, actor and generation boundaries, cancellation reply loss, original receipt transport, and generic retry/removal protection.
- **Finished:** the dedicated PostgreSQL harness completed fresh schema/seed initialization and all 11 scenario groups with exit 0. It checks all eight canonical actions, issued documents, cumulative rounding, exact parent effects, repeat receipts, invalid-input atomicity, private cost ABA, receipt-failure rollback, same-original concurrency, conflicting UUID reuse, independent creations, rollback/retry recovery, actor/cost isolation and explicit capacity closure. The issued-cost immutability guard was preserved; the ABA fixture uses an eligible draft cost.
- **Finished:** production Kotlin and all native test sources compile. The combined focused Gradle/Robolectric run passed 48 suites / 246 tests with no failures, errors or skips, including all 14 work-order lifecycle tests. Those tests include exact typed-original reconciliation under current menu authority and protected legacy recovery without replay. The prior parser and fixture declaration failures were corrected.
- **Finished:** the combined immutable-bundle Chromium run passed all eight work-order and five administration scenarios in both online and offline modes, with its original 15-second work-order and 12-second administration navigation limits unchanged. It checks raw reload, lost save/queue responses, low-storage save failure, held outcomes, read-only receipt lookup, authority changes and independent cancellation/history. The earlier diagnostic timeout runs remain failures; this complete isolated rerun supplies the observed UI result.

The database harness is `packages/database/scripts/test-operation-work-orders.mjs`, registered in the canonical verifier and `operation-work-orders.integration.test.ts`. The native entry point is `OperationWorkOrderLifecycleTest`. The bundled scenario is `check-operation-work-order.mjs`, registered in `check-workspace.mjs`. The combined app typecheck passed, and the merged changed web suites passed 29 files / 597 tests. Cumulative release evidence is maintained centrally.
