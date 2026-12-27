import { useState } from 'react';
import { Text, View } from 'react-native';
import { useWorkspace } from '../data/WorkspaceProvider';
import type { LocalAttachment } from '../platform/device-types';
import { Button, Notice, ui } from './components';
import { useScopedTask } from './useScopedTask';

export function TextAttachmentPreview({ file }: { file: LocalAttachment }) {
  const { store } = useWorkspace();
  const task = useScopedTask(file.id);
  const [preview, setPreview] = useState<{
    owner: typeof store;
    text: string;
    truncated: boolean;
  } | null>(null);
  async function open() {
    const operation = task.begin();
    if (!operation) return;
    try {
      const result = await operation.devices.previewText(file);
      operation.assertCurrent();
      setPreview({ owner: operation.store, ...result });
      operation.finish();
    } catch {
      operation.finish('Unable to open this local file.');
    }
  }
  if (task.available && preview && preview.owner === store)
    return (
      <View>
        <Text selectable style={ui.body}>
          {preview.text}
        </Text>
        {preview.truncated && <Notice>Showing the first 32 KB.</Notice>}
        <Button title="Close preview" onPress={() => setPreview(null)} />
      </View>
    );
  return (
    <View>
      <Button
        title={'Read ' + file.name}
        secondary
        disabled={!task.available || task.busy}
        onPress={() => void open()}
      />
      {!!task.message && <Notice error>{task.message}</Notice>}
    </View>
  );
}
