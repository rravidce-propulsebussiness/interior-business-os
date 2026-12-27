# Retained text boundaries

Raw preparation, canonical business validation and serialized evidence have
separate limits. The boundary checks name their unit explicitly so the web
editor, Android and PostgreSQL agree without changing a retained original.
Pinned Zod string `min`/`max` counts Unicode code points; JavaScript and Kotlin
`String.length` count UTF-16 code units. An astral character such as an emoji
uses one code point and two UTF-16 units. UTF-8 serialization is a third,
independent budget.

## New raw preparations

`retainedRawString` measures JavaScript `String.length`, matching native raw
field budgets and browser `maxLength`. It only checks length. Existing raw
encoding rules and submission scalar checks remain separate, including the
hold for NUL or unpaired surrogate text before PostgreSQL serialization.

| Retained form                                                   | Raw UTF-16 limit  |
| --------------------------------------------------------------- | ----------------- |
| Gate, daily report, QC, field action and material decision text | 16,000 units      |
| Request, handover, plan and structure long text                 | 16,000 units      |
| Handover checklist note / key                                   | 6,000 / 200 units |
| Field measurement label                                         | 320 units         |
| Short identifiers, numeric strings and date strings             | 128 units         |
| Formal inspection and stock movement long text                  | 32,768 units      |
| Company Settings ordinary long text                             | 16,000 units      |

Settings image fields retain their existing distinct raw and prepared image
budgets. Per-command, context, receipt and attachment byte caps are unchanged.
A field fitting its raw limit does not imply that the complete command can be
submitted.

## Canonical business text

Generic operation writers already use PostgreSQL `length(text)` and the shared
operation schema's code-point semantics. The retained request rejection or
cancellation reason, handover long notes, plan notes/reasons and structure long
text therefore use their existing 10,000-code-point limit. Handover checklist
notes use 3,000 code points. Request creation still has its separate existing
3,000-code-point reason bound.

The Android checks and the additive SQL migration
`20261224009000_retained_unicode_boundaries.sql` use the same semantic unit.
They keep the raw UTF-16 and canonical byte caps in force. For example, 9,000
ASCII characters followed by 700 emoji are 9,700 code points, 10,400 UTF-16
units and 11,800 UTF-8 text bytes. This demonstrates the unit distinction while
leaving room for the actual canonical envelope. Two individually valid fields
can still exceed their combined envelope budget.

Field and material new commands also match the deeper canonical writers' code-point
limits: field notes 2,000; measurement label 2–80; crew 120; reason 10–1,000;
optional title 3–200; material decision note 3–1,000 when present; outside-order
reference 3–500; cash supplier 2–200, reference 200 and note 3–1,500. Canonical
trim and the field writer's independent 8 KB JSON payload cap still apply. Raw
measurement labels remain separately bounded at 320 UTF-16 units.

The minimum matters as much as the maximum: one emoji is one canonical
character, even though it occupies two raw units. The earlier native field and
material validators could queue a command below the canonical minimum. Such
originals stay visible through shape-only read, history, cancellation and
receipt-lookup paths. A pending original that fails the corrected new-command
validation is held for review before recording a dispatch claim. An already
attempted original can only request its exact immutable receipt; an unknown
receipt remains unconfirmed without reserving or dispatching another command.

Settings workflow canonical names and guidance retain their established
code-point bounds: stage name 2–100, description 0–300, item title 2–180, guide
text 0–1,800 and guide URL 0–1,000. Other workflow rules, ordering, identity,
duration, source and serialized-size checks remain independent.

## Historical Settings originals

The earlier Settings source/request envelope counted code points. A valid
historical branding term with 9,000 astral characters can therefore occupy
18,000 UTF-16 units. Tightening every shared parser would make its original
source, completed receipt or protected history unreadable.

The historical Settings shape remains available for source reads, protected
originals, proven-unsent cancellation and exact receipt recovery. New local
saves and new dispatch use a separate raw-unit check. A historical pending
original that exceeds the current raw-unit budget is held for review before
an attempt is recorded. An already attempted original remains eligible only
for its exact receipt recovery. No path truncates its text, silently creates
replacement values or assigns a new submission identity.

The SQL raw-unit guard applies only after exact existing receipt lookup. Thus
an existing immutable receipt can still be returned under its original actor,
company, target, values and submission identity. A different submission must
satisfy the new raw limits and all current canonical authority checks. The
read RPC remains read-only and does not invoke the writer when an original
receipt is absent.

## Regression coverage

The web boundary tests exercise ASCII and astral exact limits, one additional
UTF-16 unit, preserved whitespace and combining characters, real retained form
schemas, semantic code-point bounds and exact historical Settings reopening
and lookup. The native `RetainedUnicodeBoundaryTest` covers the same raw and
canonical distinction, historical source/receipt parsing, pre-attempt hold,
and exact recovery of an already attempted original.
`RetainedCanonicalHistoryTest` also covers field, material, cash and workflow
minimum corrections: historical raw values stay readable, an unsent original
is held before claim, and an attempted original retains only receipt lookup.

Database harnesses retain all existing concurrency and authority assertions
and include mixed-code-point canonical originals for requests, handovers,
plans and structure. The Settings SQL test creates a real acknowledgment with
the prior writer inside a rolled-back fixture, restores the new writer, and
checks that historical lookup is exact while a new oversized raw save is
refused. It also checks the exact 16,000-unit raw boundary and workflow
code-point maxima. The field SQL assertions and material/cash harness cases
exercise actual canonical writes at the corrected code-point limits, inspect
physical stored values, reject under-minimum and over-maximum inputs without
side effects, and confirm exact read-only lookup and idempotent retry.

Use the normal retained-family and full source verification gates after
integration. These boundary checks do not substitute for native package,
current-source CI, signed release or physical-device evidence.

## Observed combined verification on 24 December 2026

The merged migration chain through `09000`, `09500`, `10000` and `11000`
initialized successfully on isolated PostgreSQL 17. The generated database types
were produced and checked against that same live catalog. The focused canonical
checks passed the ten new field boundary cases, historical Settings source and
receipt recovery, exact raw and workflow limits, material decision/reference and
direct-cash maxima, physical stored-value checks, rejected invalid inputs, exact
lookup and repeat delivery.

The broader existing field SQL file reached 43 passing assertions before the
scratch runner's aggregate 120-second deadline in later upload/R2 coverage.
That file and the complete family concurrency suites are not claimed as rerun
passes by this focused boundary validation. The merged changed web suites passed
29 files / 597 tests. The focused native run passed 48 suites / 246 tests with
no failures, errors or skips, including the affected retained and protected-original
families. Cumulative CI and signed release acceptance remain separate gates.
