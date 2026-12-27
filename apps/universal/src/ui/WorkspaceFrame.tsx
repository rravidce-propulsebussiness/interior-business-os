import {
  Link,
  router,
  useGlobalSearchParams,
  usePathname,
  type Href,
} from 'expo-router';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Pressable,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useWorkspace } from '../data/WorkspaceProvider';
import type {
  ScopedWorkspaceStore,
  WorkspaceDraftEditor,
} from '../data/workspace-types';
import { colors, desktopBreakpoint } from './tokens';
import { Button, Notice } from './components';
import { canOpenWorkspaceRoute } from './workspace-navigation';
import {
  navigationPreference,
  restoreNavigationPreference,
} from '../data/navigation-preference';

const destinations = [
  { href: '/', label: 'Dashboard', mark: 'D', group: 'WORKSPACE' },
  { href: '/modules/leads', label: 'Leads', mark: 'L', group: '' },
  { href: '/modules/customers', label: 'Customers', mark: 'C', group: '' },
  {
    href: '/quotations',
    label: 'Quotations',
    mark: 'Q',
    group: 'PLAN & EXECUTE',
  },
  { href: '/boq', label: 'Construction BOQ', mark: 'B', group: '' },
  { href: '/rcc', label: 'RCC & steel', mark: 'R', group: '' },
  { href: '/cutlist', label: 'Interior cutlist', mark: 'I', group: '' },
  { href: '/modules/projects', label: 'Projects', mark: 'P', group: '' },
  { href: '/operations', label: 'Site operations', mark: 'O', group: '' },
  { href: '/modules', label: 'All modules', mark: '+', group: 'MANAGE' },
  { href: '/documents', label: 'Documents & photos', mark: 'F', group: '' },
  { href: '/login', label: 'Account & sign-in', mark: 'A', group: '' },
  { href: '/settings', label: 'Sync & settings', mark: 'S', group: '' },
  { href: '/modules/whatsapp', label: 'WhatsApp', mark: 'W', group: '' },
] as const;

