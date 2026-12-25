import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../ui/tokens';

export default function Overview() {
  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>Universal workspace development</Text>
      <Text style={styles.body}>
        The Leads directory and storage test use shared React Native screens on web and mobile.
        Only synthetic records are enabled. Production authentication, business actions
        and server delivery are not available in this build.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { margin: 20, padding: 20, backgroundColor: colors.surface, borderRadius: 12, gap: 12 },
  title: { fontSize: 22, color: colors.foreground, fontWeight: '700' },
  body: { color: colors.muted, lineHeight: 22 },
});
