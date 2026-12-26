import { z } from 'zod';
import { preferenceSchema } from '@business-os/core/automation';
import { automationServices } from '../../../dashboard/automations/service';

const schema = z
  .object({
    version: z.number().int().nonnegative(),
    configuration: preferenceSchema,
  })
  .strict();

export async function applyPreferences(
  owner: string,
  submissionId: string,
  input: unknown,
) {
  const command = schema.safeParse(input);
  if (!command.success) return { ok: false };
  const { version, configuration } = command.data;
  const services = async () => {
    const s = await automationServices('notification.manage_preferences');
    if (s.context.userId + ':' + s.context.organizationId !== owner)
      throw Error('Workspace changed');
    return s.automation;
  };
  const confirmed = {
    ok: true,
    owner,
    submissionId,
    version: version + 1,
    configuration,
  };
  try {
    const next = await (
      await services()
    ).savePreferences(configuration, version);
    if (next === version + 1) return confirmed;
  } catch {
    // A lost response can follow a successful commit. Never submit twice.
  }
  try {
    const current = await (await services()).preferences();
    if (
      current.version === version + 1 &&
      JSON.stringify(current.configuration) === JSON.stringify(configuration)
    )
      return confirmed;
  } catch {
    // A permission change or unavailable read leaves the original on the phone.
  }
  return { ok: false };
}