export function WorkspaceFrame({ children }: { children: ReactNode }) {
  const { width } = useWindowDimensions();
  const wide = width >= desktopBreakpoint;
  const pathname = usePathname();
  const { batch } = useGlobalSearchParams<{ batch?: string }>();
  const destination = navigationPreference(pathname, batch);
  const {
    online,
    account,
    store,
    error,
    kind,
    isCurrentScope,
    switching,
    returnToTestWorkspace,
  } = useWorkspace();
  const staging = kind === 'staging';
  const fixtureName = account === 0 ? 'A' : 'B';
  const available = canOpenWorkspaceRoute(store, pathname);
  const [navigationOwner, setNavigationOwner] =
    useState<ScopedWorkspaceStore | null>(null);
  const path = useRef(destination);
  const navigationEditor = useRef<{
    owner: ScopedWorkspaceStore;
    editor: WorkspaceDraftEditor;
  } | null>(null);
  const pendingRestore = useRef<{
    owner: ScopedWorkspaceStore;
    launchPath: string;
    target: string;
  } | null>(null);
  useLayoutEffect(() => {
    path.current = destination;
  }, [destination]);
  useEffect(() => {
    let active = true;
    if (
      !store ||
      !store.can('draft:read', 'preferences') ||
      !store.can('draft:write', 'preferences')
    )
      return;
    const launchPath = path.current;
    void store
      .getDraftState('preferences', 'last-navigation')
      .then((state) => {
        const saved = state.draft;
        if (!active || !isCurrentScope(store)) return;
        navigationEditor.current = {
          owner: store,
          editor: store.createDraftEditor(
            'preferences',
            'last-navigation',
            state.revision,
          ),
        };
        const previous = restoreNavigationPreference(saved?.data.path);
        if (
          active &&
          isCurrentScope(store) &&
          Platform.OS !== 'web' &&
          launchPath === '/' &&
          path.current === launchPath &&
          previous !== null
        ) {
          pendingRestore.current = {
            owner: store,
            launchPath,
            target: previous,
          };
          router.replace(previous as Href);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (
          active &&
          isCurrentScope(store) &&
          navigationEditor.current?.owner === store
        )
          setNavigationOwner(store);
      });
    return () => {
      active = false;
      if (navigationEditor.current?.owner === store) {
        navigationEditor.current.editor.close();
        navigationEditor.current = null;
      }
      if (pendingRestore.current?.owner === store)
        pendingRestore.current = null;
    };
  }, [store, isCurrentScope]);
  useEffect(() => {
    if (
      !store ||
      navigationOwner !== store ||
      !isCurrentScope(store) ||
      destination === null
    )
      return;
    const restoring = pendingRestore.current;
    if (restoring?.owner === store) {
      // Do not replace the saved destination with the launch screen while
      // the native router is still committing its asynchronous replacement.
      if (
        destination === restoring.launchPath &&
        destination !== restoring.target
      )
        return;
      pendingRestore.current = null;
    }
    const editor = navigationEditor.current;
    if (editor?.owner !== store) return;
    void editor.editor.save({ path: destination }).catch(async () => {
      // Last navigation is an optional preference. Its failed save may be discarded; unfinished
      // business form editors retain their own failure barriers until the user retries/discards.
      await editor.editor.discard().catch(() => undefined);
      if (navigationEditor.current === editor) {
        navigationEditor.current = null;
        setNavigationOwner(null);
      }
    });
  }, [store, destination, navigationOwner, isCurrentScope]);
  return (
    <SafeAreaView style={s.root}>
      <View style={s.header}>
        <View style={s.brandRow}>
          <View style={s.brandMark}>
            <Text style={s.brandLetter}>P</Text>
          </View>
          <View>
            <Text style={s.brand}>Propulse</Text>
            <Text style={s.brandCaption}>BUSINESS OS</Text>
          </View>
        </View>
        <View style={s.headerRight}>
          <View style={[s.dot, !online && s.offlineDot]} />
          <Text
            testID="workspace-connectivity"
            accessibilityLabel={
              online
                ? 'Network available'
                : store
                  ? 'Offline · saved on device'
                  : 'Offline'
            }
            numberOfLines={1}
            style={s.status}
          >
            {online ? 'Online' : 'Offline'}
          </Text>
          <View style={s.avatar}>
            <Text style={s.avatarText}>
              {staging ? 'S' : fixtureName}
            </Text>
          </View>
        </View>
      </View>
      <View style={s.testNotice}>
        <Text
          testID={
            store && !staging && !switching
              ? `workspace-banner:${fixtureName}`
              : undefined
          }
          style={s.testText}
        >
          {staging
            ? 'V3 development · Authorized staging company · Limited access'
            : `V3 development · Isolated test workspace ${fixtureName} · No production connection`}
        </Text>
      </View>
      <View style={[s.body, wide && s.wide]}>
        <ScrollView
          testID="workspace-navigation"
          keyboardShouldPersistTaps="handled"
          horizontal={!wide}
          style={wide ? s.sidebar : s.mobileNav}
          contentContainerStyle={[s.nav, !wide && s.mobileItems]}
          showsHorizontalScrollIndicator={false}
        >
          {destinations
            .filter(({ href }) => canOpenWorkspaceRoute(store, href))
            .map(({ href, label, mark, group }) => (
              <View key={href}>
                {wide && !!group && <Text style={s.group}>{group}</Text>}
                <Link href={href as Href} asChild>
                  <Pressable
                    accessibilityRole="link"
                    testID={`workspace-nav:${href}`}
                    accessibilityState={{ selected: href === pathname }}
                    style={StyleSheet.flatten([
                      s.item,
                      href === pathname && s.selected,
                    ])}
                  >
                    <Text
                      style={[s.mark, href === pathname && s.selectedLabel]}
                    >
                      {mark}
                    </Text>
                    <Text
                      style={[s.label, href === pathname && s.selectedLabel]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                </Link>
              </View>
            ))}
          {wide && (
            <View style={s.sidebarFooter}>
              <Text style={s.footerTitle}>Your work stays with you</Text>
              <Text style={s.footerBody}>
                One workspace for web, tablet and phone.
              </Text>
            </View>
          )}
        </ScrollView>
        <View testID="workspace-content" style={[s.main, wide && s.wideMain]}>
          {error && (
            <View style={s.fatal}>
              <Text accessibilityRole="alert" style={s.error}>
                {error}
              </Text>
            </View>
          )}
          {available ? (
            children
          ) : (
            <View style={s.fatal}>
              <Notice>
                {staging
                  ? 'This screen is not available with the current staging access.'
                  : error && !switching
                    ? 'Protected local storage is unavailable.'
                    : 'Opening protected local storage…'}
              </Notice>
              {!staging && !store && error && (
                <Button
                  title="Retry local storage"
                  disabled={switching}
                  onPress={() => {
                    void returnToTestWorkspace().catch(() => undefined);
                  }}
                />
              )}
              <Button
                title="Account & sign-in"
                secondary
                onPress={() => router.push('/login')}
              />
            </View>
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 22,
    paddingVertical: 14,
    gap: 12,
  },
  brandRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  brandMark: {
    height: 36,
    width: 36,
    borderRadius: 11,
    backgroundColor: colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  brandLetter: { color: '#fff', fontWeight: '800', fontSize: 23 },
  brand: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.foreground,
    letterSpacing: -0.6,
  },
  brandCaption: {
    fontSize: 9,
    fontWeight: '600',
    letterSpacing: 2,
    color: colors.muted,
    marginTop: 2,
  },
  headerRight: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  dot: {
    height: 7,
    width: 7,
    borderRadius: 4,
    backgroundColor: colors.success,
  },
  offlineDot: { backgroundColor: '#b9760b' },
  status: {
    color: colors.muted,
    fontSize: 11,
    width: 48,
    textAlign: 'center',
  },
  avatar: {
    width: 33,
    height: 33,
    borderRadius: 17,
    marginLeft: 10,
    backgroundColor: '#fff0e6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#bb3c04', fontWeight: '700' },
  testNotice: {
    paddingHorizontal: 22,
    paddingVertical: 6,
    backgroundColor: '#fff1da',
    borderBottomWidth: 1,
    borderColor: '#f1dfbf',
  },
  testText: { fontSize: 11, lineHeight: 17, color: '#76551d' },
  body: { flex: 1 },
  wide: { flexDirection: 'row', flexWrap: 'wrap' },
  sidebar: {
    flexGrow: 0,
    width: 234,
    borderRightWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  mobileNav: {
    flexGrow: 0,
    borderBottomWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  nav: { paddingHorizontal: 12, paddingVertical: 12, gap: 3 },
  mobileItems: { flexDirection: 'row', gap: 4 },
  group: {
    color: '#96929a',
    fontSize: 9,
    letterSpacing: 1.6,
    fontWeight: '700',
    marginTop: 20,
    marginBottom: 8,
    marginLeft: 13,
  },
  item: {
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    minHeight: 44,
  },
  selected: { backgroundColor: '#fff0e7' },
  label: { color: '#5a5560', fontWeight: '500', fontSize: 13 },
  selectedLabel: { color: '#cf4204', fontWeight: '700' },
  mark: { width: 21, fontSize: 12, fontWeight: '600', color: '#8d8490' },
  sidebarFooter: {
    marginTop: 24,
    marginHorizontal: 8,
    padding: 14,
    borderRadius: 12,
    backgroundColor: '#faf6f3',
    gap: 6,
  },
  footerTitle: { color: '#675b54', fontWeight: '600', fontSize: 11 },
  footerBody: { color: '#8e827b', fontSize: 11, lineHeight: 17 },
  main: { flex: 1, minWidth: 0 },
  // A resize can constrain the committed desktop layout before the dimensions
  // hook switches navigation. Wrap the columns before squeezing forms below
  // their usable width during that interval.
  wideMain: { flexBasis: 320 },
  fatal: {
    margin: 20,
    padding: 20,
    backgroundColor: '#fff2f3',
    borderRadius: 12,
  },
  error: { color: colors.danger, lineHeight: 22 },
});
