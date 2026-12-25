import { View } from 'react-native';
import { Button, Notice } from './components';
import { rememberAttachment } from './DocumentActions';
import { useScopedTask } from './useScopedTask';

export function ExportActions({
  name,
  content,
  disabled = false,
}: {
  name: string;
  content: string;
  disabled?: boolean;
}) {
  const task = useScopedTask(`${name}\0${content}`);
  async function save() {
    if (disabled) return;
    const operation = task.begin();
    if (!operation) return;
    let message = '';
    try {
      await operation.store.flush();
      operation.assertCurrent();
      const attachment = await operation.devices.createTextAttachment(
        name,
        content,
        'text/csv',
      );
      try {
        operation.assertCurrent();
        await rememberAttachment(operation.store, attachment);
      } catch (error) {
        await operation.devices.deleteAttachment(attachment).catch(() => {});
        throw error;
      }
      operation.assertCurrent();
      message =
        'The CSV is saved in Documents. Open it there to download or share.';
    } catch {
      message =
        'The CSV could not be saved. Keep this draft open and check its save status.';
    } finally {
      operation.finish(message);
    }
  }
  return (
    <View style={{ gap: 12 }}>
      <Button
        title="Save CSV in Documents"
        secondary
        disabled={disabled || !task.available}
        busy={task.busy}
        onPress={() => void save()}
      />
      {!!task.message && <Notice>{task.message}</Notice>}
    </View>
  );
}
