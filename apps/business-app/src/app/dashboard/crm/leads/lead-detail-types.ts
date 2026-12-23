import type { Database } from '@business-os/database';
import type { ComponentProps } from 'react';
import type { Field } from '../../commercial/master-form';
import type { OwnerShell } from '../../owner-shell';
import type { Params } from '../lookups';
import type { LeadCategory } from './lead-category';
import type { LeadHistoryItem } from './lead-history-timeline';
import type { LeadOption, LeadStage, LeadView } from './workspace';

export type LeadDetailPermissions = {
  view: boolean;
  manage: boolean;
  followUp: boolean;
  visit: boolean;
  note: boolean;
  quote: boolean;
  viewQuote: boolean;
  win: boolean;
  convert: boolean;
  assign: boolean;
  viewProject: boolean;
};
export type LeadDetailQuote = {
  revisionId: string;
  number: string;
  status: string;
  amount: string | null;
  shared: boolean;
  projectId: string | null;
};
export type LeadDetailProps = {
  phoneCategoryState?: 'pending' | 'review';
  lead: Database['public']['Tables']['leads']['Row'];
  permissions: LeadDetailPermissions;
  state: Pick<
    LeadView,
    | 'id'
    | 'name'
    | 'version'
    | 'stageId'
    | 'stageName'
    | 'assignedTo'
    | 'nextFollowUpAt'
    | 'lifecycle'
    | 'convertedProjectId'
    | 'quotationProjectId'
  >;
  stages: LeadStage[];
  team: LeadOption[];
  reasons: LeadOption[];
  category: LeadCategory;
  serviceOptions: Array<'construction' | 'interior'>;
  quotes: LeadDetailQuote[];
  editing: Record<string, unknown>;
  fields: Field[];
  history: LeadHistoryItem[];
  historyTotal: number;
  historyPage: number;
  historyParams: Params;
  timezone: string;
};
export type LeadDetailData = {
  organizationId: string;
  userId: string;
  shell: Omit<ComponentProps<typeof OwnerShell>, 'children'>;
  props: LeadDetailProps;
};
