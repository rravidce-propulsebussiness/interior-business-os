import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type PreparedImage = {
  data: Buffer;
  mime: string;
  width: number | null;
  height: number | null;
};

type SignedProof = {
  body: string;
  signature: string;
};

type SaveArguments = {
  p_organization_id: string;
  p_website_id: string;
  p_proof: string;
  p_signature: string;
  p_data: string;
};

type SaveResult = {
  data: string;
  error: null;
};

type UploadServices = {
  context: { organizationId: string };
  website: { read: (id: string) => Promise<void> };
  client: {
    rpc: (name: string, args: SaveArguments) => Promise<SaveResult>;
  };
};

const state = vi.hoisted(() => ({
  websiteServices: vi.fn<(permission: string) => Promise<UploadServices>>(),
  readWebsite: vi.fn<(id: string) => Promise<void>>(),
  rpc: vi.fn<(name: string, args: SaveArguments) => Promise<SaveResult>>(),
  signWebsite: vi.fn<(payload: Record<string, unknown>) => SignedProof>(),
  prepareMarketingImage: vi.fn<(input: Buffer) => Promise<PreparedImage>>(),
  safeFailure: vi.fn<(error: unknown) => { requestId: string }>(),
  allowedOrigin: vi.fn<(request: Request) => boolean>(),
}));

vi.mock('@business-os/shared', () => ({
  safeFailure: state.safeFailure,
}));

vi.mock('@business-os/shared/media', () => ({
  prepareMarketingImage: state.prepareMarketingImage,
}));

vi.mock('./service', () => ({
  websiteServices: state.websiteServices,
  signWebsite: state.signWebsite,
}));

vi.mock('./upload-origin', () => ({
  isAllowedWebsiteUploadOrigin: state.allowedOrigin,
}));

import { POST } from './[id]/uploads/media/route';

const origin = 'https://upload.example.invalid';
const organizationId = '11111111-1111-4111-8111-111111111111';
const websiteId = '22222222-2222-4222-8222-222222222222';
const assetId = '33333333-3333-4333-8333-333333333333';
const uploadUrl = `${origin}/dashboard/website/${websiteId}/uploads/media`;
const maximumFileBytes = 10 * 1024 * 1024;
const maximumRequestBytes = 11_000_000;
const imageRejection = 'Use a JPEG, PNG, WebP or AVIF image';

const signedProof: SignedProof = {
  body: 'fixture-signed-proof-body',
  signature: 'fixture-signed-proof-signature',
};

const mp4Brands = ['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'M4V '] as const;

// These are synthetic classification headers, not complete encoded media.
// The route tests do not claim image/video decoding or pixel-limit assurance.
function ftypHeader(brand: string): Buffer {
  const bytes = Buffer.alloc(24);
  bytes.writeUInt32BE(24, 0);
  bytes.write('ftyp', 4);
  bytes.write(brand, 8);
  bytes.write(brand, 16);
  bytes.write(brand, 20);
  return bytes;
}

function multipartRequest(
  bytes: Uint8Array,
  options: {
    filename?: string;
    mime?: string;
    fields?: Record<string, string>;
  } = {},
): Request {
  const file = new File(
    [Uint8Array.from(bytes)],
    options.filename ?? 'fixture.bin',
    { type: options.mime ?? 'application/octet-stream' },
  );
  const form = new FormData();
  for (const [name, value] of Object.entries(options.fields ?? {})) {
    form.set(name, value);
  }
  form.set('file', file);

  return new Request(uploadUrl, {
    method: 'POST',
    headers: { origin },
    body: form,
  });
}

function streamedRequest(chunks: readonly Uint8Array[]) {
  let nextChunk = 0;
  const observed = { pulls: 0, cancellations: 0 };
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        observed.pulls += 1;
        const chunk = chunks[nextChunk];
        nextChunk += 1;
        if (chunk === undefined) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
      },
      cancel() {
        observed.cancellations += 1;
      },
    },
    { highWaterMark: 0 },
  );
  const init: RequestInit & { duplex: 'half' } = {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/octet-stream',
    },
    body,
    duplex: 'half',
  };

  return {
    request: new Request(uploadUrl, init),
    observed,
  };
}

function upload(request: Request) {
  return POST(request, {
    params: Promise.resolve({ id: websiteId }),
  });
}

