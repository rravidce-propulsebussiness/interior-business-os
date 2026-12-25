import { Link } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { openFixtureStore } from '../data/fixture-store';
import { colors } from '../ui/tokens';

const fields = [
  { key: 'name', label: 'Sample customer name', max: 200 },
  { key: 'location', label: 'Sample location', max: 500 },
  { key: 'requirement', label: 'Sample requirements', max: 1000 },
  { key: 'notes', label: 'Sample notes', max: 5000 },
] as const;
type Field = (typeof fields)[number]['key'];
type Form = Record<Field, string> & { service: 'construction' | 'interior' };
const initial: Form = { name: '', location: '', requirement: '', notes: '', service: 'construction' };

function decodeForm(body: string): Form {
  const value: unknown = JSON.parse(body);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid saved form');
  const row = value as Record<string, unknown>;
  if (row.service !== 'construction' && row.service !== 'interior') throw Error('Invalid service');
  const form = { ...initial, service: row.service } as Form;
  for (const field of fields) {
    const text = row[field.key];
    if (typeof text !== 'string' || text.length > field.max) throw Error('Invalid saved field');
    form[field.key] = text;
  }
  return form;
}

export default function LeadDraft() {
  const [form, setForm] = useState<Form>(initial);
  const [revision, setRevision] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('Opening local draft…');
  const [savedBody, setSavedBody] = useState(JSON.stringify(initial));
  const writing = useRef(false);
  useEffect(() => {
    let active = true;
    void openFixtureStore()
      .then((store) => store.readLeadDraft())
      .then((record) => {
        const restored = record ? decodeForm(record.body) : initial;
        if (!active) return;
        setForm(restored);
        setSavedBody(JSON.stringify(restored));
        setRevision(record?.revision ?? null);
        setReady(true);
        setMessage(record ? 'Saved local draft restored' : 'No local draft saved');
      })
      .catch(() => { if (active) setMessage('Unable to open local draft storage. Reopen this screen to retry.'); });
    return () => { active = false; };
  }, []);
  const dirty = JSON.stringify(form) !== savedBody;
  async function save() {
    if (!ready || writing.current) return;
    writing.current = true;
    setSaving(true);
    try {
      const body = JSON.stringify(form);
      const store = await openFixtureStore();
      const saved = await store.saveLeadDraft(revision, body);
      setRevision(saved.revision);
      setSavedBody(saved.body);
      setMessage('Draft saved on this device. Not submitted.');
    } catch {
      setMessage('Draft not saved. Your current entries remain in the form. Storage or another editor may have changed.');
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Link href="/leads" style={styles.link}>Back to Leads</Link>
      <Text accessibilityRole="header" style={styles.title}>New lead draft</Text>
      <Text style={styles.secondary}>Development only. Use fictional information. This partial form saves locally and does not create or send a lead.</Text>
      <Text style={styles.label}>Service</Text>
      <View style={styles.choices}>
        {(['construction', 'interior'] as const).map((service) => (
          <Pressable
            key={service}
            accessibilityRole="button"
            accessibilityState={{ selected: service === form.service }}
            disabled={!ready || saving}
            onPress={() => setForm((previous) => ({ ...previous, service }))}
            style={[styles.choice, service === form.service && styles.selected]}
          >
            <Text style={service === form.service ? styles.selectedText : styles.label}>{service === 'construction' ? 'Construction' : 'Interiors'}</Text>
          </Pressable>
        ))}
      </View>
      {fields.map((field) => (
        <View key={field.key} style={styles.field}>
          <Text style={styles.label}>{field.label}</Text>
          <TextInput
            accessibilityLabel={field.label}
            editable={ready && !saving}
            maxLength={field.max}
            multiline={field.key === 'notes' || field.key === 'requirement'}
            value={form[field.key]}
            onChangeText={(text) => setForm((previous) => ({ ...previous, [field.key]: text }))}
            style={[styles.input, (field.key === 'notes' || field.key === 'requirement') && styles.multiline]}
          />
        </View>
      ))}
      <Text accessibilityLiveRegion="polite" style={styles.secondary}>{dirty ? 'Unsaved local changes. Save before leaving. ' : ''}{message}</Text>
      <Pressable accessibilityRole="button" disabled={!ready || saving} onPress={() => void save()} style={[styles.save, (!ready || saving) && styles.disabled]}>
        <Text style={styles.selectedText}>{saving ? 'Saving…' : 'Save local draft'}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 16, gap: 14, width: '100%', maxWidth: 760, alignSelf: 'center' },
  title: { color: colors.foreground, fontSize: 25, fontWeight: '700' },
  link: { color: colors.primary, fontWeight: '600', paddingVertical: 10 },
  secondary: { color: colors.muted, lineHeight: 21 },
  label: { color: colors.foreground, fontWeight: '600' },
  field: { gap: 6 },
  choices: { flexDirection: 'row', gap: 8 },
  choice: { borderColor: colors.border, borderWidth: 1, padding: 12, borderRadius: 8, backgroundColor: colors.surface },
  selected: { borderColor: colors.primary, backgroundColor: colors.primary },
  selectedText: { color: colors.primaryForeground, fontWeight: '700' },
  input: { minHeight: 46, padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 8, backgroundColor: colors.surface, color: colors.foreground },
  multiline: { minHeight: 88, textAlignVertical: 'top' },
  save: { backgroundColor: colors.primary, borderRadius: 8, padding: 15, alignSelf: 'flex-start' },
  disabled: { opacity: 0.5 },
});
