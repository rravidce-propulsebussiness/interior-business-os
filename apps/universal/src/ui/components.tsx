import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  type StyleProp,
  type ViewStyle,
  View,
} from 'react-native';
import { colors } from './tokens';

export function Screen({
  title,
  headingTestID,
  subtitle,
  actions,
  children,
  scroll = true,
}: {
  title: string;
  headingTestID?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  scroll?: boolean;
}) {
  const content = (
    <>
      <View style={s.heading}>
        <View style={s.headingCopy}>
          <Text
            accessibilityRole="header"
            accessibilityLabel={headingTestID ? title : undefined}
            testID={headingTestID}
            style={s.title}
          >
            {title}
          </Text>
          {subtitle && <Text style={s.subtitle}>{subtitle}</Text>}
        </View>
        {actions && <View style={s.actions}>{actions}</View>}
      </View>
      {children}
    </>
  );
  if (!scroll) return <View style={[s.content, s.screen]}>{content}</View>;
  return (
    <ScrollView
      testID="workspace-screen-scroll"
      style={s.screen}
      contentContainerStyle={s.content}
      keyboardShouldPersistTaps="handled"
    >
      {content}
    </ScrollView>
  );
}
export function Card({
  children,
  title,
  style,
}: {
  children: ReactNode;
  title?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[s.card, style]}>
      {title && (
        <Text accessibilityRole="header" style={s.cardTitle}>
          {title}
        </Text>
      )}
      {children}
    </View>
  );
}
export function Button({
  title,
  onPress,
  secondary = false,
  disabled = false,
  busy = false,
  testID,
}: {
  title: string;
  onPress(): void;
  secondary?: boolean;
  disabled?: boolean;
  busy?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={[
        s.button,
        secondary && s.secondary,
        (disabled || busy) && s.disabled,
      ]}
    >
      {busy && (
        <ActivityIndicator
          size="small"
          color={secondary ? colors.primary : '#fff'}
        />
      )}
      <Text style={[s.buttonText, secondary && s.secondaryText]}>{title}</Text>
    </Pressable>
  );
}
export function Field({
  label,
  value,
  onChange,
  multiline = false,
  numeric = false,
  placeholder,
  error,
  testID,
  secure = false,
  autoCapitalize,
  autoCorrect,
  keyboardType,
}: {
  label: string;
  value: string;
  onChange(value: string): void;
  multiline?: boolean;
  numeric?: boolean;
  placeholder?: string;
  error?: string;
  testID?: string;
  secure?: boolean;
  autoCapitalize?: TextInputProps['autoCapitalize'];
  autoCorrect?: TextInputProps['autoCorrect'];
  keyboardType?: TextInputProps['keyboardType'];
}) {
  return (
    <View style={s.field}>
      <Text style={s.fieldLabel}>{label}</Text>
      <TextInput
        testID={testID}
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        multiline={multiline}
        keyboardType={keyboardType ?? (numeric ? 'decimal-pad' : 'default')}
        autoCapitalize={autoCapitalize ?? (secure ? 'none' : 'sentences')}
        autoCorrect={autoCorrect}
        secureTextEntry={secure}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        style={[s.input, multiline && s.multiline, !!error && s.errorInput]}
      />
      {error && (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      )}
    </View>
  );
}
export function Badge({
  children,
  tone = 'muted',
}: {
  children: ReactNode;
  tone?: 'muted' | 'success' | 'warning' | 'danger';
}) {
  return (
    <View
      style={[
        s.badge,
        tone === 'success' && s.successBadge,
        tone === 'warning' && s.warningBadge,
        tone === 'danger' && s.dangerBadge,
      ]}
    >
      <Text style={s.badgeText}>{children}</Text>
    </View>
  );
}
export function Notice({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <View style={[s.notice, error && s.errorNotice]}>
      <Text
        accessibilityRole={error ? 'alert' : undefined}
        accessibilityLiveRegion="polite"
        style={[s.body, error && s.error]}
      >
        {children}
      </Text>
    </View>
  );
}
export function Empty({ title, detail }: { title: string; detail: string }) {
  return (
    <View style={s.empty}>
      <Text style={s.cardTitle}>{title}</Text>
      <Text style={s.subtitle}>{detail}</Text>
    </View>
  );
}
export const ui = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    alignItems: 'center',
  },
  column: { flex: 1, minWidth: 220, gap: 12 },
  body: { color: colors.foreground, fontSize: 14, lineHeight: 22 },
  muted: { color: colors.muted, fontSize: 13, lineHeight: 20 },
  section: {
    color: colors.foreground,
    fontSize: 18,
    fontWeight: '700',
    marginTop: 4,
  },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: 8 },
  link: { color: colors.primary, fontWeight: '600' },
});
const s = StyleSheet.create({
  screen: { flex: 1 },
  content: {
    padding: 22,
    paddingBottom: 40,
    gap: 18,
    maxWidth: 1320,
    width: '100%',
    alignSelf: 'center',
  },
  heading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 18,
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
  },
  headingCopy: { flex: 1, minWidth: 220, gap: 7 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  title: {
    fontSize: 28,
    fontWeight: '700',
    color: colors.foreground,
    letterSpacing: -0.7,
  },
  subtitle: { color: colors.muted, fontSize: 14, lineHeight: 22 },
  card: {
    padding: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    gap: 14,
  },
  cardTitle: { fontSize: 17, fontWeight: '700', color: colors.foreground },
  button: {
    minHeight: 44,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingHorizontal: 17,
    paddingVertical: 12,
    alignSelf: 'flex-start',
  },
  buttonText: {
    color: colors.primaryForeground,
    fontWeight: '600',
    fontSize: 14,
  },
  secondary: {
    backgroundColor: '#fff1e9',
    borderWidth: 1,
    borderColor: '#f7d6c3',
  },
  secondaryText: { color: '#bb3c04' },
  disabled: { opacity: 0.45 },
  field: { gap: 7, flexGrow: 1, minWidth: 160 },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: colors.foreground },
  input: {
    borderWidth: 1,
    borderColor: '#dcd5d0',
    borderRadius: 9,
    minHeight: 46,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#fff',
    color: colors.foreground,
    fontSize: 15,
  },
  multiline: { minHeight: 100, textAlignVertical: 'top' },
  errorInput: { borderColor: colors.danger },
  error: { color: colors.danger, fontSize: 13, lineHeight: 20 },
  badge: {
    backgroundColor: '#eef1f6',
    borderRadius: 20,
    alignSelf: 'flex-start',
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  badgeText: { fontSize: 11, fontWeight: '600', color: '#475063' },
  successBadge: { backgroundColor: '#e4f4e9' },
  warningBadge: { backgroundColor: '#fff0cf' },
  dangerBadge: { backgroundColor: '#fde8eb' },
  notice: {
    padding: 14,
    borderRadius: 10,
    backgroundColor: '#fff1df',
    borderWidth: 1,
    borderColor: '#f1debc',
  },
  errorNotice: { backgroundColor: '#fff2f3', borderColor: '#f1cbd2' },
  body: { fontSize: 13, lineHeight: 21, color: colors.foreground },
  empty: { padding: 28, alignItems: 'center', gap: 9 },
});
