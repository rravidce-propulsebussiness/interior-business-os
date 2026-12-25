import { Slot } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { WorkspaceFrame } from '../ui/WorkspaceFrame';

export default function RootLayout() {
  return (
    <>
      <StatusBar style="dark" />
      <WorkspaceFrame>
        <Slot />
      </WorkspaceFrame>
    </>
  );
}
