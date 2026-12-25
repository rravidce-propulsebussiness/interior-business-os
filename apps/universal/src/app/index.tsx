import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useWorkspace } from '../data/WorkspaceProvider';
import type { ScopedWorkspaceStore } from '../data/workspace-types';
import { Card, Notice, Screen, ui } from '../ui/components';
import { colors } from '../ui/tokens';
import { canOpenWorkspaceRoute } from '../ui/workspace-navigation';

const shortcuts = [
  {
    title: 'Lead register',
    detail: 'Review enquiries and keep follow-ups ready.',
    path: '/modules/leads',
    mark: '01',
  },
  {
    title: 'Prepare a quotation',
    detail: 'Construction and interior calculations.',
    path: '/quotations',
    mark: '02',
  },
  {
    title: 'Plan production',
    detail: 'Cutlists, panel sizes and board layouts.',
    path: '/cutlist',
    mark: '03',
  },
  {
    title: 'Record site work',
    detail: 'Tasks, stock, inspections and handover.',
    path: '/operations',
    mark: '04',
  },
];
const emptyStats = { leads: 0, projects: 0, customers: 0, drafts: 0 };
export default function Dashboard() {
  const { store, generation, online, admission, isCurrentScope } =
    useWorkspace();
  const staging = store?.mode === 'verified';
  const [loaded, setStats] = useState<{
    owner: ScopedWorkspaceStore;
    counts: typeof emptyStats;
  } | null>(null);
  const stats = store && loaded?.owner === store ? loaded.counts : emptyStats;
  useEffect(() => {
    let active = true;
    if (!store) return;
    void Promise.all(
      ['leads', 'projects', 'customers'].map((module) =>
        Promise.all([
          store.can('record:read', module)
            ? store.list(module, { limit: 500 })
            : Promise.resolve([]),
          store.can('draft:read', module)
            ? store.listDrafts(module, { limit: 500 })
            : Promise.resolve([]),
        ]),
      ),
    )
      .then((rows) => {
        if (active && isCurrentScope(store))
          setStats({
            owner: store,
            counts: {
              leads: rows[0]![0].length,
              projects: rows[1]![0].length,
              customers: rows[2]![0].length,
              drafts: rows.reduce((sum, pair) => sum + pair[1].length, 0),
            },
          });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [store, generation, isCurrentScope]);
  return (
    <Screen
      title="Your business, in focus"
      subtitle="Plan the next step, prepare documents and keep work moving."
    >
      <View style={s.stats}>
        {[
          {
            label: 'Leads on this device',
            value: staging
              ? (admission?.recordCount ?? stats.leads)
              : stats.leads,
            available: store?.can('record:read', 'leads'),
          },
          {
            label: 'Local projects',
            value: stats.projects,
            available: store?.can('record:read', 'projects'),
          },
          {
            label: 'Customers',
            value: stats.customers,
            available: store?.can('record:read', 'customers'),
          },
          {
            label: 'Directory drafts',
            value: stats.drafts,
            available: ['leads', 'projects', 'customers'].some((module) =>
              store?.can('draft:read', module),
            ),
          },
        ]
          .filter((item) => item.available)
          .map(({ label, value }) => (
            <View key={label} style={s.stat}>
              <Text style={s.statLabel}>{label}</Text>
              <Text style={s.statValue}>{value}</Text>
              <Text style={ui.muted}>
                {staging ? 'Authorized staging snapshot' : 'Test workspace'}
              </Text>
            </View>
          ))}
      </View>
      <Card title="Start with what matters">
        <View style={s.grid}>
          {shortcuts
            .filter((item) => canOpenWorkspaceRoute(store, item.path))
            .map((item) => (
              <Pressable
                accessibilityRole="link"
                key={item.path}
                onPress={() => router.push(item.path as Href)}
                style={s.shortcut}
              >
                <Text style={s.number}>{item.mark}</Text>
                <Text style={s.shortcutTitle}>{item.title}</Text>
                <Text style={ui.muted}>{item.detail}</Text>
                <Text style={ui.link}>Open workspace →</Text>
              </Pressable>
            ))}
        </View>
      </Card>
      <Card title="Work wherever you are">
        <Text style={ui.body}>
          {staging
            ? 'View the latest authorized lead records on this device. Return to Account & sign-in to refresh them.'
            : online
              ? 'Records and drafts are read from protected local storage. Turning off your connection keeps the same workspace available.'
              : 'You are offline. Continue working with records already on this device. Your draft edits are saved locally.'}
        </Text>
        <Text style={ui.muted}>
          {staging
            ? 'Access is checked again after the app returns from the background.'
            : 'A local draft is not an issued quotation, posted invoice, confirmed payment or delivered message.'}
        </Text>
      </Card>
      <Notice>
        {staging
          ? 'Staging access is read only. Production release acceptance is still in progress.'
          : 'This development workspace contains synthetic records. Authentication, live synchronization and production release remain gated by acceptance testing.'}
      </Notice>
    </Screen>
  );
}
const s = StyleSheet.create({
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  stat: {
    flex: 1,
    minWidth: 155,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 18,
    gap: 10,
  },
  statLabel: { color: colors.muted, fontSize: 12 },
  statValue: {
    fontSize: 32,
    fontWeight: '700',
    color: colors.foreground,
    letterSpacing: -1,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  shortcut: {
    flex: 1,
    minWidth: 200,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 18,
    gap: 12,
  },
  number: { fontSize: 11, fontWeight: '700', color: '#cb4c14' },
  shortcutTitle: { color: colors.foreground, fontSize: 16, fontWeight: '700' },
});
