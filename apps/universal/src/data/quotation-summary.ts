import type { constructionQuote, interiorQuote } from '../domain/calculators';

type Currency = (amount: string) => string;

// Display the engine's exact outputs. Never recompute a total from rounded rows.
export function constructionSummary(
  quote: ReturnType<typeof constructionQuote>,
  currency: Currency,
) {
  return {
    value: quote.total,
    details: quote.rows.map((row) => [
      row.name,
      row.areaSqft + ' ' + (row.unit ?? 'sqft'),
      currency(row.amount),
    ]),
    totals: [['Built-up area', quote.totalAreaSqft + ' sqft']],
  };
}

export function interiorSummary(
  quote: ReturnType<typeof interiorQuote>,
  discount: string,
  currency: Currency,
) {
  return {
    value: quote.totals.final_amount,
    details: quote.lines.map(({ snapshot }) => [
      snapshot.name,
      snapshot.quantity + ' ' + snapshot.unit.label,
      currency(snapshot.final_amount),
    ]),
    totals: [
      ['Subtotal', currency(quote.totals.subtotal)],
      [`Discount (${discount}%)`, currency(quote.totals.revision_discount)],
    ],
  };
}
