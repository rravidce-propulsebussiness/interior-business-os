import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default function NewInteriorProjectPage() {
  redirect('/dashboard/execution/cutlist/new');
}
