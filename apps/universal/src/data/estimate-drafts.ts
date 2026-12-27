const estimateId =
  /^estimate-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const rccDraftId = 'working-rcc-calculator';

export function isEstimateDraft(id: string) {
  return estimateId.test(id);
}

export function linkedBoqPath(quotationId: string) {
  if (quotationId === 'working-quotation') return '/boq';
  if (!isEstimateDraft(quotationId)) throw new Error('Invalid quotation ID');
  return '/modules/boq/' + quotationId;
}

export function sourceQuotationId(boqId: string) {
  if (boqId === 'working-boq') return 'working-quotation';
  if (!isEstimateDraft(boqId)) throw new Error('Invalid BOQ ID');
  return boqId;
}
