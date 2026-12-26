import { decodeLeadDirectory, decodeLeadSummary } from './lead-directory.ts';
import type { LeadSummary } from './lead-directory.ts';
import type { createRecordStore } from './record-store.ts';

export const leadFixtureScope = {
  userId: '00000000-0000-0000-0000-000000000001',
  organizationId: '00000000-0000-0000-0000-000000000002',
} as const;
const generation = '00000000-0000-0000-0000-000000000010';

// Fixed synthetic data only. This seed never contacts a server or includes
// real business contacts. The fixture generation is not a server checkpoint.
export function fixtureLeadRows(): LeadSummary[] {
  const common = {
    version: 1,
    phone: '',
    location: 'Hyderabad',
    priority: 'normal',
    assignedName: '',
    lifecycle: 'open',
    stageName: 'New',
  };
  const rows = [
    {
      ...common,
      id: '00000000-0000-0000-0000-000000000011',
      name: 'Sample construction inquiry',
      number: 'DEMO-001',
      category: 'construction',
      requirement: 'G+1 house',
    },
    {
      ...common,
      id: '00000000-0000-0000-0000-000000000012',
      name: 'Sample interior inquiry',
      number: 'DEMO-002',
      category: 'interior',
      requirement: '3 BHK',
      stageName: 'Follow-up',
      priority: 'high',
    },
    {
      ...common,
      id: '00000000-0000-0000-0000-000000000013',
      name: 'Sample completed inquiry',
      number: 'DEMO-003',
      category: null,
      requirement: '',
      lifecycle: 'won',
      stageName: 'Won',
    },
  ];
  return decodeLeadDirectory(
    {
      mobileScope:
        leadFixtureScope.userId + ':' + leadFixtureScope.organizationId,
      version: 'a'.repeat(64),
      options: {
        module: 'leads',
        props: { directoryComplete: true, count: rows.length, rows },
      },
    },
    leadFixtureScope,
  ).rows;
}

type Store = ReturnType<typeof createRecordStore>;

export async function seedFixtureLeads(store: Store) {
  if (await store.cursor('lead')) return;
  await store.replaceSnapshot({
    scope: leadFixtureScope,
    domain: 'lead',
    expected: null,
    next: { generation, revision: '1' },
    records: fixtureLeadRows().map((row) => ({
      id: row.id,
      body: JSON.stringify(row),
    })),
  });
}

// The fixture has a bounded dataset. Production search and filtering must use
// a paged/indexed query rather than materializing an unbounded directory.
export async function readFixtureLeads(store: Store): Promise<LeadSummary[]> {
  const rows: LeadSummary[] = [];
  let after: string | null = null;
  for (;;) {
    const page = await store.page('lead', after, 50);
    if (!page.length) return rows;
    for (const record of page) {
      const row = decodeLeadSummary(JSON.parse(record.body));
      if (row.id !== record.id) throw Error('Stored lead identity mismatch');
      rows.push(row);
    }
    if (rows.length > 1000) throw Error('Fixture directory exceeded its limit');
    after = page[page.length - 1]!.id;
  }
}
