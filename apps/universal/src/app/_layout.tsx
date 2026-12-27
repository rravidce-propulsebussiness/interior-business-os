import { Slot } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { WorkspaceFrame } from '../ui/WorkspaceFrame';
import { WorkspaceProvider } from '../data/WorkspaceProvider';
import { UpdateProvider } from '../ui/UpdateProvider';

export default function RootLayout() {
  return (
    <>
      <StatusBar style="dark" />
      <WorkspaceProvider>
        <UpdateProvider>
          <WorkspaceFrame>
            <Slot />
          </WorkspaceFrame>
        </UpdateProvider>
      </WorkspaceProvider>
    </>
  );
}
