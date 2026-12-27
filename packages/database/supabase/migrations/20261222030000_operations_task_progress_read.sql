begin;

-- A task-only actor needs the exact task's current progress eligibility, not
-- the parent plan or predecessor records. Dependencies can change this
-- projection without advancing the target task's optimistic version.
create function public.operations_task_progress_read(
  p_organization_id uuid,
  p_task_id uuid
) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null or p_organization_id is null or p_task_id is null then
    raise exception 'Unavailable task progress' using errcode='42501';
  end if;

  select jsonb_build_object(
    'id',t.id,
    'organization_id',t.organization_id,
    'project_id',t.project_id,
    'plan_id',t.plan_id,
    'version',t.version,
    'status',t.status,
    'title',t.title,
    'completion_percentage',t.completion_percentage,
    'can_submit',coalesce(
      private.ops_access(t.organization_id,'task.manage',t.project_id)
      and p.status not in ('completed','cancelled','handed_over')
      and t.status not in ('done','cancelled'),false),
    'completion_allowed',not exists(
      select 1 from public.task_dependencies d
      left join public.project_tasks predecessor
        on predecessor.id=d.predecessor_id
        and predecessor.organization_id=t.organization_id
        and predecessor.project_id=t.project_id
        and predecessor.plan_id=t.plan_id
      where d.task_id=t.id
        and (d.organization_id is distinct from t.organization_id
          or d.project_id is distinct from t.project_id
          or predecessor.status is distinct from 'done')
    )
  ) into result
  from public.project_tasks t
  join public.execution_plans p
    on p.id=t.plan_id and p.organization_id=t.organization_id
    and p.project_id=t.project_id
  where t.organization_id=p_organization_id and t.id=p_task_id
    and private.ops_access(t.organization_id,'task.view',t.project_id);

  if result is null then
    raise exception 'Unavailable task progress' using errcode='42501';
  end if;
  return result;
end;
$$;

revoke all on function public.operations_task_progress_read(uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.operations_task_progress_read(uuid,uuid)
  to authenticated;

commit;
