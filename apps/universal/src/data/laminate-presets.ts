import type { JsonValue } from './workspace-types.ts';

const maxPresets = 30;
const maxName = 160;

function laminateName(value: unknown) {
  if (typeof value !== 'string' || value.length > maxName) return '';
  if (
    Array.from(value).some((char) => char < ' ' || char.charCodeAt(0) === 127)
  )
    return '';
  return value.trim().replace(/ +/g, ' ');
}

export function laminatePresets(value: JsonValue | undefined) {
  const names = new Map<string, string>();
  if (Array.isArray(value)) {
    for (const raw of value.slice(0, maxPresets)) {
      const name = laminateName(raw);
      if (name && !names.has(name.toLowerCase()))
        names.set(name.toLowerCase(), name);
    }
  }
  return [...names.values()];
}

export function addLaminatePreset(value: JsonValue | undefined, input: string) {
  const name = laminateName(input);
  const names = laminatePresets(value);
  if (!name) throw new Error('Enter a laminate name up to 160 characters.');
  if (names.some((saved) => saved.toLowerCase() === name.toLowerCase()))
    throw new Error('A laminate with that name is already saved.');
  if (names.length >= maxPresets)
    throw new Error('Use up to 30 saved laminates.');
  return [...names, name];
}
