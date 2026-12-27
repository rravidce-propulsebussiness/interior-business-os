export interface ContractHandoffScope {
  userId: string;
  organizationId: string;
  revisionId: string;
  quotationId: string;
  projectId: string;
  revisionVersion: number;
  permissions: { view: boolean; create: boolean };
}

/** Only the data needed by the shared handoff is sent to the browser or phone. */
export type ContractHandoffData = { scope: ContractHandoffScope } & (
  | { kind: 'contract'; contract: { id: string; number: string } }
  | { kind: 'prepare-in-project' }
  | { kind: 'accepted'; responseId: string }
);
