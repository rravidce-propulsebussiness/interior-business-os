import type { CompanyConstructionStage } from '@business-os/core/company-construction-defaults';
import type { PhoneRow } from '../phone-editor';
import {
  currentWorkflowSource,
  retainedWorkflowSource,
} from './workflow-source';

/** The full retained input participates in local compare-and-set. Old copies
 * without a revision field cannot accidentally overwrite a newer phone draft. */
export function workflowDraftRevision(row: PhoneRow): string {
  return JSON.stringify([row.key, row.input]);
}

export function saveWorkflowPreparation(
  list: PhoneRow[],
  industry: string,
  rows: CompanyConstructionStage[],
  expected: string | undefined,
  source: string,
  id: () => string,
) {
  const matches = list.filter(
    (row) =>
      row.kind === 'workflow' &&
      row.state === 'draft' &&
      row.input.localPreparation === true &&
      row.input.industry === industry,
  );
  if (matches.length > 1)
    throw Error('Multiple saved workflow drafts need review.');
  const original = matches[0];
  const actual = original ? workflowDraftRevision(original) : undefined;
  if (actual !== expected)
    throw Error('Saved workflow changed in another view. Reopen Settings.');
  const sourceVersion = retainedWorkflowSource(
    original ? original.input.sourceVersion : source,
  );
  const input = { industry, rows, localPreparation: true, sourceVersion };
  const retained: PhoneRow = original ?? {
    key: id(),
    label: 'Payment stages · ' + industry,
    kind: 'workflow',
    state: 'draft',
    input,
  };
  retained.input = input;
  if (!original) list.push(retained);
  return { revision: workflowDraftRevision(retained), sourceVersion };
}

/** Stable controller for storage revisions and live permission changes. */
export function createWorkflowDraftSession(
  editable: boolean,
  sources: Record<string, string> | undefined,
) {
  const revisions = new Map<string, string>();
  return {
    updateAccess(
      allowed: boolean,
      versions: Record<string, string> | undefined,
    ) {
      editable = allowed;
      sources = versions;
    },
    requireAccess() {
      if (!editable) throw Error('Current workflow editing access is needed.');
    },
    checkRestore(incoming: Map<string, string>) {
      for (const [key, revision] of revisions)
        if (incoming.get(key) !== revision)
          throw Error('Saved workflow changed in another view.');
      for (const [key, revision] of incoming) revisions.set(key, revision);
    },
    source: (industry: string) => currentWorkflowSource(sources, industry),
    revision: (industry: string) => revisions.get(industry),
    retain: (industry: string, revision: string) => {
      revisions.set(industry, revision);
    },
  };
}
