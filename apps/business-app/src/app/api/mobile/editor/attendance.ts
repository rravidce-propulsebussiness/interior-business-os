import { z } from 'zod';
import { serverServices } from '@business-os/auth/server';
import { employeeRepository } from '../../../dashboard/employees/service';
import { revalidatePath } from 'next/cache';

const fields = z.object({
  employeeId: z.uuid(),
  date: z.iso.date(),
  status: z.enum(['present', 'absent', 'leave', 'half_day']),
  notes: z.string().trim().max(300),
  token: z.uuid(),
  confirmedToken: z.uuid(),
});

export async function deliverAttendance(input: unknown, owner: string) {
  const parsed = fields.safeParse(input);
  if (!parsed.success || parsed.data.token !== parsed.data.confirmedToken)
    return { ok: false, message: 'Review the attendance draft.' };
  const { employeeId, date, status, notes, token } = parsed.data;
  const { client, authorization } = await serverServices();
  const org = owner.slice(37);
  const context = await authorization.requireOrganizationMembership(org);
  if (context.userId + ':' + context.organizationId !== owner)
    return { ok: false };
  await authorization.requirePermission(org, 'team.manage');
  const repo = employeeRepository(client);
  const staff = await repo.list(org);
  if (!staff.some((person) => person.id === employeeId))
    return { ok: false, message: 'Employee unavailable.' };
  const accepted = await repo.recordAttendance(
    org,
    employeeId,
    date,
    status,
    notes,
    false,
  );
  if (!accepted)
    return { ok: false, message: 'Attendance already differs. Review online.' };
  revalidatePath('/dashboard/employees');
  return { ok: true, id: token };
}
