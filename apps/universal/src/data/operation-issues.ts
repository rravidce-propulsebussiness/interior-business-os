export type FormIssues = Readonly<Record<string, string>>;

export function collectIssues(
  errors: readonly { path: string; message: string }[],
): FormIssues {
  const groups = new Map<string, Set<string>>();
  for (const { path, message } of errors) {
    const key = path.replace(/^input\./, '');
    const messages = groups.get(key) ?? new Set<string>();
    messages.add(message);
    groups.set(key, messages);
  }
  return Object.fromEntries(
    [...groups].map(([path, messages]) => [path, [...messages].join(' ')]),
  );
}

export function rowIssues(issues: FormIssues, key: string, index: number) {
  const prefix = `${key}.${index}.`;
  return Object.fromEntries(
    Object.entries(issues)
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, message]) => [path.slice(prefix.length), message]),
  );
}
