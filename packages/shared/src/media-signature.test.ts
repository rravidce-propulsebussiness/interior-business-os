import { describe, expect, it } from 'vitest';
import { prepareMarketingImage } from './media';

type SignatureFixture = {
  name: string;
  bytes: Buffer;
  mime: string;
  width: number | null;
  height: number | null;
  signatureOffsets: number[];
};

// Synthetic headers exercise the existing signature/dimension inspector.
// They are not complete encoded images or decoder acceptance fixtures.
function pngHeader(): Buffer {
  const bytes = Buffer.alloc(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes.writeUInt32BE(2, 16);
  bytes.writeUInt32BE(3, 20);
  return bytes;
}

function webpHeader(): Buffer {
  const bytes = Buffer.alloc(30);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(22, 4);
  bytes.write('WEBP', 8);
  bytes.write('VP8X', 12);
  bytes.writeUInt32LE(10, 16);
  bytes[24] = 1;
  bytes[27] = 2;
  return bytes;
}

function avifHeader(brand: 'avif' | 'avis'): Buffer {
  const bytes = Buffer.alloc(24);
  bytes.writeUInt32BE(24, 0);
  bytes.write('ftyp', 4);
  bytes.write(brand, 8);
  bytes.write(brand, 16);
  bytes.write('mif1', 20);
  return bytes;
}

const fixtures: SignatureFixture[] = [
  {
    name: 'PNG',
    bytes: pngHeader(),
    mime: 'image/png',
    width: 2,
    height: 3,
    signatureOffsets: [1, 2, 3],
  },
  {
    name: 'WebP RIFF and WEBP',
    bytes: webpHeader(),
    mime: 'image/webp',
    width: 2,
    height: 3,
    signatureOffsets: [0, 1, 2, 3, 8, 9, 10, 11],
  },
  {
    name: 'AVIF avif',
    bytes: avifHeader('avif'),
    mime: 'image/avif',
    width: null,
    height: null,
    signatureOffsets: [4, 5, 6, 7, 8, 9, 10, 11],
  },
  {
    name: 'AVIF avis',
    bytes: avifHeader('avis'),
    mime: 'image/avif',
    width: null,
    height: null,
    signatureOffsets: [4, 5, 6, 7, 8, 9, 10, 11],
  },
];

describe('marketing image format signatures', () => {
  it.each(fixtures)(
    'preserves exact $name signature recognition',
    async ({ bytes, mime, width, height }) => {
      const result = await prepareMarketingImage(bytes);

      expect(result).toMatchObject({ mime, width, height });
      expect(result.data).toEqual(bytes);
    },
  );

  it.each(fixtures)(
    'rejects each high-bit mutation in the $name signature',
    async ({ bytes, signatureOffsets }) => {
      for (const offset of signatureOffsets) {
        const changed = Buffer.from(bytes);
        changed[offset] = changed[offset]! | 0x80;

        await expect(prepareMarketingImage(changed)).rejects.toThrow(
          'Use a JPEG, PNG, WebP or AVIF image',
        );
      }
    },
  );

  it('keeps numeric JPEG recognition and SOF dimensions', async () => {
    const bytes = Buffer.from('ffd8ffc0000b080003000201011100ffd9', 'hex');

    const result = await prepareMarketingImage(bytes);

    expect(result).toMatchObject({
      mime: 'image/jpeg',
      width: 2,
      height: 3,
    });
    expect(result.data).toEqual(bytes);
  });
});
