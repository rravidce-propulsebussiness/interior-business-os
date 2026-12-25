import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Entry } from '../data/outbox';
import { openFixtureStore } from '../data/fixture-store';
import { colors } from '../ui/tokens';

export default function LocalFixture() {
  const [entry, setEntry] = useState<Entry | null>(null);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    void openFixtureStore()
      .then((store) => store.read())
      .then((record) => {
        if (active) {
          setEntry(record);
          setReady(true);
        }
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => { active = false; };
  }, []);
  async function save() {
    setSaving(true);
    setError(false);
    try {
      const store = await openFixtureStore();
      setEntry(await store.enqueue());
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>Local storage test</Text>
      <Text style={styles.body}>Creates one immutable synthetic lead command. It is never sent to a server.</Text>
      <Text testID="fixture-status" accessibilityLiveRegion="polite" style={styles.body}>
        {error ? 'Storage unavailable. No fallback to unprotected native storage.' : !ready ? 'Opening local storage…' : entry ? 'Queued locally — not sent' : 'No synthetic command saved'}
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={!ready || saving}
        onPress={() => void save()}
        style={[styles.button, (!ready || saving) && styles.disabled]}
      >
        <Text style={styles.buttonText}>{saving ? 'Saving…' : 'Save synthetic command'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { margin: 20, padding: 20, backgroundColor: colors.surface, borderRadius: 12, gap: 16 },
  title: { fontSize: 22, fontWeight: '700', color: colors.foreground },
  body: { color: colors.foreground, lineHeight: 22 },
  button: { borderRadius: 8, alignSelf: 'flex-start', paddingHorizontal: 16, paddingVertical: 12, backgroundColor: colors.primary },
  disabled: { opacity: 0.45 },
  buttonText: { color: colors.primaryForeground, fontWeight: '700' },
});
