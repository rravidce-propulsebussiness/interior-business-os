import { router, type Href } from 'expo-router';
import { useWorkspaceSearch } from '../../data/use-workspace-search';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { operationFormDefinitions } from '../../domain/operation-form';
import { Empty, Field, Notice, Screen, ui } from '../../ui/components';
import { colors } from '../../ui/tokens';

export default function Operations() {
  const { search, setSearch } = useWorkspaceSearch('operations');
  const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups = [
    ...new Set(operationFormDefinitions.map((item) => item.group)),
  ];
  const sections = groups
    .map((group) => ({
      group,
      items: operationFormDefinitions.filter((item) => {
        if (item.group !== group) return false;
        if (!tokens.length) return true;
        const haystack = `${item.title} ${item.id} ${group}`
          .replaceAll('_', ' ')
          .toLowerCase();
        return tokens.every((token) => haystack.includes(token));
      }),
    }))
    .filter((section) => section.items.length > 0);
  return (
    <Screen
      title="Site operations"
      subtitle="Prepare work with the same field definitions and validation as the existing business engine."
    >
      <Field
        label="Find an operation"
        value={search}
        onChange={setSearch}
        placeholder="Inspection, work order, stock, snag…"
      />
      {sections.length ? (
        sections.map(({ group, items }) => (
          <View key={group} style={s.group}>
            <Text style={ui.section}>
              {group.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())}
            </Text>
            <View style={s.grid}>
              {items.map((item) => (
                <Pressable
                  accessibilityRole="link"
                  key={item.id}
                  onPress={() => router.push(`/operations/${item.id}` as Href)}
                  style={s.item}
                >
                  <Text style={s.title}>{item.title}</Text>
                  <Text style={ui.muted}>
                    {item.fields.length} fields · Local draft
                  </Text>
                  <Text style={ui.link}>Prepare →</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ))
      ) : (
        <Empty
          title="No matching operations"
          detail="Try a different keyword or clear the search to see all site operations."
        />
      )}
      <Notice>
        Preparing and validating a draft does not approve, post or submit the
        operation.
      </Notice>
    </Screen>
  );
}
const s = StyleSheet.create({
  group: { gap: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  item: {
    minWidth: 220,
    flexBasis: 250,
    flexGrow: 1,
    padding: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#fff',
    borderRadius: 12,
    gap: 10,
  },
  title: { color: colors.foreground, fontSize: 15, fontWeight: '600' },
});
