import * as Crypto from 'expo-crypto';
import { useState } from 'react';
import { operationChoices, operationDraftId } from '../data/operation-drafts';
import { useWorkspaceRows } from '../data/use-workspace-rows';
import { useWorkspace } from '../data/WorkspaceProvider';
import { Button, Card, Notice } from './components';

export function OperationPicker({
  action,
  selected,
  choose,
}: {
  action: string;
  selected: string;
  choose(id: string): void;
}) {
  const context = useWorkspace();
  const [offset, setOffset] = useState(0);
  const { drafts, moreDrafts, loading, error } = useWorkspaceRows(
    context,
    'operation_drafts',
    action + ':',
    offset,
  );
  const choices = operationChoices(action, drafts);
  return (
    <Card title="Saved work on this device">
      <Notice>New drafts appear here after your first edit.</Notice>
      <Button
        title="New separate draft"
        onPress={() => choose(operationDraftId(action, Crypto.randomUUID()))}
      />
      <Button
        title="Open original draft"
        disabled={selected === action}
        secondary
        onPress={() => choose(action)}
      />
      {error && <Notice error>{error}</Notice>}
      {choices.map(({ id, title }) => (
        <Button
          key={id}
          title={'Open ' + title}
          secondary
          disabled={loading || selected === id}
          onPress={() => choose(id)}
        />
      ))}
      {offset > 0 && (
        <Button
          title="Previous drafts"
          secondary
          disabled={loading}
          onPress={() => setOffset(offset - 25)}
        />
      )}
      {moreDrafts && (
        <Button
          title="More drafts"
          secondary
          disabled={loading}
          onPress={() => setOffset(offset + 25)}
        />
      )}
    </Card>
  );
}
