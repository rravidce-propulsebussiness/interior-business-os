import { calendarDate } from './calendar-date.ts';
import { money, reviewFinance } from './finance-draft.ts';
import type { ScopedWorkspaceStore } from './workspace-types.ts';

type Source = Pick<ScopedWorkspaceStore, 'mode' | 'can' | 'listDrafts'>;
const modules = ['finance', 'expenses', 'payments'] as const;

export function canReviewFinance(store: Source) {
  return (
    store.mode === 'fixture' &&
    store.can('draft:read', 'reports') &&
    modules.every((key) => store.can('draft:read', key))
  );
}

export function reportRange(from: string, to: string) {
  if ((from && !calendarDate(from)) || (to && !calendarDate(to))) return null;
  if (from && to && from > to) return null;
  if (from && to) return from + ' through ' + to;
  if (from) return 'From ' + from;
  if (to) return 'Through ' + to;
  return 'All dates';
}

export async function financeReport(
  store: Source,
  current: () => boolean,
  from = '',
  to = '',
  party = '',
) {
  const range = reportRange(from, to);
  if (!range) throw Error('Invalid report dates');
  const partyFilter = party.trim();
  const matchParty = partyFilter.toLowerCase();
  const check = () => {
    if (!current() || !canReviewFinance(store))
      throw Error('Report access changed');
  };
  const totals = {
    Invoices: { count: 0, amount: 0 },
    Expenses: { count: 0, amount: 0 },
    Incoming: { count: 0, amount: 0 },
    Outgoing: { count: 0, amount: 0 },
  };
  const methods = new Map<string, { incoming: number; outgoing: number }>();
  let excluded = 0;
  for (const moduleKey of modules) {
    let after: string | undefined;
    for (;;) {
      check();
      const page = await store.listDrafts(moduleKey, { limit: 50, after });
      check();
      if (page.length > 50) throw Error('Invalid report page');
      for (const { id, data } of page) {
        if (
          typeof id !== 'string' ||
          !id ||
          (after !== undefined && id <= after)
        )
          throw Error('Invalid report cursor');
        after = id;
        const date = typeof data.date === 'string' ? data.date.trim() : '';
        if (calendarDate(date) && ((from && date < from) || (to && date > to)))
          continue;
        if (
          matchParty &&
          (typeof data.partyName !== 'string' ||
            !data.partyName.toLowerCase().includes(matchParty))
        )
          continue;
        const amount = reviewFinance(moduleKey, data)?.paise;
        if (!id.startsWith('financial-') || amount == null) {
          excluded++;
          continue;
        }
        const group =
          moduleKey === 'finance'
            ? totals.Invoices
            : moduleKey === 'expenses'
              ? totals.Expenses
              : String(data.direction).trim() === 'Incoming'
                ? totals.Incoming
                : totals.Outgoing;
        group.count++;
        group.amount += amount;
        if (!Number.isSafeInteger(group.amount))
          throw Error('Amount exceeds exact report range');
        if (moduleKey === 'payments') {
          const method = String(data.payment_method).trim();
          const sums = methods.get(method) ?? { incoming: 0, outgoing: 0 };
          if (group === totals.Incoming) sums.incoming += amount;
          else sums.outgoing += amount;
          methods.set(method, sums);
        }
      }
      if (page.length < 50) break;
    }
  }
  return {
    range,
    partyFilter,
    excluded,
    netPayments: money(totals.Incoming.amount - totals.Outgoing.amount),
    methods: Array.from(methods, ([method, { incoming, outgoing }]) => {
      return [
        method,
        money(incoming),
        money(outgoing),
        money(incoming - outgoing),
      ];
    }),
    rows: Object.entries(totals).map(([label, { count, amount }]) => [
      label,
      String(count),
      money(amount),
    ]),
  };
}
