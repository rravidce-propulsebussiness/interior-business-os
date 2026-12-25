-- Avoid converting and sorting full TOASTed inspection_templates rows as jsonb
-- in epoch-invalidation triggers that only inspect organization_id and id.
begin;

create function private.operation_inspection_template_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.operation_inspection_bump(new.organization_id, null, 'template', new.id);
  elsif tg_op = 'DELETE' then
    perform private.operation_inspection_bump(old.organization_id, null, 'template', old.id);
  elsif old.organization_id is not distinct from new.organization_id
     and old.id is not distinct from new.id then
    perform private.operation_inspection_bump(old.organization_id, null, 'template', old.id);
  elsif (old.organization_id, old.id) <= (new.organization_id, new.id) then
    perform private.operation_inspection_bump(old.organization_id, null, 'template', old.id);
    perform private.operation_inspection_bump(new.organization_id, null, 'template', new.id);
  else
    perform private.operation_inspection_bump(new.organization_id, null, 'template', new.id);
    perform private.operation_inspection_bump(old.organization_id, null, 'template', old.id);
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;
revoke all on function private.operation_inspection_template_changed()
  from public, anon, authenticated;

create function private.operation_admin_template_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  org uuid;
begin
  for org in
    select distinct id
    from unnest(array[
      case when tg_op <> 'INSERT' then old.organization_id end,
      case when tg_op <> 'DELETE' then new.organization_id end
    ]) as id
    where id is not null
    order by id
  loop
    if exists (select 1 from public.organizations where id = org) then
      insert into private.operation_admin_epochs (organization_id, action)
        values (org, 'save_inspection_templates')
      on conflict (organization_id, action) do update
        set generation = gen_random_uuid();
    end if;
  end loop;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;
revoke all on function private.operation_admin_template_changed()
  from public, anon, authenticated;

drop trigger operation_inspection_changed on public.inspection_templates;
create trigger operation_inspection_changed
  after insert or update or delete on public.inspection_templates
  for each row execute function private.operation_inspection_template_changed();

drop trigger operation_admin_changed on public.inspection_templates;
create trigger operation_admin_changed
  after insert or update or delete on public.inspection_templates
  for each row execute function private.operation_admin_template_changed();

commit;
