export type QuotationListRow = {
  id: string;
  status: string;
  quotation_number?: string | undefined;
  customer_name?: string | undefined;
  project_name?: string | undefined;
  amount?: string | null | undefined;
  currency?: string | undefined;
  revision_number?: number | undefined;
};
export type QuotationListRevision = {
  id: string;
  quotation_id: string;
  version: number;
  project_id: string;
  created_at: string;
};
export type VisibleQuotation = {
  row: QuotationListRow;
  revision: QuotationListRevision;
  customerId: string;
  industry: string;
  createdAt: string;
  preview: string;
  editor: string;
  shared: boolean;
};
export type QuotationDirectoryRecord = {
  id: string;
  quotationNumber: string;
  createdAt: string;
  customerId: string;
  hasIssued: boolean;
  issuedShared: boolean;
  latest: VisibleQuotation;
  /** Only present when the latest issued revision differs from latest. */
  issued: VisibleQuotation | null;
};
export type QuotationDirectoryData = {
  organizationId: string;
  organization: { name: string; default_currency: string };
  directoryComplete: true;
  records: QuotationDirectoryRecord[];
  companyQuotationCount: number | null;
  canCreate: boolean;
  canEdit: boolean;
  canRemove: boolean;
  sharingAvailable: boolean;
  finalStatusAvailable: boolean;
  finalEntries: Array<[string, string]>;
  manualByCustomer: Record<string, string>;
  finalEligibility: Record<string, boolean>;
};
export type QuotationDirectoryQuery = {
  query: string;
  page: number;
  viewStatus: '' | 'shared';
};
export type QuotationDirectorySelection = QuotationDirectoryQuery & {
  total: number;
};
export type QuotationDirectoryProps = {
  filter: {
    query: string;
    page: number;
    status: '' | 'issued';
    parent_id: null;
  };
  viewStatus: '' | 'shared';
  cards: Array<{
    label: string;
    value: string;
    note: string;
    icon: string;
    tone: string;
  }>;
  canCreate: boolean;
  canEdit: boolean;
  canRemove: boolean;
  hasMore: boolean;
  mobileCustomers: Array<{
    id: string;
    name: string;
    quotes: VisibleQuotation[];
  }>;
  quotes: QuotationListRow[];
  revisionEntries: Array<[string, QuotationListRevision]>;
  finalEntries: Array<[string, string]>;
  finalEligibility: Record<string, boolean>;
  finalStatusAvailable: boolean;
  manualByCustomer: Record<string, string>;
  sharingAvailable: boolean;
};
