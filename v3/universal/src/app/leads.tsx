import { Link } from 'expo-router';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { filterLeads } from '../data/lead-directory';
import type { LeadCategory, LeadSummary } from '../data/lead-directory';
import { leadListResource } from '../data/lead-list-resource';
import { colors, desktopBreakpoint } from '../ui/tokens';

const filters = [
  { label: 'All', value: null },
  { label: 'Open', value: 'open' },
  { label: 'Won', value: 'won' },
  { label: 'Lost', value: 'lost' },
] as const;

const categoryLabels: Record<Exclude<LeadCategory, null>, string> = {
  construction: 'Construction',
  interior: 'Interiors',
  technology: 'Technology',
  combined: 'Construction and interiors',
};

function LeadRow({ lead, wide }: { lead: LeadSummary; wide: boolean }) {
  const category = lead.category ? categoryLabels[lead.category] : 'Needs classification';
  return (
    <View style={[styles.row, wide && styles.rowWide]} testID={'lead-' + lead.id}>
      <View style={styles.identity}>
        <Text style={styles.name}>{lead.name}</Text>
        <Text style={styles.secondary}>{lead.number}{lead.location ? ' · ' + lead.location : ''}</Text>
      </View>
      <View style={styles.description}>
        <Text style={styles.primaryText}>{category}</Text>
        {lead.requirement ? <Text style={styles.secondary}>{lead.requirement}</Text> : null}
      </View>
      <View style={styles.tags}>
        <Text style={styles.stage}>{lead.stageName}</Text>
        {lead.priority === 'high' ? <Text style={styles.priority}>High priority</Text> : null}
      </View>
    </View>
  );
}

export default function LeadsScreen() {
  const snapshot = useSyncExternalStore(leadListResource.subscribe, leadListResource.getSnapshot, leadListResource.getSnapshot);
  const [query, setQuery] = useState('');
  const [lifecycle, setLifecycle] = useState<string | null>(null);
  const { width } = useWindowDimensions();
  const wide = width >= desktopBreakpoint + 200;
  useEffect(() => { void leadListResource.ensure(); }, []);
  const rows = useMemo(() => snapshot.state === 'ready' ? filterLeads(snapshot.value, query, lifecycle) : [], [snapshot, query, lifecycle]);
  const count = snapshot.state === 'ready' ? snapshot.value.length : null;
  return (
    <View style={styles.screen}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.title}>Leads</Text>
        <Text style={styles.secondary}>Synthetic development directory · Local records only</Text>
      </View>
      <Link href="/lead-draft" style={styles.newDraft}>New lead draft</Link>
      <TextInput
        value={query}
        onChangeText={setQuery}
        accessibilityLabel="Search leads"
        placeholder="Search name, lead number, location, service"
        placeholderTextColor={colors.muted}
        style={styles.search}
      />
      <View style={styles.filters}>
        {filters.map((item) => (
          <Pressable
            key={item.label}
            accessibilityRole="button"
            accessibilityState={{ selected: item.value === lifecycle }}
            onPress={() => setLifecycle(item.value)}
            style={[styles.filter, item.value === lifecycle && styles.activeFilter]}
          >
            <Text style={[styles.filterLabel, item.value === lifecycle && styles.activeLabel]}>{item.label}</Text>
          </Pressable>
        ))}
      </View>
      {snapshot.state === 'error' ? (
        <View style={styles.empty}>
          <Text style={styles.primaryText}>Local lead storage is unavailable.</Text>
          <Pressable accessibilityRole="button" style={styles.retry} onPress={() => void leadListResource.ensure()}>
            <Text style={styles.activeLabel}>Retry local read</Text>
          </Pressable>
        </View>
      ) : snapshot.state !== 'ready' ? (
        <Text accessibilityLiveRegion="polite" style={styles.secondary}>Opening local records…</Text>
      ) : (
        <>
          <Text accessibilityLiveRegion="polite" style={styles.secondary}>{rows.length} of {count} leads</Text>
          <FlatList
            data={rows}
            keyExtractor={(lead) => lead.id}
            renderItem={({ item }) => <LeadRow lead={item} wide={wide} />}
            ListEmptyComponent={<View style={styles.empty}><Text style={styles.secondary}>No matching leads</Text></View>}
            keyboardShouldPersistTaps="handled"
            style={styles.list}
            contentContainerStyle={styles.listContent}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 16, gap: 12, backgroundColor: colors.background },
  heading: { gap: 4 },
  title: { fontSize: 26, fontWeight: '700', color: colors.foreground },
  secondary: { fontSize: 13, color: colors.muted, lineHeight: 20 },
  primaryText: { color: colors.foreground, fontSize: 14, lineHeight: 20 },
  newDraft: { color: colors.primary, fontWeight: '700', paddingVertical: 10, alignSelf: 'flex-start' },
  search: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 10, minHeight: 46, paddingHorizontal: 12, color: colors.foreground, fontSize: 14 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filter: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 20, paddingHorizontal: 14, minHeight: 44, justifyContent: 'center' },
  activeFilter: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterLabel: { color: colors.foreground, fontWeight: '600' },
  activeLabel: { color: colors.primaryForeground, fontWeight: '700' },
  list: { flex: 1 },
  listContent: { gap: 10, paddingBottom: 16 },
  row: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 12, padding: 14, gap: 8 },
  rowWide: { flexDirection: 'row', alignItems: 'center' },
  identity: { flex: 1, gap: 4 },
  name: { fontSize: 15, fontWeight: '700', color: colors.foreground },
  description: { flex: 1, gap: 3 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  stage: { color: colors.success, backgroundColor: colors.successSoft, padding: 8, borderRadius: 8, fontWeight: '600' },
  priority: { color: colors.warning, backgroundColor: colors.warningSoft, padding: 8, borderRadius: 8, fontWeight: '600' },
  empty: { backgroundColor: colors.surface, padding: 20, borderRadius: 12, gap: 12 },
  retry: { backgroundColor: colors.primary, padding: 12, alignSelf: 'flex-start', borderRadius: 8 },
});