function expectNotSaved(): void {
  expect(state.signWebsite).not.toHaveBeenCalled();
  expect(state.rpc).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  state.allowedOrigin.mockReturnValue(true);
  state.websiteServices.mockResolvedValue({
    context: { organizationId },
    website: { read: state.readWebsite },
    client: { rpc: state.rpc },
  });
  state.readWebsite.mockResolvedValue(undefined);
  state.rpc.mockResolvedValue({ data: assetId, error: null });
  state.signWebsite.mockReturnValue(signedProof);
  state.safeFailure.mockReturnValue({ requestId: 'fixture-request-id' });
  state.prepareMarketingImage.mockRejectedValue(new Error(imageRejection));
});

describe('website media upload route', () => {
  it.each(['avif', 'avis'])(
    'delegates %s headers to the image validator and preserves rejection',
    async (brand) => {
      const bytes = ftypHeader(brand);
      const response = await upload(
        multipartRequest(bytes, {
          filename: 'misleading.mp4',
          mime: 'video/mp4',
        }),
      );

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        message: imageRejection,
        requestId: 'fixture-request-id',
      });
      expect(state.websiteServices).toHaveBeenCalledWith(
        'website.media.manage',
      );
      expect(state.readWebsite).toHaveBeenCalledWith(websiteId);
      expect(state.prepareMarketingImage).toHaveBeenCalledTimes(1);
      expect(state.prepareMarketingImage).toHaveBeenCalledWith(bytes);
      expectNotSaved();
    },
  );

  it.each(['image/avif', 'video/mp4'])(
    'rejects an unknown ftyp brand despite claimed %s MIME',
    async (mime) => {
      const bytes = ftypHeader('zzzz');
      const response = await upload(
        multipartRequest(bytes, {
          filename: 'misleading.avif',
          mime,
        }),
      );

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        message: imageRejection,
      });
      expect(state.prepareMarketingImage).toHaveBeenCalledTimes(1);
      expect(state.prepareMarketingImage).toHaveBeenCalledWith(bytes);
      expectNotSaved();
    },
  );

  it('signs validator output under the authorized scope', async () => {
    const original = ftypHeader('avif');
    const prepared = Buffer.from('controlled-validator-output-fixture');
    const alt = 'Fixture image';
    state.prepareMarketingImage.mockResolvedValueOnce({
      data: prepared,
      mime: 'image/webp',
      width: 640,
      height: 480,
    });

    const response = await upload(
      multipartRequest(original, {
        filename: 'fixture-original.avif',
        mime: 'video/mp4',
        fields: {
          alt,
          organizationId: 'forged-form-organization',
          websiteId: 'forged-form-website',
          mime: 'application/pdf',
          width: '1',
          height: '1',
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      id: assetId,
      width: 640,
      height: 480,
      alt,
      message: 'Media uploaded',
    });
    expect(state.websiteServices).toHaveBeenCalledTimes(1);
    expect(state.websiteServices).toHaveBeenCalledWith('website.media.manage');
    expect(state.readWebsite).toHaveBeenCalledTimes(1);
    expect(state.readWebsite).toHaveBeenCalledWith(websiteId);
    expect(state.prepareMarketingImage).toHaveBeenCalledTimes(1);
    expect(state.prepareMarketingImage).toHaveBeenCalledWith(original);
    expect(state.signWebsite).toHaveBeenCalledTimes(1);
    expect(state.signWebsite).toHaveBeenCalledWith({
      purpose: 'website.asset',
      organizationId,
      websiteId,
      name: 'fixture-original.avif',
      mime: 'image/webp',
      width: 640,
      height: 480,
      alt,
      digest: createHash('sha256').update(prepared).digest('hex'),
    });
    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect(state.rpc).toHaveBeenCalledWith('website_asset_save', {
      p_organization_id: organizationId,
      p_website_id: websiteId,
      p_proof: signedProof.body,
      p_signature: signedProof.signature,
      p_data: prepared.toString('base64'),
    });
  });

  it.each(mp4Brands)(
    'preserves the existing %s MP4 route despite an image MIME claim',
    async (brand) => {
      const bytes = ftypHeader(brand);
      const response = await upload(
        multipartRequest(bytes, {
          filename: 'misleading.avif',
          mime: 'image/avif',
        }),
      );

      expect(response.status).toBe(200);
      expect(state.prepareMarketingImage).not.toHaveBeenCalled();
      expect(state.signWebsite).toHaveBeenCalledTimes(1);
      expect(state.signWebsite).toHaveBeenCalledWith({
        purpose: 'website.asset',
        organizationId,
        websiteId,
        name: 'misleading.avif',
        mime: 'video/mp4',
        width: null,
        height: null,
        alt: '',
        digest: createHash('sha256').update(bytes).digest('hex'),
      });
      expect(state.rpc).toHaveBeenCalledTimes(1);
      expect(state.rpc).toHaveBeenCalledWith('website_asset_save', {
        p_organization_id: organizationId,
        p_website_id: websiteId,
        p_proof: signedProof.body,
        p_signature: signedProof.signature,
        p_data: bytes.toString('base64'),
      });
    },
  );

  it('preserves the MP4 header path at the 10 MiB file boundary', async () => {
    const bytes = Buffer.alloc(maximumFileBytes);
    ftypHeader('isom').copy(bytes);

    const response = await upload(
      multipartRequest(bytes, {
        filename: 'boundary.mp4',
        mime: 'video/mp4',
      }),
    );

    expect(response.status).toBe(200);
    expect(state.prepareMarketingImage).not.toHaveBeenCalled();
    expect(state.signWebsite).toHaveBeenCalledTimes(1);
    expect(state.signWebsite).toHaveBeenCalledWith(
      expect.objectContaining({
        mime: 'video/mp4',
        digest: createHash('sha256').update(bytes).digest('hex'),
      }),
    );
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });

  it('rejects a file above 10 MiB before validation or saving', async () => {
    const bytes = Buffer.alloc(maximumFileBytes + 1);
    ftypHeader('avif').copy(bytes);

    const response = await upload(
      multipartRequest(bytes, {
        filename: 'oversized.avif',
        mime: 'image/avif',
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      message: 'Choose a file up to 10 MB',
    });
    expect(state.prepareMarketingImage).not.toHaveBeenCalled();
    expectNotSaved();
  });

  it('cancels beyond 11,000,000 bytes before multipart parsing', async () => {
    const { request, observed } = streamedRequest([
      new Uint8Array(maximumRequestBytes),
      new Uint8Array(1),
      new Uint8Array([1]),
    ]);

    const response = await upload(request);

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({
      message: 'Maximum upload size is 10 MB',
    });
    expect(observed).toEqual({ pulls: 2, cancellations: 1 });
    expect(state.readWebsite).toHaveBeenCalledWith(websiteId);
    expect(state.prepareMarketingImage).not.toHaveBeenCalled();
    expectNotSaved();
  });

  it('rejects the origin before authorization or body reads', async () => {
    state.allowedOrigin.mockReturnValueOnce(false);
    const { request, observed } = streamedRequest([new Uint8Array([1])]);

    const response = await upload(request);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      message: 'Unavailable upload',
    });
    expect(state.allowedOrigin).toHaveBeenCalledTimes(1);
    expect(state.allowedOrigin).toHaveBeenCalledWith(request);
    expect(state.websiteServices).not.toHaveBeenCalled();
    expect(state.readWebsite).not.toHaveBeenCalled();
    expect(request.bodyUsed).toBe(false);
    expect(observed).toEqual({ pulls: 0, cancellations: 0 });
    expect(state.prepareMarketingImage).not.toHaveBeenCalled();
    expect(state.safeFailure).not.toHaveBeenCalled();
    expectNotSaved();

    await request.body?.cancel();
  });

  it.each(['permission', 'website'] as const)(
    'rejects denied %s access before reading or processing the body',
    async (stage) => {
      const denied = new Error('fixture access denied');
      if (stage === 'permission') {
        state.websiteServices.mockRejectedValueOnce(denied);
      } else {
        state.readWebsite.mockRejectedValueOnce(denied);
      }
      const { request, observed } = streamedRequest([new Uint8Array([1])]);

      const response = await upload(request);

      // The existing handler maps service/read exceptions to generic 400.
      expect(response.status).toBe(400);
      expect(state.websiteServices).toHaveBeenCalledTimes(1);
      expect(state.websiteServices).toHaveBeenCalledWith(
        'website.media.manage',
      );
      if (stage === 'permission') {
        expect(state.readWebsite).not.toHaveBeenCalled();
      } else {
        expect(state.readWebsite).toHaveBeenCalledTimes(1);
        expect(state.readWebsite).toHaveBeenCalledWith(websiteId);
      }
      expect(request.bodyUsed).toBe(false);
      expect(observed).toEqual({ pulls: 0, cancellations: 0 });
      expect(state.prepareMarketingImage).not.toHaveBeenCalled();
      expect(state.safeFailure).toHaveBeenCalledWith(denied);
      expectNotSaved();

      await request.body?.cancel();
    },
  );
});
