import { useState } from 'react';
import { View } from 'react-native';
import { customerLink } from '../data/project-source';
import { useRegisterPage } from '../data/use-register-page';
import type { WorkspaceData } from '../data/workspace-types';
import { Button, Field, Notice, ui } from './components';

export function CustomerPicker({
  select,
}: {
  select(link: WorkspaceData): void;
}) {
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const page = useRegisterPage('customers', search, offset);
  return (
    <View style={{ gap: 10 }}>
      <Field
        label="Find an existing customer"
        value={search}
        onChange={(value) => {
          setSearch(value.slice(0, 500));
          setOffset(0);
        }}
      />
      {page.error && (
        <Button title="Retry customer search" onPress={page.retry} />
      )}
      {!page.error && !page.loading && !page.rows.length && (
        <Notice>No customers found. Save a customer in Customers first.</Notice>
      )}
      {page.rows.map(({ row, kind }) => {
        const name = row.data.display_name;
        if (typeof name !== 'string' || !name.trim()) return null;
        const phone = row.data.phone;
        const suffix = typeof phone === 'string' && phone ? ' · ' + phone : '';
        return (
          <Button
            key={kind + row.id}
            title={`Select ${name.trim()}${suffix}`}
            secondary
            disabled={page.loading}
            onPress={() => select(customerLink(row))}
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
