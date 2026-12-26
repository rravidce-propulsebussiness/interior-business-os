import { useWorkspaceSearch } from '../data/use-workspace-search';
import { View } from 'react-native';
import { useScopedTask } from './useScopedTask';
import { selectedCustomer } from '../data/project-source';
import { useRegisterPage } from '../data/use-register-page';
import type { WorkspaceData } from '../data/workspace-types';
import { Button, Field, Notice, ui } from './components';

export function CustomerPicker({
  select,
}: {
  select(link: WorkspaceData): void;
}) {
  const { search, setSearch, offset, setOffset } =
    useWorkspaceSearch('customers');
  const page = useRegisterPage('customers', search, offset);
  const task = useScopedTask(JSON.stringify([search, offset]));
  const choices = page.rows.filter(({ row }) => {
    const name = row.data.display_name;
    return typeof name === 'string' && name.trim();
  });
  async function choose(row: (typeof page.rows)[number]['row']) {
    const operation = task.begin();
    if (!operation) return;
    try {
      const link = await selectedCustomer(
        operation.store,
        row,
        operation.isCurrent,
      );
      operation.assertCurrent();
      select(link);
      operation.finish();
    } catch {
      if (operation.isCurrent()) page.retry();
      operation.finish('Customer details changed or could not be verified.');
    }
  }
  return (
    <View style={{ gap: 10 }}>
      <Field
        label="Find an existing customer"
        value={search}
        onChange={setSearch}
      />
      {page.error && (
        <Button title="Retry customer search" onPress={page.retry} />
      )}
      {!!task.message && <Notice error>{task.message}</Notice>}
      {!page.error && !page.loading && !choices.length && (
        <Notice>No customers found. Save a customer in Customers first.</Notice>
      )}
      {choices.map(({ row, kind }) => {
        const name = row.data.display_name;
        if (typeof name !== 'string' || !name.trim()) return null;
        const phone = row.data.phone;
        const suffix = typeof phone === 'string' && phone ? ' · ' + phone : '';
        return (
          <Button
            key={kind + row.id}
            title={`Select ${name.trim()}${suffix}`}
            secondary
            disabled={page.loading || task.busy || !task.available}
            onPress={() => void choose(row)}
          />
        );
      })}
      <View style={ui.row}>
        <Button
          title="Previous customers"
          disabled={page.loading || !offset}
          secondary
          onPress={() => setOffset(Math.max(0, offset - 25))}
        />
        <Button
          title="More customers"
          disabled={page.loading || !page.hasMore}
          secondary
          onPress={() => setOffset(offset + 25)}
        />
      </View>
    </View>
  );
}
