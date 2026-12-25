/** One append-only gate entry; the database owns its final entry identity. */
export const PROJECT_GATE_KINDS = [
  'labour',
  'curing',
  'material_delivery',
  'security_round',
  'visitor',
] as const;

export type ProjectGateKind = (typeof PROJECT_GATE_KINDS)[number];

export type ProjectGateAccess = {
  schemaVersion: 1;
  complete: boolean;
  submit: boolean;
};

/** Raw values remain independent of canonical submit validation. */
export type ProjectGateForm = {
  kind: string;
  description: string;
  notes: string;
};

/** PostgreSQL btrim(text) removes literal spaces, and length(text) counts
 * Unicode characters rather than UTF-16 code units. Never rewrite the raw form. */
export function projectGateDescriptionLength(value: string): number {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === ' ') start++;
  while (end > start && value[end - 1] === ' ') end--;
  return Array.from(value.slice(start, end)).length;
}

/** The canonical writer bounds the UTF-8 bytes of this three-field jsonb
 * object. PostgreSQL adds one space after each colon and comma. It cannot
 * represent NUL or an unpaired UTF-16 surrogate as a text value. */
export function projectGateInputFits(value: ProjectGateForm): boolean {
  for (const field of [value.kind, value.description, value.notes]) {
    for (const character of field) {
      const point = character.codePointAt(0) ?? 0;
      if (point === 0 || (point >= 0xd800 && point <= 0xdfff)) return false;
    }
  }
  const input = {
    kind: value.kind,
    description: value.description,
    notes: value.notes,
  };
  return (
    new TextEncoder().encode(JSON.stringify(input)).byteLength + 5 <= 16000
  );
}

export type ProjectGateReceipt = {
  ok: true;
  operation: 'gate_add';
  projectId: string;
  entryId: string;
  submissionId: string;
};

/** Fixed universal API envelope limits. The canonical writer's smaller raw
 * input budget above remains authoritative for the business fields. */
export const PROJECT_GATE_REQUEST_MAX_BYTES = 131072;
export const PROJECT_GATE_ORIGINAL_MAX_UNITS = 65536;
export const PROJECT_GATE_RESPONSE_MAX_BYTES = 262144;

export type ProjectGateCommandOriginal = Readonly<{
  scope: Readonly<{ userId: string; organizationId: string }>;
  id: string;
  operation: 'gate_add';
  body: string;
}>;

export type ProjectGateApiRequest = Readonly<{
  version: 1;
  original: ProjectGateCommandOriginal;
}>;

export type ProjectGateApiResponse =
  | Readonly<{
      version: 1;
      outcome: 'confirmed';
      original: ProjectGateCommandOriginal;
      receipt: Readonly<ProjectGateReceipt>;
    }>
  | Readonly<{
      version: 1;
      outcome: 'unknown';
      original: ProjectGateCommandOriginal;
      receipt: null;
    }>;
