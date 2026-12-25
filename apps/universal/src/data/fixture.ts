import type { Command, Entry } from './outbox';
import type { LocalDraft } from './draft-store';
import type { LeadSummary } from './lead-directory';

export const fixtureCommand: Command = {
  scope: {
    userId: '00000000-0000-0000-0000-000000000001',
    organizationId: '00000000-0000-0000-0000-000000000002',
  },
  id: '00000000-0000-0000-0000-000000000003',
  operation: 'cmd_create_lead',
  body: '{"name":"Synthetic fixture"}',
};

export interface FixtureStore {
  read(): Promise<Entry | null>;
  enqueue(): Promise<Entry>;
  listLeads(): Promise<LeadSummary[]>;
  readLeadDraft(): Promise<LocalDraft | null>;
  saveLeadDraft(expected: number | null, body: string): Promise<LocalDraft>;
}
