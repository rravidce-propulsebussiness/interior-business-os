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

// Keep the month-to-date default even when the sealed register covers prior months.
export async function loadSavedGst<T extends { date: string }>(
  first: string,
  today: string,
  read: (start: string) => Promise<{ sales: T[]; purchases: T[] }>,
) {
  if (
    !validGstDates(first, today) ||
    !first.endsWith('-01') ||
    first.slice(0, 7) !== today.slice(0, 7)
  )
    throw Error('Invalid current GST month');
  const start = new Date(first);
  start.setUTCMonth(start.getUTCMonth() - 11);
  const earliest = start.toISOString().slice(0, 10);
  function checked(result: { sales: T[]; purchases: T[] }, from: string) {
    for (const rows of [result.sales, result.purchases]) {
      if (
        !Array.isArray(rows) ||
        rows.length > 5000 ||
        rows.some((r) => !validIso(r.date) || r.date < from || r.date > today)
      )
        throw Error('Incomplete GST register');
    }
    return result;
  }
  try {
    const reports = checked(await read(earliest), earliest);
    if (
      new TextEncoder().encode(JSON.stringify(reports)).length <=
      3 * 1024 * 1024
    )
      return { gstSavedFrom: earliest, gstReports: reports };
    const current = (row: T) => row.date >= first;
    return {
      gstSavedFrom: first,
      gstReports: {
        sales: reports.sales.filter(current),
        purchases: reports.purchases.filter(current),
      },
    };
  } catch {
    // The RPC can refuse an oversized period. Never label a shorter result as complete history.
    return {
      gstSavedFrom: first,
      gstReports: checked(await read(first), first),
    };
  }
}

type SavedGst = {
  gstSavedFrom?: string;
  gstFrom: string;
  gstTo: string;
  gstInvalid: boolean;
  gstReports: {
    sales: GstFilingDocument[];
    purchases: GstFilingDocument[];
  } | null;
};
export function savedGstWindow(saved: SavedGst, params: URLSearchParams) {
  const start = saved.gstSavedFrom ?? saved.gstFrom;
  const gstFrom = params.get('from') ?? saved.gstFrom;
  const gstTo = params.get('to') ?? saved.gstTo;
  const gstInvalid = !validGstDates(gstFrom, gstTo);
  const available =
    !saved.gstInvalid &&
    validGstDates(start, saved.gstTo) &&
    saved.gstReports &&
    gstFrom >= start &&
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
      validGstDates(start, saved.gstTo) && saved.gstReports && !saved.gstInvalid
        ? { from: start, to: saved.gstTo }
        : undefined,
  };
}
