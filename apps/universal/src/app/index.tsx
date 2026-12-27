import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useWorkspace } from '../data/WorkspaceProvider';
import type { ScopedWorkspaceStore } from '../data/workspace-types';
import {
  createDashboardCountCache,
  dashboardAccess,
  readDashboardCounts,
} from '../data/dashboard-counts';
import type { DashboardCounts } from '../data/dashboard-counts';
import { Button, Card, Notice, Screen, ui } from '../ui/components';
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
  {
    title: 'Site project register',
    detail: 'Open assigned projects and record gate activity.',
    path: '/modules/projects',
    mark: '05',
  },
];
const countCache = createDashboardCountCache();

export default function Dashboard() {
  const { store, generation, switching, isCurrentScope, admission } =
    useWorkspace();
  const staging = store?.mode === 'verified';
  const access =
    store && !switching && isCurrentScope(store) ? dashboardAccess(store) : '';
  const [retry, setRetry] = useState(0);
  const [loaded, setStats] = useState<{
    access: string;
    owner: ScopedWorkspaceStore;
    generation: number;
    counts: DashboardCounts | null;
    error: boolean;
  } | null>(null);
  const matching =
    store &&
    !switching &&
    isCurrentScope(store) &&
    loaded?.owner === store &&
    loaded.access === access &&
    loaded.generation === generation
      ? loaded
      : null;
  const stats =
    store && !switching && isCurrentScope(store)
      ? ((staging
          ? null
          : countCache.peek(store, generation, () => isCurrentScope(store))) ??
        matching?.counts ??
        null)
      : null;
  useEffect(() => {
    let active = true;
    if (!store || switching || !isCurrentScope(store)) return;
    const current = () => isCurrentScope(store);
    // Only fixture counts are reused across screen lifetimes. Verified edit
    // admissions may change permissions within an otherwise active workspace.
    const request =
      store.mode === 'fixture'
        ? countCache.load(store, generation, current)
        : readDashboardCounts(store, () => active && current());
    void request.then(
      (counts) => {
        if (active && current())
          setStats({ access, owner: store, generation, counts, error: false });
      },
      () => {
        if (active && current())
          setStats({
            access,
            owner: store,
            generation,
            counts: null,
            error: true,
          });
      },
    );
    return () => {
      active = false;
    };
  }, [store, generation, switching, isCurrentScope, retry, access]);
  return (
    <Screen
      title="Your business, in focus"
      subtitle="Plan the next step, prepare documents and keep work moving."
    >
      <View style={s.stats}>
        {[
          {
            label: 'Leads on this device',
            value: stats?.leads,
            available: store?.can('record:read', 'leads'),
          },
          {
            label: 'Local projects',
            value: stats?.projects,
            available: store?.can('record:read', 'projects'),
          },
          {
            label: 'Customers',
            value: stats?.customers,
            available: store?.can('record:read', 'customers'),
          },
          {
            label: 'Directory drafts',
            value: stats?.drafts,
            available: ['leads', 'projects', 'customers'].some((module) =>
              store?.can('draft:read', module),
            ),
          },
        ]
          .filter((item) => item.available)
          .map(({ label, value }) => (
            <View key={label} style={s.stat}>
              <Text style={s.statLabel}>{label}</Text>
              <Text style={s.statValue}>{value ?? '—'}</Text>
              <Text style={ui.muted}>
                {staging ? 'Authorized staging records' : 'Test workspace'}
              </Text>
            </View>
          ))}
      </View>
      {matching?.error && !stats ? (
        <View style={ui.row}>
          <Notice error>Local counts could not be read.</Notice>
          <Button
            title="Retry counts"
            secondary
            onPress={() => setRetry((value) => value + 1)}
          />
        </View>
      ) : null}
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
            ? admission?.projectId
              ? 'Open the assigned project to save a gate-entry draft or check an earlier submission.'
              : 'View authorized lead records on this device. Open Leads to refresh them or pause automatic updates.'
            : 'Read records and edit drafts from protected local storage, whether connected or disconnected. Your work is saved on this device.'}
        </Text>
        <Text style={ui.muted}>
          {staging
            ? 'Access is checked again after the app returns from the background.'
            : 'A local draft is not an issued quotation, posted invoice, confirmed payment or delivered message.'}
        </Text>
      </Card>
      <Notice>
        {staging
          ? 'Staging access is limited to the records and actions admitted for this workspace. Production release acceptance is still in progress.'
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
