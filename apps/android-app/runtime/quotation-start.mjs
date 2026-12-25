const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
function selectedLead(url) {
  const id = url.searchParams.get('lead');
  return [...url.searchParams].length === 1 && id && uuid.test(id)
    ? id.toLowerCase()
    : null;
}
// Only transfer selectors. Prices and specifications come from scoped studio options.
export function studioTarget(url, origin) {
  if (
    url.origin !== origin ||
    url.pathname !== '/dashboard/quotations/new' ||
    url.hash ||
    url.username ||
    url.password
  )
    return null;
  const target = new URL('/dashboard/device-quotation', origin);
  if (!url.search) return target.href;
  const lead = selectedLead(url);
  if (lead) {
    target.searchParams.set('lead', lead);
    return target.href;
  }
  const id = constructionPackage(url);
  if (!id) return null;
  target.searchParams.set('package', id);
  target.searchParams.set('industry', 'construction');
  return target.href;
}
function constructionPackage(url) {
  const params = url.searchParams;
  const id = params.get('package');
  return [...params].length === 2 &&
    params.get('industry') === 'construction' &&
    uuid.test(id)
    ? id
    : null;
}
export function studioSelection(url, options) {
  // A previously saved phone quotation owns its own pricing.
  if (url.hash || !url.search) return {};
  if (url.searchParams.has('lead')) {
    const id = selectedLead(url);
    if (!id || !options.leads?.some((lead) => lead.id === id)) return null;
    if (options.contactDraft && options.contactDraft.leadId !== id) return null;
    return { initialLeadId: id };
  }
  const id = constructionPackage(url);
  if (
    !id ||
    !options.industries?.some((entry) => entry.key === 'construction') ||
    !options.pricing?.packages?.some(
      (entry) => entry.id === id && entry.status === 'active',
    )
  )
    return null;
  return { initialPackageId: id, initialPackageIndustry: 'construction' };
}
