import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { workspaceModules } from '../../domain/workspace-modules';
import { Field, Screen, ui } from '../../ui/components';
import { colors } from '../../ui/tokens';
import { useWorkspace } from '../../data/WorkspaceProvider';

export default function Modules() {
  const { store } = useWorkspace();
  const [search, setSearch] = useState('');
  const groups = [...new Set(workspaceModules.map((module) => module.group))];
  return (
    <Screen
      title="Business modules"
      subtitle="Local registers and drafts, grouped around your work."
    >
      <Field
        label="Find a module"
        value={search}
        onChange={setSearch}
        placeholder="Projects, inventory, finance…"
      />
      {groups.map((group) => {
        const matches = workspaceModules.filter(
          (module) =>
            (store?.can('record:read', module.id) ||
              store?.can('draft:read', module.id)) &&
            module.group === group &&
            `${module.title} ${module.id}`
              .toLowerCase()
              .includes(search.toLowerCase()),
        );
        if (!matches.length) return null;
        return (
          <View key={group} style={s.group}>
            <Text style={ui.section}>{group}</Text>
            <View style={s.grid}>
              {matches.map((module) => (
                <Pressable
                  key={module.id}
                  accessibilityRole="link"
                  onPress={() => router.push(`/modules/${module.id}` as Href)}
                  style={s.tile}
                >
                  <Text style={s.title}>{module.title}</Text>
                  <Text style={ui.muted}>
                    {module.fields.length &&
                    store?.can('draft:write', module.id)
                      ? 'Local register and draft editor'
                      : 'Read-only register'}
                  </Text>
                  <Text style={ui.link}>Open →</Text>
                </Pressable>
              ))}
            </View>
          </View>
        );
      })}
    </Screen>
  );
}
const s = StyleSheet.create({
  group: { gap: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: {
    minWidth: 200,
    flexBasis: 230,
    flexGrow: 1,
    padding: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#fff',
    borderRadius: 12,
    gap: 9,
  },
  title: { color: colors.foreground, fontSize: 15, fontWeight: '600' },
});
