/** Retained stock writes append through operations_stock; existing ledger rows never advance. */
export const OPERATION_STOCK_ACTIONS = [
  'stock_purchase_receipt',
  'stock_transfer',
  'stock_issue_to_site',
  'stock_return_from_site',
  'stock_consumption',
  'stock_scrap',
  'stock_damage',
  'stock_adjustment',
  'stock_count',
  'stock_reversal',
] as const;
export type OperationStockAction = (typeof OPERATION_STOCK_ACTIONS)[number];
export const OPERATION_STOCK_KINDS = [
  'purchase_receipt',
  'transfer',
  'issue_to_site',
  'return_from_site',
  'consumption',
  'scrap',
  'damage',
  'adjustment',
  'count',
  'reversal',
] as const;
export type OperationStockKind = (typeof OPERATION_STOCK_KINDS)[number];
export const OPERATION_STOCK_COMPANY_ACTIONS = [
  'stock_transfer',
  'stock_adjustment',
  'stock_count',
  'stock_reversal',
] as const;
export const OPERATION_STOCK_MAX_CHOICES = 500;
export const OPERATION_STOCK_MAX_MOVEMENTS = 500;
export const OPERATION_STOCK_MAX_CONTEXT_BYTES = 1048576;
export const OPERATION_STOCK_MAX_ORIGINAL_BYTES = 131072;
export const OPERATION_STOCK_MAX_RETAINED_BYTES = 2097152;
export const OPERATION_STOCK_MAX_INDEX_BYTES = 2097152;
export const OPERATION_STOCK_MAX_INDEX_ENTRIES = 4001;
export const OPERATION_STOCK_MAX_CANONICAL_BYTES = 20000;
export const OPERATION_STOCK_RAW_SHORT = 128;
export const OPERATION_STOCK_RAW_TEXT = 32768;
export const OPERATION_STOCK_DOCUMENT_DOMAIN = 'operation-stock-document-v1\n';
export const OPERATION_STOCK_FIELD_POLICY = {
  blankMovementDate: 'server_current_date',
  futureMovementDate: false,
  reason: 'trim_ascii_spaces',
  blankReceivedBy: 'empty',
  issueReceivedByRequiredInForm: true,
  canonicalIssueReceivedByRequired: false,
  countZeroDelta: 'record_without_movements',
  existingTransactions: 'immutable',
} as const;

export type OperationStockScope =
  { kind: 'project'; projectId: string } | { kind: 'company'; projectId: null };
export type OperationStockOwner = {
  organizationId: string;
  actorId: string;
  projectId: string | null;
};
export type OperationStockIdentity = {
  operation: OperationStockAction;
  projectId: string | null;
  mode: 'creation';
  recordId: string;
};
export type OperationStockJson =
  | null
  | boolean
  | number
  | string
  | OperationStockJson[]
  | { [key: string]: OperationStockJson };
export type OperationStockDocumentHeader =
  | {
      business: {
        name: string;
        legal_name: string;
        address: OperationStockJson;
        phone: string;
        email: string;
        tax_identifier: string;
        logo_data_uri: string | null;
      };
      project: { name: string; code: string; site_address: OperationStockJson };
    }
  | { business: { name: string } };
