import { Link, usePathname } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, desktopBreakpoint } from './tokens';

const destinations = [
  { href: '/', label: 'Overview' },
  { href: '/leads', label: 'Leads' },
  { href: '/fixture', label: 'Local storage test' },
] as const;

export function WorkspaceFrame({ children }: { children: ReactNode }) {
  const { width } = useWindowDimensions();
  const wide = width >= desktopBreakpoint;
  const pathname = usePathname();
  const activePath = pathname === '/lead-draft' ? '/leads' : pathname;
  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.brand}>Business OS</Text>
        <Text style={styles.notice}>Development only · Synthetic data</Text>
      </View>
      <View style={[styles.body, wide && styles.wide]}>
        <ScrollView
          horizontal={!wide}
          style={wide ? styles.sidebar : styles.mobileNav}
          contentContainerStyle={styles.nav}
        >
          {destinations.map(({ href, label }) => (
            <Link key={href} href={href} asChild>
              <Pressable
                accessibilityRole="link"
                accessibilityState={{ selected: href === activePath }}
                style={[styles.item, href === activePath && styles.selected]}
              >
                <Text style={[styles.label, href === activePath && styles.selectedLabel]}>{label}</Text>
              </Pressable>
            </Link>
          ))}
        </ScrollView>
        <View style={styles.main}>{children}</View>
      </View>
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: { backgroundColor: colors.surface, borderBottomWidth: 1, borderColor: colors.border, padding: 16, gap: 4 },
  brand: { fontSize: 22, fontWeight: '700', color: colors.foreground },
  notice: { color: colors.muted, fontSize: 12 },
  body: { flex: 1 },
  wide: { flexDirection: 'row' },
  sidebar: { flexGrow: 0, width: 248, borderRightWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  mobileNav: { flexGrow: 0, borderBottomWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  nav: { padding: 12, gap: 8 },
  item: { borderRadius: 8, paddingHorizontal: 12, paddingVertical: 14 },
  selected: { backgroundColor: colors.primary },
  label: { color: colors.foreground, fontWeight: '600' },
  selectedLabel: { color: colors.primaryForeground },
  main: { flex: 1, minWidth: 0 },
});
