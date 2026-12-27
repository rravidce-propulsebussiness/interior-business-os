# Foreground automatic submission delivery

The shared staging workspace now offers an explicit, activation-scoped
Automatic sending switch (off by default). It uses one bounded foreground
scheduler per existing store, without a second database, command registry,
or transport. Lead creation, lead editing and project gate creation
register only successfully persisted, explicitly submitted queued originals,
including submissions recovered by reopening an exact editor after a fresh
command admission. Reconnection or explicit enablement can trigger the
existing exact worker for those registered IDs. It never creates a new command from a draft,
polls a directory, automatically resends an uncertain transaction, or
manufactures a receipt. Multiple registered commands are serialized.
A still-queued or failed job without a known eligibility deadline is not
repeatedly attempted in the same availability epoch. Temporary controller
contention has a bounded one-second delay. The scheduler reads the exact
retained queued entry before dispatch and honors its canonical next-attempt
deadline even across reconnects. Retired, disabled or superseded timers
cannot dispatch. Uncertain or terminal commands leave automatic delivery.

Disabling the switch, disconnecting, switching workspace or retiring the
admission invalidates the scheduler's connectivity capability. The existing
command worker and child admission continue to enforce current authority
and exact-original checks. Voluntary switching waits for accepted scheduler
work to settle before the existing store drain. New foreground activations
start with automatic delivery off; process restart does not restore live
issuer grants or automatically discover previous submissions.

This is a staging increment, not complete production synchronization.
Durable background grants, automatic authenticated queue discovery across
process restart, full module transport parity, live tenant and physical-device
acceptance remain release gates. Previously queued originals can be registered
only after the user reopens their exact editor with fresh command access. The read-side refresh
control and existing fixture preference are unchanged.
