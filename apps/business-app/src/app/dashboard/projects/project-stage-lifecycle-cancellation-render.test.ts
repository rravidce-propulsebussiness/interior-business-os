import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhoneRow } from '../phone-editor';
import type * as CancellationProtocol from './project-stage-lifecycle-cancellation';
import type { ProjectStageCancellationReview } from './project-stage-lifecycle-cancellation';
import {
  ProjectStageCancellationControl,
  ProjectStageCancellationHistory,
  ProjectStageCancellationPanel,
} from './project-stage-lifecycle-cancellation-review';

const mock = vi.hoisted(() => ({ open: vi.fn(), history: vi.fn() }));
vi.mock('./project-stage-lifecycle-cancellation', async (original) => ({
  ...(await original<typeof CancellationProtocol>()),
  openProjectStageCancellation: mock.open,
  openProjectStageCancellationHistory: mock.history,
}));

const review = (): ProjectStageCancellationReview => ({
  supported: true,
  projectId: '11111111-1111-4111-8111-111111111111',
  stageId: '22222222-2222-4222-8222-222222222222',
  key: '33333333-3333-4333-8333-333333333333',
  target: {
    stageId: '22222222-2222-4222-8222-222222222222',
    title: 'Earlier foundation stage',
    context: '44444444-4444-4444-8444-444444444444:' + 'a'.repeat(32),
    version: 7,
    status: 'in_progress',
  },
  values: { action: 'pause' },
  status: 'review',
  token: 'b'.repeat(64),
  canCancel: true,
  reason: 'Native storage proved no dispatch occurred.',
});
const row = (): PhoneRow => ({
  key: review().key,
  kind: 'site',
  state: 'review',
  label: 'Stage action',
  input: {
    operation: 'stage_execution',
    projectId: review().projectId,
    target: review().target,
    values: review().values,
  },
});
beforeEach(() => vi.clearAllMocks());

describe('explicit stage cancellation UI', () => {
  it('offers inspection from a retained queue row without a current stage or any render-time bridge call', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectStageCancellationControl, { row: row() }),
    );
    expect(html).toContain('Review cancellation eligibility');
    expect(html).toContain('Review retained stage command');
    expect(html).not.toContain('Cancel unsent command and keep copy');
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.history).not.toHaveBeenCalled();
  });

  it('shows the full original action before an explicit cancellation with native proof', () => {
    const cancel = vi.fn();
    const html = renderToStaticMarkup(
      createElement(ProjectStageCancellationPanel, {
        review: review(),
        busy: false,
        unconfirmed: false,
        cancel,
      }),
    );
    expect(html).toContain('Earlier foundation stage');
    expect(html).toContain('Pause stage');
    expect(html).toContain('Original stage version 7');
    expect(html).toContain('Cancel unsent command and keep copy');
    expect(html).toContain('keep its full original saved copy');
    expect(html).not.toContain('Queue saved stage command');
    expect(cancel).not.toHaveBeenCalled();
  });

  it.each(['pending', 'review', 'sending', 'done'] as const)(
    'does not make phase %s a cancellation grant',
    (status) => {
      const html = renderToStaticMarkup(
        createElement(ProjectStageCancellationPanel, {
          review: { ...review(), status, canCancel: false },
          busy: false,
          unconfirmed: false,
          cancel: vi.fn(),
        }),
      );
      expect(html).not.toContain('Cancel unsent command and keep copy');
      expect(html).not.toContain('Retry same cancellation');
    },
  );

  it('keeps a repeated action disabled while cancellation is in flight and labels a lost acknowledgment retry precisely', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectStageCancellationPanel, {
        review: review(),
        busy: true,
        unconfirmed: true,
        cancel: vi.fn(),
      }),
    );
    expect(html).toContain('Retry same cancellation');
    expect(html).toMatch(/<button[^>]*disabled=""/);
    expect(html).not.toContain('Server acknowledged');
  });

  it('renders cancellation as a retained local terminal state without a server-success or new-command control', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectStageCancellationPanel, {
        review: {
          ...review(),
          status: 'cancelled',
          canCancel: false,
          archive: 'c'.repeat(64),
          cancellation: review().key,
        },
        busy: false,
        unconfirmed: false,
        cancel: vi.fn(),
      }),
    );
    expect(html).toContain('Cancelled before dispatch');
    expect(html).toContain('the stage was not changed');
    expect(html).not.toContain('server acknowledgment');
    expect(html).not.toContain('<button');
  });

  it('keeps canceled-source history discoverable without automatically reading, restoring, or resubmitting it', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectStageCancellationHistory),
    );
    expect(html).toContain('Review cancelled stage commands');
    expect(html).toContain('stages that were removed from the project');
    expect(mock.history).not.toHaveBeenCalled();
    expect(mock.open).not.toHaveBeenCalled();
    expect(html).not.toContain('Restore');
    expect(html).not.toContain('Submit');
  });
});
