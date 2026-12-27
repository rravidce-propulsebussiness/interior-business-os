import { randomUUID } from 'expo-crypto';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import type {
  WhatsAppInboxRow,
  WhatsAppReadResponse,
} from '@business-os/core/universal-whatsapp-read';
import { admissionLifecycle } from '../auth/admission-lifecycle';
import { authController } from '../auth/client';
import { CallingReadTransport } from '../auth/calling-read-transport';
import { WhatsAppReadTransport } from '../auth/whatsapp-read-transport';
import {
  conversationMatches,
  messageDirection,
  messageText,
} from '../data/whatsapp-presentation';
import type { ScopedWorkspaceStore } from '../data/workspace-types';
import { Button, Card, Field, Notice, ui } from './components';

type Request =
  | { kind: 'lines' }
  | { kind: 'inbox'; line: string; page: number }
  | { kind: 'thread'; line: string; contact: WhatsAppInboxRow };

type InboxFilters = Readonly<{ query: string; unread: boolean }>;
const emptyFilters: InboxFilters = { query: '', unread: false };

type Feedback = Readonly<{
  lines: readonly string[] | null;
  result: WhatsAppReadResponse | null;
  page: number;
  filters: InboxFilters;
  busy: boolean;
  message: string;
}>;

function Conversations({
  rows,
  open,
  filters,
  changeFilters,
}: {
  rows: readonly WhatsAppInboxRow[];
  open(contact: WhatsAppInboxRow): void;
  filters: InboxFilters;
  changeFilters(filters: InboxFilters): void;
}) {
  const { query, unread } = filters;
  const matches = rows.filter((row) => conversationMatches(row, query, unread));
  return (
    <>
      <Field
        label="Search this conversation page"
        placeholder="Name, phone or latest message"
        value={query}
        onChange={(value) =>
          changeFilters({ query: value.slice(0, 200), unread })
        }
      />
      <View style={ui.row}>
        <Button
          title={unread ? 'Show all conversations' : 'Unread only'}
          secondary={!unread}
          onPress={() => changeFilters({ query, unread: !unread })}
        />
        {!!query && (
          <Button
            title="Clear search"
            secondary
            onPress={() => changeFilters({ query: '', unread })}
          />
        )}
      </View>
      {!matches.length && (
        <Text style={ui.body}>No matching conversations on this page.</Text>
      )}
      {matches.map((contact) => (
        <Card key={contact.id}>
          <Button
            title={contact.name || contact.wa_id}
            secondary
            onPress={() => open(contact)}
          />
          <Text style={ui.muted}>
            {contact.unread ? 'Unread · ' : ''}
            {new Date(contact.last_message_at).toLocaleString()}
          </Text>
          {contact.opted_out && <Notice>Contact opted out</Notice>}
          <Text style={ui.body}>{messageText(contact.last_message)}</Text>
        </Card>
      ))}
    </>
  );
}

