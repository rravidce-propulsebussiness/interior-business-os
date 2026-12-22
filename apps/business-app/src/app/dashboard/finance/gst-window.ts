import type { GstFilingDocument } from '@business-os/database/gst-templates';

function validIso(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function validGstDates(from: string, to: string) {
  return (
    validIso(from) &&
    validIso(to) &&
    from <= to &&
    Date.parse(to) - Date.parse(from) <= 366 * 86400000
  );
}

type SavedGst = {
  gstFrom: string;
  gstTo: string;
  gstInvalid: boolean;
  gstReports: {
    sales: GstFilingDocument[];
    purchases: GstFilingDocument[];
  } | null;
};
export function savedGstWindow(saved: SavedGst, params: URLSearchParams) {
  const gstFrom = params.get('from') ?? saved.gstFrom;
  const gstTo = params.get('to') ?? saved.gstTo;
  const gstInvalid = !validGstDates(gstFrom, gstTo);
  const available =
    !saved.gstInvalid &&
    validGstDates(saved.gstFrom, saved.gstTo) &&
    saved.gstReports &&
    gstFrom >= saved.gstFrom &&
    gstTo <= saved.gstTo &&
    !gstInvalid;
  const within = (row: GstFilingDocument) =>
    row.date >= gstFrom && row.date <= gstTo;
  return {
    gstFrom,
    gstTo,
    gstInvalid,
    gstReports:
      available && saved.gstReports
        ? {
            sales: saved.gstReports.sales.filter(within),
            purchases: saved.gstReports.purchases.filter(within),
          }
        : null,
    gstCoverage:
      validGstDates(saved.gstFrom, saved.gstTo) &&
      saved.gstReports &&
      !saved.gstInvalid
        ? { from: saved.gstFrom, to: saved.gstTo }
        : undefined,
  };
}
