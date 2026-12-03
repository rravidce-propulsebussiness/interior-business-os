import { InteriorSavedCutlists } from '../../interior-saved-cutlists';

export const dynamic = 'force-dynamic';

export default async function SavedInteriorCutlistsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const query = await searchParams;
  return <InteriorSavedCutlists viewMode={query.view === '1'} />;
}
