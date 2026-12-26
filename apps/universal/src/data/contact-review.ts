export function normalizePhoneNumber(value: string): string {
  if (
    typeof value !== 'string' ||
    value.length > 64 ||
    !/^[+\d\s().-]+$/.test(value)
  ) {
    throw new Error(
      'Enter a phone number containing digits and an optional country prefix',
    );
  }
  const number = value.replace(/[\s().-]/g, '');
  if (!/^\+?[0-9]{7,15}$/.test(number))
    throw new Error('Phone number must contain 7 to 15 digits');
  return number;
}

export function contactIssues(
  moduleId: string,
  data: Readonly<Record<string, unknown>>,
) {
  const issues: Record<string, string> = {};
  if (moduleId !== 'leads' && moduleId !== 'customers') return issues;
  const key = moduleId === 'leads' ? 'name' : 'display_name';
  const name = data[key];
  if (typeof name !== 'string' || !name.trim())
    issues[key] = 'Enter a name for this contact.';
  const { phone, email } = data;
  if (phone != null && (typeof phone !== 'string' || phone.trim())) {
    try {
      normalizePhoneNumber(typeof phone === 'string' ? phone : '');
    } catch {
      issues.phone = 'Use 7 to 15 digits with an optional country prefix.';
    }
  }
  if (
    moduleId === 'customers' &&
    email != null &&
    (typeof email !== 'string' ||
      (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())))
  )
    issues.email = 'Check the email address.';
  return issues;
}
