# Native UI migration — dashboard slice

This branch adds the first native-rendered dashboard preview on top of the
existing local-first Android migration. It does not change the production
launcher, release channel, database schema, website or signers.

In a debuggable local-first Android build, sign in, enable Sync, let the
dashboard sync, then long-press the existing dashboard and select **Native
dashboard preview**. The preview renders Android Views rather than HTML,
uses the exact existing encrypted dashboard module and scope/menu grant,
checks the exclusive expiry, and clears the displayed data on pause,
invalidation or failed access. It reads saved data only, including in
airplane mode; normal existing background sync continues independently.
No new database, token, customer fixture or business writer is introduced.

Navigation from this preview intentionally opens the existing workspace.
It is a migration slice, not a claim that the application is fully native.
The dashboard presentation includes the actual overview, financial cards,
actions, attention, progress, recent records and navigation; the visual
parity, accessibility, pipeline chart and native destination migration
remain to be completed. Android Views avoid introducing a new UI build
dependency during this first slice.

Before activation: run Android build/lint/JVM tests and emulator storage
checks. Verify signed-device UI, navigation, account/company switching,
grant expiry and revocation, process death, network switching, and screen
parity; migrate other modules and native writes without web fallback.
No production signing or deployment is authorized by this change.
