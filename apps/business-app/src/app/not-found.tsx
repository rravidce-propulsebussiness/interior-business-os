import Link from 'next/link';
import { StatusScreen } from './status-screen';
export default function NotFound() {
  return (
    <StatusScreen
      icon="compass"
      eyebrow="Error 404"
      title="Page not found"
      message="This address does not have a page."
    >
      <div className="status-actions">
        <Link href="/" className="status-primary">
          Go to home
        </Link>
      </div>
    </StatusScreen>
  );
}
