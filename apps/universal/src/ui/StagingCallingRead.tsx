import { randomUUID } from 'expo-crypto';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { admissionLifecycle } from '../auth/admission-lifecycle';
import { CallingReadTransport } from '../auth/calling-read-transport';
import { authController } from '../auth/client';
import type { ScopedWorkspaceStore } from '../data/workspace-types';
import { Button, Card, Notice, ui } from './components';

type Feedback = Readonly<{
  lines: readonly string[] | null;
  busy: boolean;
  message: string;
}>;

/** Staging observations only. No automatic polling, call controls or retained
 * customer details. Every line selection performs a new server-authorized read. */
export function StagingCallingRead({
  online,
  disabled,
  workspace,
}: {
  online: boolean;
  disabled: boolean;
  workspace?: ScopedWorkspaceStore;
}) {
  const [scope] = useState(() => authController.scope.capture());
  const view = useMemo(
    () => ({ online, disabled, workspace }),
    [online, disabled, workspace],
  );
  const committed = useRef<typeof view | null>(null);
  const sequence = useRef(0);
  const pending = useRef(false);
  const activeRead = useRef<AbortController | null>(null);
  const expiry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [snapshot, setSnapshot] = useState<
    (Feedback & { view: typeof view }) | null
  >(null);

  useLayoutEffect(() => {
    committed.current = view;
    const invalidate = () => {
      sequence.current += 1;
      pending.current = false;
      activeRead.current?.abort();
      activeRead.current = null;
      if (expiry.current !== null) clearTimeout(expiry.current);
      expiry.current = null;
    };
    const retire = () => {
      invalidate();
      setSnapshot(null);
    };
    const stopScope = authController.scope.subscribe(retire);
    const stopLifecycle = admissionLifecycle.subscribe(retire);
    return () => {
      committed.current = null;
      invalidate();
      stopScope();
      stopLifecycle();
    };
  }, [view]);

  const currentAccount = () =>
    authController.scope.isCurrent(scope) &&
    (!workspace ||
      (workspace.isActive() &&
        workspace.scope.userId === scope.userId &&
        workspace.scope.organizationId === scope.organizationId));
  const configuration = authController.configuration;
  if (
    !configuration.enabled ||
    configuration.config.environment !== 'staging' ||
    !scope.organizationId ||
    !currentAccount()
  )
    return null;

  const feedback = snapshot?.view === view ? snapshot : null;
  const available = online && !disabled;

  async function check(line: string | null) {
    if (
      !available ||
      committed.current !== view ||
      !currentAccount() ||
      !admissionLifecycle.isForeground() ||
      pending.current ||
      (line !== null && !feedback?.lines?.includes(line))
    )
      return;
    const attempt = ++sequence.current;
    const controller = new AbortController();
    activeRead.current = controller;
    pending.current = true;
    if (expiry.current !== null) clearTimeout(expiry.current);
    expiry.current = null;
    const current = () =>
      committed.current === view &&
      sequence.current === attempt &&
      !controller.signal.aborted &&
      currentAccount() &&
      admissionLifecycle.isForeground();
    const lines = line === null ? null : (feedback?.lines ?? null);
    setSnapshot({ view, lines, busy: true, message: '' });
    try {
      const transport = new CallingReadTransport(
        authController.configuration,
        authController,
        line,
        admissionLifecycle,
      );
      const requestId = randomUUID();
      if (line === null) {
        const result = await transport.lines(requestId, controller.signal);
        if (!current()) return;
        setSnapshot({
          view,
          lines: result.kind === 'observed' ? result.response.lines : null,
          busy: false,
          message:
            result.kind === 'observed'
              ? ''
              : 'Could not verify the reviewed calling lines.',
        });
      } else {
        const result = await transport.incoming(requestId, controller.signal);
        if (!current()) return;
        if (
          result.kind !== 'observed' ||
          result.response.action !== 'incoming'
        ) {
          setSnapshot({
            view,
            lines: null,
            busy: false,
            message:
              'Incoming call status is not confirmed. Refresh the lines.',
          });
          return;
        }
        const call = result.response.call;
        setSnapshot({
          view,
          lines,
          busy: false,
          message: call
            ? 'An eligible incoming call was observed. Answering is not enabled.'
            : 'No eligible incoming call was observed at this check.',
        });
        if (call) {
          expiry.current = setTimeout(() => {
            if (!current()) return;
            expiry.current = null;
            setSnapshot({
              view,
              lines,
              busy: false,
              message: 'The observed ring window expired. Check again.',
            });
          }, call.remainingMs);
        }
      }
    } catch {
      if (current())
        setSnapshot({
          view,
          lines: null,
          busy: false,
          message: 'The calling observation is unavailable.',
        });
    } finally {
      if (sequence.current === attempt) {
        pending.current = false;
        if (activeRead.current === controller) activeRead.current = null;
      }
    }
  }

  return (
    <Card title="WhatsApp calling checks">
      <Text style={ui.muted}>
        Check the connected lines assigned to this staging account. These are
        read-only observations, not live incoming call controls.
      </Text>
      <Button
        title="Refresh reviewed calling lines"
        secondary
        busy={feedback?.busy ?? false}
        disabled={!available}
        onPress={() => void check(null)}
      />
      {available && feedback?.lines && (
        <View style={{ gap: 10 }}>
          {feedback.lines.length === 0 && (
            <Text style={ui.muted}>No reviewed connected lines available.</Text>
          )}
          {feedback.lines.map((line, index) => (
            <Button
              key={line}
              title={`Check line ${index + 1} · ${line.slice(-8)}`}
              secondary
              disabled={feedback.busy}
              onPress={() => void check(line)}
            />
          ))}
        </View>
      )}
      {available && !!feedback?.message && <Notice>{feedback.message}</Notice>}
    </Card>
  );
}
