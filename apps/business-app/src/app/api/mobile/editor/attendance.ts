import { z } from 'zod';
import { serverServices } from '@business-os/auth/server';
import { employeeRepository } from '../../../dashboard/employees/service';
import { recordEmployeeAttendance } from '../../../dashboard/employees/actions';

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
  const month = await repo.attendance(org, date.slice(0, 7));
  const prior = month.find(
    (r) => r.employeeId === employeeId && r.date === date,
  );
  if (prior) {
    if (prior.status === status && prior.notes === notes)
      return { ok: true, id: token };
    return { ok: false, message: 'Attendance already differs. Review online.' };
  }
  const result = await recordEmployeeAttendance({
    employeeId,
    date,
    status,
    notes,
  });
  return result.ok ? { ok: true, id: token } : result;
}
