import { describe, expect, it } from 'vitest';
import { prepareMarketingImage } from '@business-os/shared/media';
import { isSupportedWebsiteMp4 } from './upload-media-type';

// Signature fixture only: these bytes are not a decoded image or video.
function ftyp(brand: string) {
  return Buffer.concat([
    Buffer.from([0, 0, 0, 24]),
    Buffer.from('ftyp'),
    Buffer.from(brand),
    Buffer.alloc(12),
  ]);
}

describe('website media signature routing', () => {
  it('preserves all six MP4 brands and the minimum header', () => {
    for (const brand of ['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'M4V ']) {
      expect(isSupportedWebsiteMp4(ftyp(brand))).toBe(true);
      expect(isSupportedWebsiteMp4(ftyp(brand).subarray(0, 12))).toBe(true);
    }
  });

  it('routes AVIF/AVIS signatures through the image classifier', async () => {
    for (const brand of ['avif', 'avis']) {
      const bytes = ftyp(brand);
      expect(isSupportedWebsiteMp4(bytes)).toBe(false);
      const image = await prepareMarketingImage(bytes);
      expect(image.mime).toBe('image/avif');
      expect(image.data).toEqual(bytes);
      expect(image.width).toBeNull();
      expect(image.height).toBeNull();
    }
  });

  it('rejects short, unrelated and unsupported video signatures', () => {
    for (const bytes of [
      Buffer.alloc(0),
      ftyp('isom').subarray(0, 11),
      Buffer.from('%PDF-1.4'),
      Buffer.from('this is not a video'),
      ftyp('qt  '),
      ftyp('heic'),
    ])
      expect(isSupportedWebsiteMp4(bytes)).toBe(false);
  });

  it('does not mask high bits in the box type or major brand', () => {
    for (const brand of ['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'M4V '])
      for (let offset = 4; offset < 12; offset++) {
        const bytes = ftyp(brand);
        bytes[offset] = bytes[offset]! | 0x80;
        expect(isSupportedWebsiteMp4(bytes)).toBe(false);
      }
  });
});
