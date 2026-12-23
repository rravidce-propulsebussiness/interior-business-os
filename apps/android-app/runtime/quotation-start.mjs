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
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
    ? id
    : null;
}
export function studioSelection(url, options) {
  // A previously saved phone quotation owns its own pricing.
  if (url.hash || !url.search) return {};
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
