const id = (group, index) =>
  `${group}0000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
export const quotationDirectoryFixture = (() => {
  const records = Array.from({ length: 32 }, (_, index) => {
    const n = 32 - index;
    const root = id(1, n);
    const customerId = n >= 31 ? id(3, 31) : id(3, n);
    const quotationNumber =
      n === 29 ? 'QT-%_0029' : `QT-${String(n).padStart(4, '0')}`;
    const createdAt = new Date(Date.UTC(2026, 10, n)).toISOString();
    const visible = (revisionId, number, status, shared) => ({
      row: {
        id: revisionId,
        quotation_number: quotationNumber,
        customer_name: n >= 30 ? 'Fixture homeowner' : `Fixture customer ${n}`,
        project_name: `Fixture project ${n}`,
        amount: String(n * 1000),
        currency: 'INR',
        revision_number: number,
        status,
      },
      revision: {
        id: revisionId,
        quotation_id: root,
        version: number + 10,
        project_id: id(4, n),
        created_at: createdAt,
      },
      customerId,
      industry: n % 2 ? 'Construction' : 'Interior',
      createdAt,
      preview: `/dashboard/quotations/${revisionId}/preview`,
      editor: `/dashboard/quotations/${revisionId}/studio`,
      shared,
    });
    return {
      id: root,
      quotationNumber,
      createdAt,
      customerId,
      hasIssued: true,
      issuedShared: n >= 31,
      latest: visible(
        id(2, n),
        n === 32 ? 4 : 1,
        n === 32 ? 'draft' : 'issued',
        n === 31,
      ),
      issued: n === 32 ? visible(id(2, 132), 3, 'issued', true) : null,
    };
  });
  return {
    organizationId: id(5, 1),
    organization: { name: 'Synthetic company', default_currency: 'INR' },
    directoryComplete: true,
    records,
    companyQuotationCount: 32,
    canCreate: true,
    canEdit: true,
    canRemove: false,
    sharingAvailable: true,
    finalStatusAvailable: true,
    finalEntries: [[id(3, 31), id(1, 31)]],
    manualByCustomer: { [id(3, 31)]: id(1, 31) },
    finalEligibility: { [id(1, 32)]: true },
  };
})();
