import { StatusScreen } from './status-screen';
export default function Loading() {
  return (
    <StatusScreen
      busy
      title="Loading"
      messageRole="status"
      message="Preparing this page…"
    />
  );
}