function ThreadMessages({
  rows,
}: {
  rows: Extract<WhatsAppReadResponse, { action: 'thread' }>['rows'];
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const matches = rows.filter(
    (row) => !term || messageText(row.body).toLowerCase().includes(term),
  );
  return (
    <>
      <Field
        label="Search loaded messages"
        value={query}
        onChange={(value) => setQuery(value.slice(0, 200))}
        placeholder="Message text"
      />
      {!!query && (
        <Button title="Clear search" secondary onPress={() => setQuery('')} />
      )}
      {!matches.length && (
        <Text style={ui.body}>No matching messages in this view.</Text>
      )}
      {matches.map((message) => (
        <Card key={message.id}>
          <Text style={ui.muted}>
            {messageDirection(message.direction)} · {message.type} ·{' '}
            {message.status}
          </Text>
          <Text style={ui.body}>{messageText(message.body)}</Text>
          <Text style={ui.muted}>
            {new Date(message.occurred_at).toLocaleString()}
          </Text>
        </Card>
      ))}
    </>
  );
}

/** Shared staging inbox. Observations are not saved or reused offline until
 * a separate durable WhatsApp admission and projection has been reviewed. */
export function StagingWhatsAppInbox({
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
  const active = useRef<AbortController | null>(null);
  const [snapshot, setSnapshot] = useState<
    (Feedback & { view: typeof view }) | null
  >(null);

  useLayoutEffect(() => {
    committed.current = view;
    const cancel = () => {
      active.current?.abort();
      active.current = null;
    };
    const retire = () => {
      cancel();
      setSnapshot(null);
    };
    const stopScope = authController.scope.subscribe(retire);
    const stopLifecycle = admissionLifecycle.subscribe(retire);
    return () => {
      committed.current = null;
      cancel();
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
  const result = feedback?.result;

  async function read(request: Request) {
    if (
      !available ||
      committed.current !== view ||
      !currentAccount() ||
      !admissionLifecycle.isForeground() ||
      active.current ||
      (request.kind !== 'lines' && !feedback?.lines?.includes(request.line))
    )
      return;
    if (
      request.kind === 'thread' &&
      (result?.action !== 'inbox' ||
        result.connectionId !== request.line ||
        !result.rows.some(
          (row) =>
            row.id === request.contact.id &&
            row.wa_id === request.contact.wa_id,
        ))
    )
      return;
    const controller = new AbortController();
    active.current = controller;
    const current = () =>
      committed.current === view &&
      active.current === controller &&
      !controller.signal.aborted &&
      currentAccount() &&
      admissionLifecycle.isForeground();
    const page =
      request.kind === 'inbox' ? request.page : (feedback?.page ?? 1);
    const lines = request.kind === 'lines' ? null : (feedback?.lines ?? null);
    const filters =
      request.kind !== 'lines' && result?.connectionId === request.line
        ? (feedback?.filters ?? emptyFilters)
        : emptyFilters;
    const update = (value: Partial<Feedback>) => {
      if (current())
        setSnapshot({
          view,
          lines,
          page,
          filters,
          result: null,
          busy: false,
          message: '',
          ...value,
        });
    };
    update({ busy: true });
    try {
      const requestId = randomUUID();
      if (request.kind === 'lines') {
        const transport = new CallingReadTransport(
          authController.configuration,
          authController,
          null,
          admissionLifecycle,
        );
        const observed = await transport.lines(requestId, controller.signal);
        update(
          observed.kind === 'observed'
            ? { lines: observed.response.lines }
            : { message: 'Could not verify the available WhatsApp lines.' },
        );
      } else {
        const transport = new WhatsAppReadTransport(
          authController.configuration,
          authController,
          request.line,
          admissionLifecycle,
        );
        const observed = await transport.read(
          request.kind === 'inbox'
            ? { action: 'inbox', requestId, page: request.page }
            : {
                action: 'thread',
                requestId,
                contactId: request.contact.id,
                waId: request.contact.wa_id,
              },
          controller.signal,
        );
        update(
          observed.kind === 'observed'
            ? { result: observed.response }
            : {
                lines: null,
                filters: emptyFilters,
                message:
                  'The conversation read was not confirmed. Refresh the lines.',
              },
        );
      }
    } catch {
      update({
        lines: null,
        filters: emptyFilters,
        message: 'WhatsApp is unavailable for this check.',
      });
    } finally {
      if (active.current === controller) active.current = null;
    }
  }

  return (
    <Card title="WhatsApp conversations">
      <Text style={ui.muted}>
        Read-only staging conversations. Sending, attachment retrieval and
        offline synchronization are not enabled here.
      </Text>
      <Button
        title="Refresh WhatsApp lines"
        secondary
        disabled={!available}
        busy={feedback?.busy ?? false}
        onPress={() => void read({ kind: 'lines' })}
      />
      {available && feedback?.lines && (
        <View style={{ gap: 8 }}>
          {feedback.lines.length === 0 && (
            <Text style={ui.muted}>No reviewed connected lines available.</Text>
          )}
          {feedback.lines.map((line, index) => (
            <Button
              key={line}
              title={`Open inbox ${index + 1} · ${line.slice(-8)}`}
              secondary
              disabled={feedback.busy}
              onPress={() => void read({ kind: 'inbox', line, page: 1 })}
            />
          ))}
        </View>
      )}
      {available && result?.action === 'inbox' && (
        <View style={{ gap: 10 }}>
          <Text style={ui.muted}>Conversation page {result.page}</Text>
          {result.rows.length === 0 ? (
            <Text style={ui.body}>No conversations on this page.</Text>
          ) : (
            <Conversations
              key={result.requestId}
              rows={result.rows}
              filters={feedback?.filters ?? emptyFilters}
              changeFilters={(filters) =>
                setSnapshot((previous) =>
                  previous?.view === view && previous.result === result
                    ? { ...previous, filters }
                    : previous,
                )
              }
              open={(contact) =>
                void read({
                  kind: 'thread',
                  line: result.connectionId,
                  contact,
                })
              }
            />
          )}
          {result.page > 1 && (
            <Button
              title="Previous conversations"
              secondary
              onPress={() =>
                void read({
                  kind: 'inbox',
                  line: result.connectionId,
                  page: result.page - 1,
                })
              }
            />
          )}
          {result.hasMore && result.page < 10000 && (
            <Button
              title="More conversations"
              secondary
              onPress={() =>
                void read({
                  kind: 'inbox',
                  line: result.connectionId,
                  page: result.page + 1,
                })
              }
            />
          )}
        </View>
      )}
      {available && result?.action === 'thread' && (
        <View style={{ gap: 10 }}>
          <Button
            title="Back to conversations"
            secondary
            onPress={() =>
              void read({
                kind: 'inbox',
                line: result.connectionId,
                page: feedback?.page ?? 1,
              })
            }
          />
          <Text style={ui.body}>
            {result.contact.name || result.contact.wa_id}
          </Text>
          {result.contact.opted_out && <Notice>Contact opted out</Notice>}
          <Text style={ui.muted}>
            Recent messages only. This is not the complete conversation history.
          </Text>
          <ThreadMessages key={result.requestId} rows={result.rows} />
        </View>
      )}
      {available && !!feedback?.message && <Notice>{feedback.message}</Notice>}
    </Card>
  );
}
