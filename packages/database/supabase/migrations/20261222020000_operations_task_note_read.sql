begin;

-- A task-only actor may append a site note without execution.view. Read just
-- this task and its eligibility; the parent plan's other data stays private.
create function public.operations_task_note_read(
  p_organization_id uuid,
  p_task_id uuid
) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null or p_organization_id is null or p_task_id is null then
    raise exception 'Unavailable task note' using errcode='42501';
  end if;

  select jsonb_build_object(
    'id',t.id,
    'organization_id',t.organization_id,
    'project_id',t.project_id,
    'plan_id',t.plan_id,
    'version',t.version,
    'status',t.status,
    'title',t.title,
    'can_submit',coalesce(
      private.ops_access(t.organization_id,'task.manage',t.project_id)
      and p.status not in ('completed','cancelled','handed_over'),false)
  ) into result
  from public.project_tasks t
  join public.execution_plans p
    on p.id=t.plan_id and p.organization_id=t.organization_id
    and p.project_id=t.project_id
  where t.organization_id=p_organization_id and t.id=p_task_id
    and private.ops_access(t.organization_id,'task.view',t.project_id);

  if result is null then
    raise exception 'Unavailable task note' using errcode='42501';
  end if;
  return result;
end;
$$;

revoke all on function public.operations_task_note_read(uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.operations_task_note_read(uuid,uuid)
  to authenticated;

commit;
