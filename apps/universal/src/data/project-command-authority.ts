import type { Command, Entry } from './outbox.ts';
import {
  envelope as decodeEnvelope,
  original as decodeOriginal,
  origin as decodeOrigin,
} from './workspace-command-codec.ts';
import {
  WorkspaceCommandAccessError,
  type WorkspaceCommandAuthority,
  type WorkspaceCommandAction,
  type WorkspaceCommandEnvelope,
  type WorkspaceCommandGuard,
} from './workspace-command-types.ts';

type Delegate = WorkspaceCommandAuthority & { close(): void };
function denied(): never {
  throw new WorkspaceCommandAccessError();
}

/** The one registry identity for this exact-project workspace. Gate and daily
 * report permissions stay with their original delegates; this closed router
 * never turns a project read, gate grant or retained row into report access. */
export class ProjectCommandAuthority implements WorkspaceCommandAuthority {
  readonly gate: Delegate;
  readonly report: Delegate;
  private closed = false;
  constructor(delegates: Readonly<{ gate: Delegate; report: Delegate }>) {
    this.gate = delegates.gate;
    this.report = delegates.report;
    if (!this.gate || !this.report || this.gate === this.report) denied();
    this.assertCurrent();
  }
  assertCurrent = () => {
    if (this.closed) denied();
    this.gate.assertCurrent();
    this.report.assertCurrent();
    if (this.closed) denied();
  };
  close = () => {
    if (this.closed) return;
    this.closed = true;
    try {
      this.gate.close();
    } finally {
      this.report.close();
    }
  };
  private guard(captured: WorkspaceCommandGuard): WorkspaceCommandGuard {
    if (typeof captured !== 'function') denied();
    return () => {
      this.assertCurrent();
      captured();
      this.assertCurrent();
    };
  }
  private forEnvelope(value: WorkspaceCommandEnvelope): Delegate {
    if (value.version === 3 && value.origin.kind === 'project-gate-v1')
      return this.gate;
    if (value.version === 5 && value.origin.kind === 'project-site-report-v1')
      return this.report;
    return denied();
  }
  admit(command: Command) {
    this.assertCurrent();
    const copied = decodeOriginal(command);
    const delegate =
      copied.operation === 'gate_add'
        ? this.gate
        : copied.operation === 'site_report'
          ? this.report
          : denied();
    const admitted = delegate.admit(copied);
    const origin = decodeOrigin(admitted.origin, copied);
    if (
      (copied.operation === 'gate_add' && origin.kind !== 'project-gate-v1') ||
      (copied.operation === 'site_report' &&
        origin.kind !== 'project-site-report-v1')
    )
      denied();
    const assertCurrent = this.guard(admitted.assertCurrent);
    assertCurrent();
    return Object.freeze({ origin, assertCurrent });
  }
  capture(
    action: WorkspaceCommandAction,
    input: WorkspaceCommandEnvelope,
    next?: Entry,
  ) {
    this.assertCurrent();
    const value = decodeEnvelope(input);
    const assertCurrent = this.guard(
      this.forEnvelope(value).capture(action, value, next),
    );
    assertCurrent();
    return assertCurrent;
  }
  captureDraftLookup(draftId: string) {
    this.assertCurrent();
    if (!this.gate.captureDraftLookup) denied();
    const lookup = this.gate.captureDraftLookup(draftId);
    const origin = decodeOrigin(lookup.origin);
    if (origin.kind !== 'project-gate-v1') denied();
    const assertCurrent = this.guard(lookup.assertCurrent);
    assertCurrent();
    return Object.freeze({ origin, assertCurrent });
  }
  captureSiteReportDraftLookup(draftId: string) {
    this.assertCurrent();
    if (!this.report.captureSiteReportDraftLookup) denied();
    const lookup = this.report.captureSiteReportDraftLookup(draftId);
    const origin = decodeOrigin(lookup.origin);
    if (origin.kind !== 'project-site-report-v1') denied();
    const assertCurrent = this.guard(lookup.assertCurrent);
    assertCurrent();
    return Object.freeze({ origin, assertCurrent });
  }
}
