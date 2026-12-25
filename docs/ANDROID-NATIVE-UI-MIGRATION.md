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

## Native CRM read slice

Dashboard and supported CRM routes now share the same native Activity with a
bounded in-memory navigation history. The CRM list uses the existing paged
DirectoryQuery and supports search, authorized stage/lifecycle filters and
next/previous pages. Lead details use the independently granted LeadWorkspaces
reader and its history pagination; quotation fields are shown only with the
existing viewQuote permission. Each route clears the previous presentation
and invalidates outstanding reads before opening a different scoped module.
Directory or detail revocation clears the native view. Incomplete legacy
snapshots do not expose search as a complete-directory operation.

This is a read-only native CRM slice. Board, follow-up queues, creation,
assignment, editing and all other mutations intentionally remain in the
existing editor. No new command or data path is introduced. Physical-device
UI checks and the final parity/complete native write migration remain open.

## Native lead edit

The native lead detail now queues authorized name, phone, location and notes changes through PhoneForms.enqueue. It displays pending values and never blindly replaces a previously queued edit. Successful plain lead updates signal the existing lead refresh mechanism. Creation, service requirements, board and other CRM commands still open the existing editor. This remains a debug-only preview pending device validation.
