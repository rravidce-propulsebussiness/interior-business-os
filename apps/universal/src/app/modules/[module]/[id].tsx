import { DraftRecovery } from '../../../ui/DraftRecovery';
import { router, useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';
import { useDraft } from '../../../data/use-draft';
import { workspaceModule } from '../../../domain/workspace-modules';
import {
  Badge,
  Button,
  Card,
  Empty,
  Notice,
  Screen,
  ui,
} from '../../../ui/components';
import { NativeFields } from '../../../ui/NativeFields';

export default function RecordEditor() {
  const params = useLocalSearchParams<{ module: string; id: string }>();
  const moduleId =
    typeof params.module === 'string' ? params.module : 'unknown';
  const id = typeof params.id === 'string' ? params.id : 'unknown';
  const definition = workspaceModule(moduleId);
  const defaults = Object.fromEntries(
    (definition?.fields ?? []).map((field) => [
      field.key,
      field.children ? [] : field.type === 'boolean' ? false : '',
    ]),
  );
  const draft = useDraft(moduleId, id, defaults);
  const { data, update, ready, status } = draft;
  return (
    <Screen
      title={definition?.title ?? 'Record'}
      subtitle="Draft edits are saved on this device as you work."
      actions={
        <Button
          title="Back to register"
          secondary
          onPress={() => router.back()}
        />
      }
    >
      <Badge
        tone={
          status === 'error'
            ? 'danger'
            : status === 'saved'
              ? 'success'
              : 'warning'
        }
      >
        {status === 'loading'
          ? 'Opening local draft…'
          : status === 'saving'
            ? 'Saving locally…'
            : status === 'error'
              ? 'Save failed · keep this screen open'
              : 'Saved locally · not submitted'}
      </Badge>
      <DraftRecovery draft={draft} />
      {ready && (
        <Card>
          {definition?.fields.length ? (
            <NativeFields
              fields={definition.fields}
              values={data}
              onChange={update}
            />
          ) : Object.keys(data).length ? (
            Object.entries(data).map(([key, value]) => (
              <Text key={key} style={ui.body}>
                {key.replaceAll('_', ' ')}:{' '}
                {typeof value === 'object'
                  ? JSON.stringify(value)
                  : String(value ?? '')}
              </Text>
            ))
          ) : (
            <Empty
              title="No record is available"
              detail="Return to the register and synchronize authorized records."
            />
          )}
        </Card>
      )}
      <Notice>
        These changes are a local draft. They have not changed a server record.
        Live submission requires the module’s authorized, idempotent server
        writer and receipt verification.
      </Notice>
    </Screen>
  );
}
