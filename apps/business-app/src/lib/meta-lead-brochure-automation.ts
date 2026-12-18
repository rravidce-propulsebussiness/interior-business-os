export type LeadServiceInterest =
  'construction' | 'interiors' | 'both' | 'unknown';

/** Classify the service answer already mapped from Meta form fields. */
export function classifyLeadServiceInterest(
  value: string,
): LeadServiceInterest {
  const normalized = value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!normalized) return 'unknown';

  const asksForBoth = /\bboth\b|\ball\s+(services|of\s+the\s+above)\b/.test(
    normalized,
  );
  const construction = /\b(construction|construct|build|building|civil)\b/.test(
    normalized,
  );
  const interiors =
    /\b(interior|interiors|interior\s+design|furnishing|fit\s*out)\b/.test(
      normalized,
    );
  if (asksForBoth || (construction && interiors)) return 'both';
  if (construction) return 'construction';
  if (interiors) return 'interiors';
  return 'unknown';
}

export function brochureTemplateForInterest(interest: LeadServiceInterest) {
  return interest === 'construction' || interest === 'interiors'
    ? 'service'
    : 'carousel';
}

/** Use the form name when the customer did not specify a service. */
export function confirmedLeadBrochureKinds(service: string, formName: string) {
  const selected = classifyLeadServiceInterest(service);
  const interest =
    selected === 'unknown' ? classifyLeadServiceInterest(formName) : selected;
  return interest === 'construction' || interest === 'interiors'
    ? ([interest] as const)
    : (['construction', 'interiors'] as const);
}

export function isLeadBrochureUrl(value: string) {
  if (/\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export const LEAD_CALL_PROMPT = 'May our team call you now about your enquiry?';

export const LEAD_CALL_CHOICES = [
  { id: 'lead_call:now', title: 'Yes, call now' },
  { id: 'lead_call:later', title: 'Call me later' },
  { id: 'lead_call:chat', title: 'WhatsApp only' },
] as const;