export type OperationStockDocumentInputs = {
  header: OperationStockDocumentHeader;
  issuedBy: string | null;
};
export type OperationStockDocument = OperationStockDocumentHeader & {
  number: string;
  kind: OperationStockKind;
  date: string;
  material: string;
  quantity: string;
  unit: string;
  source: string | null;
  destination: string | null;
  reason: string;
  issued_by: string | null;
  received_by: string;
};
export type OperationStockDocumentCommitment = { version: 1; sha256: string };
/** Only document inputs already disclosed by the completed public movement are revealed. */
export type OperationStockDocumentWitness = {
  nonce: string;
  inputsText: string;
};
export type OperationStockAudit = {
  version: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
export type OperationStockRecord = OperationStockAudit & {
  id: string;
  organization_id: string;
  project_id: string | null;
  number: string;
  kind: OperationStockKind;
  source_location_id: string | null;
  destination_location_id: string | null;
  request_item_id: string | null;
  original_transaction_id: string | null;
  area_id: string | null;
  task_id: string | null;
  work_package_id: string | null;
  estimate_line_id: string | null;
  movement_date: string;
  reason: string;
  received_by: string;
  idempotency_key: string;
  request_hash: string;
  document_snapshot: OperationStockDocument;
};
export type OperationStockMovement = OperationStockAudit & {
  id: string;
  organization_id: string;
  project_id: string | null;
  transaction_id: string;
  lot_id: string;
  location_id: string;
  quantity: string;
};
export type OperationStockLot = OperationStockAudit & {
  id: string;
  organization_id: string;
  receipt_item_id: string;
  variant_id: string;
  unit: string;
  received_quantity: string;
  label: string;
};
export type OperationStockLocation = OperationStockAudit & {
  id: string;
  organization_id: string;
  name: string;
  kind: 'central_store' | 'warehouse' | 'workshop' | 'project_site' | 'other';
  site_project_id: string | null;
  active: boolean;
  notes: string;
};

export type OperationStockVersionedKind =
  | 'lot'
  | 'location'
  | 'request_item'
  | 'original_issue'
  | 'reversal'
  | 'area'
  | 'task'
  | 'package';
export type OperationStockVersionedProof<
  K extends OperationStockVersionedKind,
> = {
  kind: K;
  id: string;
  version: number;
  context: string;
};
/** Goods-receipt items and private balance seals have no physical version column. */
export type OperationStockReceiptProof = {
  kind: 'receipt';
  id: string;
  version: null;
  context: string;
};
export type OperationStockEstimateLineProof = {
  kind: 'estimate_line';
  id: string;
  version: null;
  context: string;
};
export type OperationStockBalanceProof = {
  kind: 'balance';
  id: string;
  version: null;
  context: string;
  lotId: string;
  locationId: string;
};
export type OperationStockBalanceInventoryProof = {
  kind: 'balance_inventory';
  id: string;
  version: null;
  context: string;
};
export type OperationStockBalanceSelection =
  | { kind: 'known'; proof: OperationStockBalanceProof }
  | {
      kind: 'absent';
      lotId: string;
      locationId: string;
      inventory: OperationStockBalanceInventoryProof;
    };
export type OperationStockOptionalSelection = {
  area: OperationStockVersionedProof<'area'> | null;
  task: OperationStockVersionedProof<'task'> | null;
  package: OperationStockVersionedProof<'package'> | null;
  estimateLine: OperationStockEstimateLineProof | null;
};
type StockOutSelection = OperationStockOptionalSelection & {
  lot: OperationStockVersionedProof<'lot'>;
  source: OperationStockVersionedProof<'location'>;
  sourceBalance: OperationStockBalanceSelection;
};
type StockPairSelection = StockOutSelection & {
  destination: OperationStockVersionedProof<'location'>;
};
export type OperationStockSelections = {
  stock_purchase_receipt: OperationStockOptionalSelection & {
    operation: 'stock_purchase_receipt';
    receipt: OperationStockReceiptProof;
    destination: OperationStockVersionedProof<'location'>;
  };
  stock_transfer: StockPairSelection & { operation: 'stock_transfer' };
  stock_issue_to_site: StockPairSelection & {
    operation: 'stock_issue_to_site';
    requestItem: OperationStockVersionedProof<'request_item'>;
  };
  stock_return_from_site: StockPairSelection & {
    operation: 'stock_return_from_site';
    originalIssue: OperationStockVersionedProof<'original_issue'>;
  };
  stock_consumption: StockOutSelection & { operation: 'stock_consumption' };
  stock_scrap: StockOutSelection & { operation: 'stock_scrap' };
  stock_damage: StockOutSelection & { operation: 'stock_damage' };
  stock_adjustment: StockOutSelection & { operation: 'stock_adjustment' };
  stock_count: StockOutSelection & { operation: 'stock_count' };
  stock_reversal: {
    operation: 'stock_reversal';
    original: OperationStockVersionedProof<'reversal'>;
  };
};
export type OperationStockSelection =
  OperationStockSelections[OperationStockAction];
export type OperationStockTarget = {
  transactionId: null;
  context: string;
  selection: OperationStockSelection;
};

type RawCommon = { project_id: string; reason: string };
type RawReferences = {
  area_id: string;
  task_id: string;
  work_package_id: string;
  estimate_line_id: string;
  movement_date: string;
};
type RawOut = RawCommon &
  RawReferences & {
    lot_id: string;
    source_location_id: string;
    quantity: string;
  };
type RawPair = RawOut & { destination_location_id: string };
export type OperationStockForms = {
  stock_purchase_receipt: RawCommon &
    RawReferences & {
      receipt_item_id: string;
      destination_location_id: string;
    };
  stock_transfer: RawPair;
  stock_issue_to_site: RawPair & {
    request_item_id: string;
    received_by: string;
  };
  stock_return_from_site: RawPair & { original_transaction_id: string };
  stock_consumption: RawOut;
  stock_scrap: RawOut;
  stock_damage: RawOut;
  stock_adjustment: RawOut;
  stock_count: RawCommon &
    RawReferences & {
      lot_id: string;
      source_location_id: string;
      physical_quantity: string;
    };
  stock_reversal: RawCommon & { original_transaction_id: string };
};
export type OperationStockForm = OperationStockForms[OperationStockAction];
export type OperationStockCommand = {
  [A in OperationStockAction]: {
    operation: A;
    projectId: string | null;
    target: {
      transactionId: null;
      context: string;
      selection: OperationStockSelections[A];
    };
    values: OperationStockForms[A];
  };
}[OperationStockAction];

type Fragment<P, B> = {
  baseContext: string;
  proof: P;
  eligible: true;
  body: B;
};
export type OperationStockReceiptFragment = Fragment<
  OperationStockReceiptProof,
  {
    receiptId: string;
    receiptNumber: string;
    projectId: string;
    poId: string;
    poItemId: string;
    variantId: string;
    unit: string;
    label: string;
    acceptedQuantity: string;
    unposted: true;
  }
>;
export type OperationStockLotFragment = Fragment<
  OperationStockVersionedProof<'lot'>,
  { record: OperationStockLot }
>;
export type OperationStockLocationFragment = Fragment<
  OperationStockVersionedProof<'location'>,
  { record: OperationStockLocation }
>;
export type OperationStockRequestItemFragment = Fragment<
  OperationStockVersionedProof<'request_item'>,
  {
    requestId: string;
    requestNumber: string;
    requestVersion: number;
    status: 'approved' | 'partially_issued';
    projectId: string;
    sourceLocationId: string;
    destinationLocationId: string;
    variantId: string;
    unit: string;
    quantity: string;
    approvedQuantity: string;
    issuedQuantity: string;
    remainingQuantity: string;
  }
>;
export type OperationStockIssueFragment = Fragment<
  OperationStockVersionedProof<'original_issue'>,
  {
    record: OperationStockRecord;
    movements: OperationStockMovement[];
    unreversed: true;
    returns: { lotId: string; quantity: string }[];
  }
>;
export type OperationStockBalanceFragment = Fragment<
  OperationStockBalanceProof,
  {
    lotId: string;
    locationId: string;
    quantity: string;
  }
>;
export type OperationStockBalanceInventoryFragment = Fragment<
  OperationStockBalanceInventoryProof,
  {
    lotId: string;
    complete: true;
    /** Every currently readable historically observed pair, INCLUDING zero balances. */
    knownLocationIds: string[];
  }
>;
export type OperationStockBalanceEvidence =
  | { kind: 'known'; fragment: OperationStockBalanceFragment }
  | {
      kind: 'absent';
      lotId: string;
      locationId: string;
      inventory: OperationStockBalanceInventoryFragment;
    };
export type OperationStockReversalFragment = Fragment<
  OperationStockVersionedProof<'reversal'>,
  {
    record: OperationStockRecord;
    movements: OperationStockMovement[];
    unreversed: true;
    noUnreversedReturns: true;
    /** Exactly the locations referenced by original movements; empty for zero-count originals. */
    locations: OperationStockLocationFragment[];
    /** Exactly the positive original movements which this reversal must withdraw. */
    withdrawals: OperationStockBalanceFragment[];
  }
>;
export type OperationStockAreaFragment = Fragment<
  OperationStockVersionedProof<'area'>,
  { name: string }
>;
export type OperationStockTaskFragment = Fragment<
  OperationStockVersionedProof<'task'>,
  { title: string }
>;
export type OperationStockPackageFragment = Fragment<
  OperationStockVersionedProof<'package'>,
  { name: string }
>;
export type OperationStockEstimateLineFragment = Fragment<
  OperationStockEstimateLineProof,
  {
    description: string;
    projectId: string;
    variantId: string | null;
    purchaseUnit: string;
  }
>;
export type OperationStockChoices = {
  receipts: OperationStockReceiptFragment[] | null;
  lots: OperationStockLotFragment[] | null;
  locations: OperationStockLocationFragment[] | null;
  requestItems: OperationStockRequestItemFragment[] | null;
  issues: OperationStockIssueFragment[] | null;
  reversals: OperationStockReversalFragment[] | null;
  areas: OperationStockAreaFragment[] | null;
  tasks: OperationStockTaskFragment[] | null;
  packages: OperationStockPackageFragment[] | null;
  estimateLines: OperationStockEstimateLineFragment[] | null;
  balances: OperationStockBalanceFragment[] | null;
  balanceInventories: OperationStockBalanceInventoryFragment[] | null;
};
export type OperationStockChoiceCategory = keyof OperationStockChoices;
export type OperationStockFragment = NonNullable<
  OperationStockChoices[OperationStockChoiceCategory]
>[number];
export type OperationStockProof = OperationStockFragment['proof'];
export type OperationStockChoiceMetadata<P = OperationStockProof> = {
  baseContext: string;
  proof: P;
  eligible: true;
  label: string;
  /** Opaque native storage metadata, not a server grant. */
  fragmentHash: string;
  fragmentBytes: number;
};
export type OperationStockChoiceIndex = {
  [K in OperationStockChoiceCategory]:
    | OperationStockChoiceMetadata<
        NonNullable<OperationStockChoices[K]>[number]['proof']
      >[]
    | null;
};
export type OperationStockBase = {
  operation: OperationStockAction;
  context: string;
  fragmentContext: string;
  canCreate: boolean;
  blockers: string[];
  documentCommitment: OperationStockDocumentCommitment | null;
};
export type OperationStockFragments = {
  receipt: OperationStockReceiptFragment | null;
  lot: OperationStockLotFragment | null;
  source: OperationStockLocationFragment | null;
  destination: OperationStockLocationFragment | null;
  requestItem: OperationStockRequestItemFragment | null;
  originalIssue: OperationStockIssueFragment | null;
  original: OperationStockReversalFragment | null;
  area: OperationStockAreaFragment | null;
  task: OperationStockTaskFragment | null;
  package: OperationStockPackageFragment | null;
  estimateLine: OperationStockEstimateLineFragment | null;
  sourceBalance: OperationStockBalanceEvidence | null;
};
export type OperationStockReview = OperationStockOwner & {
  operation: OperationStockAction;
  fieldPolicy: typeof OPERATION_STOCK_FIELD_POLICY;
  base: OperationStockBase;
  fragments: OperationStockFragments;
};
export type OperationStockSource = OperationStockReview & {
  target: OperationStockTarget;
};
export type OperationStockContext = OperationStockOwner & {
  scope: OperationStockScope;
  access: {
    schemaVersion: 1;
    complete: boolean;
    view: boolean;
    submit: boolean;
  };
  fieldPolicy: typeof OPERATION_STOCK_FIELD_POLICY;
  authorityContext: string | null;
  bases: OperationStockBase[];
  choices: OperationStockChoices;
  reason: string | null;
};
export type OperationStockEffects = {
  lotCreated: boolean;
  privateCostCreated: boolean;
  countRecorded: boolean;
  requestRefreshed: boolean;
};
/** Private lot-cost/count/request rows are verified inside SQL, never disclosed here. */
export type OperationStockReceipt = OperationStockCommand & {
  ok: true;
  submissionId: string;
  result: {
    entity: 'inventory_transactions';
    id: string;
    kind: OperationStockKind;
    record: OperationStockRecord;
    movements: OperationStockMovement[];
    effects: OperationStockEffects;
    documentCommitment: OperationStockDocumentCommitment | null;
    documentWitness: OperationStockDocumentWitness | null;
  };
};
