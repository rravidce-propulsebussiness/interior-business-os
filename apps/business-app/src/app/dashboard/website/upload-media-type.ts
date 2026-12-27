const ftyp = Buffer.from('ftyp');
const mp4Brands = ['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'M4V '].map(
  (brand) => Buffer.from(brand),
);

/**
 * Preserve the website's six MP4 major-brand signatures without treating
 * AVIF/AVIS as video. This classifies signatures, not complete media files.
 */
export function isSupportedWebsiteMp4(bytes: Buffer): boolean {
  if (bytes.length < 12 || !bytes.subarray(4, 8).equals(ftyp)) return false;
  const brand = bytes.subarray(8, 12);
  return mp4Brands.some((candidate) => brand.equals(candidate));
}
