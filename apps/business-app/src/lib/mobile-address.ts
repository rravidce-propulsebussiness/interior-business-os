// The phone editor accepts strings. Preserve the rest of the structured
// address when updating the three fields exposed by the project page.
export function projectAddressFields(value: unknown) {
  const address =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    site_address: text(address.line1 ?? value),
    city: text(address.city),
    region: text(address.region),
  };
}

export function projectPatch(
  row: Record<string, unknown>,
  fields: Record<string, string>,
) {
  const before = projectAddressFields(row.site_address);
  const next = {
    site_address: fields.site_address ?? before.site_address,
    city: fields.city ?? before.city,
    region: fields.region ?? before.region,
  };
  const changed =
    before.site_address !== next.site_address ||
    before.city !== next.city ||
    before.region !== next.region;
  return {
    ...(row.name !== fields.name ? { name: fields.name } : {}),
    ...((row.notes ?? '') !== fields.notes ? { notes: fields.notes } : {}),
    ...(changed
      ? {
          site_address: {
            line2: '',
            postal_code: '',
            country_code: '',
            ...(row.site_address && typeof row.site_address === 'object'
              ? row.site_address
              : {}),
            line1: next.site_address,
            city: next.city,
            region: next.region,
          },
        }
      : {}),
  };
}
