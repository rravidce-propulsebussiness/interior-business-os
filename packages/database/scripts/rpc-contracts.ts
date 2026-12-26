/** PostgreSQL argument NULL support is explicit protocol metadata, not a default. */
export function nullableRpcArguments(contract: {
  name: string;
  args: { name: string }[];
  contract_comment?: string | null;
}): Set<string> {
  const comment = contract.contract_comment ?? '';
  if (!comment.includes('@nullable-args:')) return new Set();
  const lines = comment
    .split('\n')
    .filter((line) => line.includes('@nullable-args:'));
  if (lines.length !== 1)
    throw Error('Duplicate nullable RPC annotation: ' + contract.name);
  const matched =
    /^@nullable-args:[ \t]*([a-z_][a-z0-9_]*(?:[ \t]*,[ \t]*[a-z_][a-z0-9_]*)*)[ \t]*$/.exec(
      lines[0]!,
    );
  if (!matched)
    throw Error('Invalid nullable RPC annotation: ' + contract.name);
  const names = matched[1]!.split(',').map((name) => name.trim());
  const nullable = new Set(names);
  if (nullable.size !== names.length)
    throw Error('Duplicate nullable RPC argument: ' + contract.name);
  if (names.some((name) => !contract.args.some((arg) => arg.name === name)))
    throw Error(
      'Unknown nullable RPC argument in catalog contract: ' + contract.name,
    );
  return nullable;
}
