import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default function InteriorBoqHomePage() {
  redirect('/dashboard/execution/cutlist');
}
