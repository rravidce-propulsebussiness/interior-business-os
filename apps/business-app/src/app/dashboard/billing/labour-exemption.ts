import type { GstLine } from '@business-os/database/gst';

export const pureLabourResidentialExemptionCode =
  'pure_labour_single_residential_entry_11' as const;

export function qualifiesForPureLabourResidentialExemption(input: {
  reason: string;
  noMaterialsConfirmed: boolean;
  singleResidenceConfirmed: boolean;
  lines: Pick<GstLine, 'hsnSac'>[];
}) {
  if (input.reason !== 'pure_labour_single_residential') return false;
  return (
    input.noMaterialsConfirmed &&
    input.singleResidenceConfirmed &&
    input.lines.length > 0 &&
    input.lines.every((line) => line.hsnSac.trim().startsWith('9954'))
  );
}

export const pureLabourResidentialExemptionNote =
  'Exempt pure-labour original works for one stand-alone residential unit — Entry 11, Notification 12/2017-CT (Rate). No materials supplied by contractor.';
