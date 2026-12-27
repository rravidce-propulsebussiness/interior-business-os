const id = (group, number) =>
  `${group}0000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
export const savedConstructionId = id(6, 1);
export const savedInteriorId = id(6, 2);
export const savedIssuedId = id(6, 3);
export const savedPackageId = id(7, 1);
export const authoringConstructionId = id(6, 4);
export const authoringInteriorId = id(6, 5);
export const legacyAuthoringId = id(6, 6);
export const stalePackageId = id(6, 7);
export const interiorPackageId = id(7, 2);
const organizationId = id(8, 1);
const packageSnapshot = {
  id: savedPackageId,
  name: 'Fixture premium package',
  code: 'FIXTURE',
  description: 'Synthetic specification package',
  ratePerSqft: '100',
  themeColor: '#194a70',
};
const schedule = {
  rows: [
    {
      kind: 'floor',
      name: 'Ground Floor',
      lengthFeet: '20',
      widthFeet: '30',
      heightFeet: '10',
      ratePerSqft: '100',
      areaSqft: '600.00',
      amount: '60000.00',
    },
  ],
  totalAreaSqft: '600.00',
  total: '60000.00',
  materials: [],
  package: packageSnapshot,
  sections: [{ title: 'Concrete', description: 'Synthetic M25 specification' }],
};
const address = {
  line1: 'Synthetic site',
  line2: '',
  city: 'Chennai',
  region: 'Tamil Nadu',
  postal_code: '',
  country_code: 'IN',
};
const header = {
  branding: {
    name: 'Fixture company',
    address: { ...address },
    logo_data_uri: '',
    phone: '',
    email: '',
    accent: '#194a70',
    tax_identifier: '',
  },
  customer: {
    name: 'Fixture homeowner',
    legal_name: '',
    phone: '',
    email: '',
    tax_identifier: '',
    billing_address: address,
  },
  project: {
    name: 'Fixture interior project',
    code: 'FIXTURE',
    site_address: address,
  },
  display: { quantity: true, unit_rate: true, specifications: true },
};
function data(revisionId, number, industry, issued = false) {
  const conditions = {
    revision_id: revisionId,
    version: 7,
    terms: 'Inclusions:\nSynthetic scoped work',
    valid_until: '2027-01-31',
    customer_notes: 'Fixture customer notes',
    internal_notes: 'Fixture internal notes',
    discount: { kind: 'none', value: '0' },
  };
  return {
    organizationId,
    revisionId,
    quotationId: id(9, number),
    revisionVersion: 7,
    revisionStatus: issued ? 'issued' : 'draft',
    permissions: {
      view: true,
      edit: !issued,
      price: !issued && industry === 'construction',
      share: issued,
      create: true,
      discount: true,
    },
    quotationActions: {
      customBrand: !issued && industry === 'construction',
      interiorLine: !issued && industry !== 'construction',
      interiorPackage: !issued && industry !== 'construction',
    },
    quoteNumber: `QT-SAVED-${number}`,
    revisionNumber: issued ? 2 : 1,
    currency: 'INR',
    industryKey: industry,
    industryName: industry === 'construction' ? 'Construction' : 'Interior',
    header: structuredClone(header),
    lines: [
      {
        id: id('a', number),
        name: 'Fixture built-in wardrobe',
        description: 'Saved customer-facing scope',
        quantity: '1',
        unit: 'unit',
        rate: '60000',
        amount: '60000',
        optional: false,
      },
    ],
    total: '60000.00',
    // Synthetic already-rendered authorized HTML. Loader tests separately use
    // the exact official renderer; this exercises CSP/srcDoc without a request.
    previewHtml:
      industry === 'construction'
        ? null
        : '<!doctype html><html><head><style>body{color:#17253e;background:white}</style></head><body><main><h1>Fixture saved customer proposal</h1><p>Fixture built-in wardrobe · INR 60000</p></main></body></html>',
    conditions,
    existingSft: industry === 'construction' ? structuredClone(schedule) : null,
    existingCustomQuote: null,
    rates:
      industry === 'construction'
        ? [
            {
              id: id('c', 1),
              category: 'Cement',
              name: 'Fixture cement',
              specification: 'Synthetic grade',
              ratePerSqft: '100',
              unitPrice: '100',
              consumptionPerSqft: '1',
              priceUnit: 'sqft',
              isDefault: true,
              status: 'active',
              version: 1,
            },
          ]
        : [],
    packages:
      industry === 'construction'
        ? [
            {
              ...packageSnapshot,
              status: 'active',
              version: 3,
              specSections: schedule.sections,
              attachmentFilename: null,
            },
          ]
        : [],
    industryPackages:
      industry === 'interior'
        ? [
            {
              id: interiorPackageId,
              industryKey: 'interior',
              name: 'Fixture room package',
              code: 'FIXTURE-ROOM',
              description: 'Synthetic room specifications',
              pricingBasis: 'per_unit',
              basePrice: '25000',
              currency: 'INR',
              status: 'active',
              version: 2,
            },
          ]
        : [],
    companyPayments: [
      {
        id: 'preconstruction',
        name: 'Fixture agreement',
        repeatsPerFloor: false,
        days: 1,
        items: [
          {
            id: 'fixture-advance',
            kind: 'payment',
            title: 'Fixture advance',
            days: 0,
          },
        ],
      },
    ],
    projectId: id('b', number),
    isSalesProspect: true,
    contractHandoff: issued
      ? {
          kind: 'prepare-in-project',
          scope: {
            userId: id('c', 1),
            organizationId,
            revisionId,
            quotationId: id(9, number),
            projectId: id('b', number),
            revisionVersion: 7,
            permissions: { view: false, create: true },
          },
        }
      : null,
  };
}
const legacyAuthoring = data(legacyAuthoringId, 6, 'construction');
delete legacyAuthoring.quotationActions;
export const savedStudios = [
  data(savedConstructionId, 1, 'construction'),
  data(savedInteriorId, 2, 'interior'),
  data(savedIssuedId, 3, 'interior', true),
  data(authoringConstructionId, 4, 'construction'),
  data(authoringInteriorId, 5, 'interior'),
  legacyAuthoring,
  data(stalePackageId, 7, 'interior'),
];
export const savedStudioDirectory = {
  organizationId,
  organization: { name: 'Fixture company', default_currency: 'INR' },
  directoryComplete: true,
  companyQuotationCount: savedStudios.length,
  canCreate: false,
  canEdit: true,
  canRemove: false,
  sharingAvailable: true,
  finalStatusAvailable: true,
  finalEntries: [],
  manualByCustomer: {},
  finalEligibility: {},
  records: savedStudios.map((item, index) => {
    const customerId = id('d', index + 1);
    const createdAt = '2026-12-01T00:00:00Z';
    const latest = {
      row: {
        id: item.revisionId,
        quotation_number: item.quoteNumber,
        customer_name: `Fixture customer ${index + 1}`,
        project_name: item.header.project.name,
        amount: item.total,
        currency: item.currency,
        revision_number: item.revisionNumber,
        status: item.revisionStatus,
      },
      revision: {
        id: item.revisionId,
        quotation_id: item.quotationId,
        project_id: item.projectId,
        version: item.revisionVersion,
        created_at: createdAt,
      },
      customerId,
      industry: item.industryName,
      createdAt,
      editor: `/dashboard/quotations/${item.revisionId}/studio`,
      preview: `/dashboard/quotations/${item.revisionId}/preview`,
      shared: false,
    };
    return {
      id: item.quotationId,
      quotationNumber: item.quoteNumber,
      createdAt,
      customerId,
      hasIssued: item.revisionStatus === 'issued',
      issuedShared: false,
      latest,
      issued: null,
    };
  }),
  selection: { query: '', page: 1, viewStatus: '', total: savedStudios.length },
};
