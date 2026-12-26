import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ phone: false }));
vi.mock('./operation-snag-actions', () => ({
  submitOperationSnag: vi.fn(),
  lookupOperationSnag: vi.fn(),
}));
vi.mock('../phone-draft-mode', () => ({ usesPhoneDraft: () => state.phone }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../phone-editor', () => ({
  isOperationSnag: () => false,
  openOperationSnagChannel: vi.fn(),
  openOperationSnagCancellationChannel: vi.fn(),
}));
import {
  OperationSnagEntry,
  OperationSnagRecordWorkspace,
  OperationSnagSiteForm,
  OperationSnagWorkspace,
} from './operation-snag-workspace';
import { OPERATION_SNAG_ACTIONS } from './operation-snag-types';
import {
  snagIdentity,
  snagIds,
  snagWorkspace,
} from './operation-snag-ui.test-fixtures';
beforeEach(() => {
  state.phone = false;
});
describe('shared hosted and bundled snag entries', () => {
  it('keeps hosted SiteForm creation fields and Save label', () => {
    const html = renderToStaticMarkup(
      createElement(OperationSnagSiteForm, {
        project: snagIds.project,
        snagWorkspace: snagWorkspace(),
      }),
    );
    for (const label of [
      'aria-label="Title"',
      'aria-label="Description"',
      'aria-label="Priority"',
      '>Save</button>',
    ])
      expect(html).toContain(label);
    expect(html).not.toContain('Queue saved');
    expect(html).not.toContain('type="date"');
  });
  it.each(OPERATION_SNAG_ACTIONS)(
    'routes %s through its retained shared form with the authoritative context',
    (action) => {
      const identity = snagIdentity(action),
        context = snagWorkspace(),
        html = renderToStaticMarkup(
          createElement(OperationSnagEntry, {
            action,
            context,
            initial: {
              project_id: identity.projectId,
              ...(identity.mode === 'creation'
                ? { draft_id: identity.recordId }
                : { id: identity.recordId }),
            },
          }),
        );
      expect(html).toContain('<form');
      expect(html).not.toContain('could not be confirmed');
      if (action === 'snag_assign') {
        expect(html).toContain('Subcontractor/vendor');
        expect(html).toContain('Member');
      } else if (action !== 'snag_create') {
        expect(html).toContain(
          context.records.find(
            (entry) => entry.record.id === identity.recordId,
          )!.record.resolution,
        );
        expect(html).toContain('Verification');
      }
    },
  );
  it('opens an independently identified native creation from the SiteForm entry without generic queueing', () => {
    state.phone = true;
    const context = snagWorkspace(),
      html = renderToStaticMarkup(
        createElement(OperationSnagSiteForm, {
          project: context.projectId,
          snagWorkspace: context,
        }),
      );
    expect(html).toContain('Start independent snag preparation');
    expect(html).toContain('Find saved snag preparations');
    expect(html).not.toContain('<form');
    const selected = renderToStaticMarkup(
      createElement(OperationSnagWorkspace, {
        ...context,
        action: 'snag_create',
        identity: snagIdentity(),
      }),
    );
    expect(selected).toContain('Open independent snag preparation');
    expect(selected).toContain('Prepare another independent snag');
  });
  it('keeps record detail actions limited to current authority while exposing protected history separately', () => {
    state.phone = true;
    const context = snagWorkspace(),
      html = renderToStaticMarkup(
        createElement(OperationSnagRecordWorkspace, {
          context,
          recordId: snagIds.record,
        }),
      );
    expect(html).toContain('/command/snag_assign?project=');
    expect(html).toContain('/command/snag_in_progress?project=');
    expect(html).not.toContain('/command/snag_closed?project=');
    expect(html).toContain('Saved snag actions for this record');
  });
  it('holds mismatched projects or mixed canonical/local identities instead of editing a neighboring record', () => {
    const context = snagWorkspace();
    expect(
      renderToStaticMarkup(
        createElement(OperationSnagEntry, {
          action: 'snag_assign',
          context,
          initial: { project_id: snagIds.peer, id: snagIds.record },
        }),
      ),
    ).not.toContain('<form');
    expect(
      renderToStaticMarkup(
        createElement(OperationSnagEntry, {
          action: 'snag_create',
          context,
          initial: {
            project_id: snagIds.project,
            id: snagIds.record,
            draft_id: snagIds.creation,
          },
        }),
      ),
    ).not.toContain('<form');
  });
});
