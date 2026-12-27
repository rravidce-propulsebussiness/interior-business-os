import { View } from 'react-native';
import type { LocalAttachment } from '../platform/device-types';
import { supportsTextPreview } from '../platform/text-preview';
import { Button, Notice } from './components';
import { TextAttachmentPreview } from './TextAttachmentPreview';
import { useScopedTask } from './useScopedTask';

export function LocalAttachmentActions({ file }: { file: LocalAttachment }) {
  const task = useScopedTask(file.id);
  async function share() {
    const operation = task.begin();
    if (!operation) return;
    try {
      await operation.devices.shareAttachment(file);
      operation.finish();
    } catch {
      operation.finish('Unable to share this local file.');
    }
  }
  return (
    <View style={{ gap: 8 }}>
      {supportsTextPreview(file) && <TextAttachmentPreview file={file} />}
      <Button
        title={'Share ' + file.name}
        secondary
        busy={task.busy}
        disabled={!task.available}
        onPress={() => void share()}
      />
      {!!task.message && <Notice error>{task.message}</Notice>}
    </View>
  );
}
