import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  graph: vi.fn(),
  getBrochure: vi.fn(),
  upload: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('./whatsapp-cloud', () => ({
  getConnection: async () => ({ phone_number_id: 'test', accessToken: 'test' }),
  graphRequest: mocks.graph,
  uploadWhatsAppPdf: mocks.upload,
}));
vi.mock('./meta-lead-brochure-storage', () => ({
  getLeadBrochure: mocks.getBrochure,
}));

import { handleConstructionEnquiry } from './whatsapp-construction-enquiry';

const database = { rpc: mocks.rpc } as unknown as Parameters<
  typeof handleConstructionEnquiry
>[0];
const sender = { id: 'sender', organization_id: 'organization' };
const inbound = {
  waId: '919000000001',
  messageId: 'active-inbound',
  text: 'Use full plot area',
};
const estimate = {
  step: 'estimate',
  location: 'Hyderabad',
  company_name: 'SG HOMES',
  floors: 3,
  plot_sqft: 2800,
  built_up_sqft: 8400,
  same_each_floor: true,
  packages: [{ name: 'Standard', rate_per_sqft: 1699 }],
};

function claim(data: unknown) {
  mocks.rpc.mockImplementation(async (name, input) => ({
    data:
      name === 'whatsapp_construction_enquiry' &&
      input.p_checkpoint === undefined
        ? data
        : null,
  }));
}

function sentMessages() {
  return mocks.graph.mock.calls.map((call) => JSON.parse(call[2].body));
}

beforeEach(() => {
  mocks.graph.mockResolvedValue({ messages: [{ id: 'accepted' }] });
  mocks.upload.mockResolvedValue('brochure');
  mocks.getBrochure.mockResolvedValue(null);
});

it('responds to the construction selection with a floor menu', async () => {
  claim({ step: 'floors' });
  expect(await handleConstructionEnquiry(database, sender, inbound)).toBe(true);
  expect(sentMessages()[0]).toMatchObject({
    type: 'interactive',
    interactive: {
      type: 'list',
      action: {
        sections: [
          {
            rows: expect.arrayContaining([
              { id: 'construction:floors:3', title: 'G+2' },
            ]),
          },
        ],
      },
    },
  });
});

it('automatically sends the three-floor estimate and a real brochure PDF', async () => {
  claim(estimate);
  expect(await handleConstructionEnquiry(database, sender, inbound)).toBe(true);
  expect(sentMessages()).toMatchObject([
    {
      type: 'text',
      text: {
        body: expect.stringContaining(
          '2,800 sq ft per floor × 3 floors = 8,400 sq ft',
        ),
      },
    },
    {
      type: 'document',
      document: { id: 'brochure', filename: 'Construction brochure.pdf' },
    },
  ]);
  expect(sentMessages()[0].text.body).toContain('₹1,42,71,600');
  const pdf = mocks.upload.mock.calls[0]![1] as Blob;
  expect(
    Buffer.from(await pdf.arrayBuffer())
      .subarray(0, 5)
      .toString(),
  ).toBe('%PDF-');
  expect(mocks.rpc).toHaveBeenCalledWith(
    'whatsapp_construction_enquiry',
    expect.objectContaining({ p_checkpoint: 2 }),
  );
});

it('resumes at the brochure after a delivery failure and preserves the company PDF', async () => {
  const companyBrochure = new Blob(['%PDF-company'], {
    type: 'application/pdf',
  });
  mocks.getBrochure.mockResolvedValue(companyBrochure);
  mocks.upload.mockRejectedValueOnce(new Error('Temporary upload failure'));
  claim(estimate);
  await expect(
    handleConstructionEnquiry(database, sender, inbound),
  ).rejects.toThrow('Temporary upload failure');
  expect(mocks.rpc).toHaveBeenCalledWith(
    'whatsapp_construction_enquiry',
    expect.objectContaining({ p_checkpoint: -1 }),
  );

  claim({ ...estimate, delivered: 1 });
  await handleConstructionEnquiry(database, sender, inbound);
  expect(sentMessages().map((message) => message.type)).toEqual([
    'text',
    'document',
  ]);
  expect(mocks.upload.mock.calls[1]![1]).toBe(companyBrochure);
});
