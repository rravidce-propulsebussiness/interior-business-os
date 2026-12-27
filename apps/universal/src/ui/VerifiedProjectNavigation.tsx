import { router } from 'expo-router';
import { View } from 'react-native';
import { Button, ui } from './components';

/** Local route selection only. Each destination obtains its own operation
 * admission under the same installed project and shared command runtime. */
export function VerifiedProjectNavigation({
  id,
  section,
}: {
  id: string;
  section: 'gate' | 'reports';
}) {
  const select = (next: 'gate' | 'reports') => {
    if (section === next) return;
    router.replace({
      pathname: '/modules/[module]/[id]',
      params: { module: 'projects', id, section: next },
    });
  };
  return (
    <View style={ui.row}>
      <Button
        title="Gate register"
        secondary={section !== 'gate'}
        disabled={section === 'gate'}
        onPress={() => select('gate')}
      />
      <Button
        title="Daily reports"
        secondary={section !== 'reports'}
        disabled={section === 'reports'}
        onPress={() => select('reports')}
      />
    </View>
  );
}
