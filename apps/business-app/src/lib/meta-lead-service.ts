import { classifyLeadServiceInterest } from './meta-lead-brochure-automation';

export const META_LEAD_SERVICES = [
  { value: 'construction', label: 'Construction' },
  { value: 'interiors', label: 'Interiors' },
  { value: 'technology', label: 'Technology' },
  { value: 'both', label: 'Construction and interiors' },
] as const;

export type MetaLeadService = (typeof META_LEAD_SERVICES)[number]['value'];

export function isMetaLeadService(value: unknown): value is MetaLeadService {
  return META_LEAD_SERVICES.some((service) => service.value === value);
}

export function metaLeadServiceFromAnswer(answer: string) {
  const service = classifyLeadServiceInterest(answer);
  if (service !== 'unknown') return service;
  return /\b(technology|tech|software|crm|business os)\b/i.test(answer)
    ? ('technology' as const)
    : null;
}

export function metaLeadServiceLabel(service: MetaLeadService | null) {
  return (
    META_LEAD_SERVICES.find((option) => option.value === service)?.label ?? ''
  );
}
