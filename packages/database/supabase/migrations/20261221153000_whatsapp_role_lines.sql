-- Assigning a role grants one shared inbox, not general automation privileges.
create table private.whatsapp_role_lines (
  organization_id uuid not null,
  role_id uuid not null,
  connection_id uuid not null,
  changed_by uuid not null,
  changed_at timestamptz not null default now(),
  primary key (organization_id,role_id),
  foreign key (organization_id,role_id) references public.roles(organization_id,id) on delete cascade,
  foreign key (organization_id,connection_id) references public.whatsapp_business_connections(organization_id,id) on delete cascade
);
alter table private.whatsapp_role_lines enable row level security;
revoke all on private.whatsapp_role_lines from public,anon,authenticated;

-- The developer sandbox is restricted to platform_super_admin. A custom role
-- named "developer" or a website editor must never confer that authority.
create function private.wa_manager(org uuid, person uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (
   select 1 from public.organization_memberships m
   join public.organizations o on o.id=m.organization_id
   join public.profiles p on p.id=m.user_id
   where m.organization_id=org and m.user_id=person and m.status='active'
     and o.status in ('active','trial') and p.status='active' and m.branch_id is null
     and (exists (select 1 from public.membership_roles mr
       join public.roles r on r.id=mr.role_id and r.organization_id=mr.organization_id
       where mr.membership_id=m.id and mr.organization_id=org and mr.branch_id is null and r.is_owner)
       or exists (select 1 from public.platform_user_roles pr join public.platform_roles r on r.id=pr.role_id
           where pr.user_id=person and r.key='platform_super_admin')))
$$;
create function private.wa_shared_line(org uuid, person uuid) returns uuid
language sql stable security definer set search_path='' as $$
 select case when count(distinct a.connection_id)=1 then min(a.connection_id::text)::uuid end
 from public.organization_memberships m
 join public.profiles p on p.id=m.user_id and p.status='active'
 join public.organizations o on o.id=m.organization_id and o.status in ('active','trial')
 join public.membership_roles mr on mr.organization_id=m.organization_id and mr.membership_id=m.id
 join private.whatsapp_role_lines a on a.organization_id=mr.organization_id and a.role_id=mr.role_id
 join public.whatsapp_business_connections c on c.id=a.connection_id and c.organization_id=org and c.status='connected'
 where m.organization_id=org and m.status='active' and m.user_id=person
 and m.branch_id is null and mr.branch_id is null
$$;
revoke all on function private.wa_manager(uuid,uuid), private.wa_shared_line(uuid,uuid) from public,anon,authenticated;

create function private.wa_allowed(org uuid, line uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select private.wa_manager(org,auth.uid()) or coalesce(line=private.wa_shared_line(org,auth.uid()),false)
$$;
revoke all on function private.wa_allowed(uuid,uuid) from public,anon;
grant execute on function private.wa_allowed(uuid,uuid) to authenticated;

create function public.whatsapp_access(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare manager boolean := private.wa_manager(p_org,auth.uid());
begin
 if not private.is_member(p_org) then raise insufficient_privilege; end if;
 return jsonb_build_object('manager',manager,'line',case when not manager then private.wa_shared_line(p_org,auth.uid()) end,
   'roles',case when manager then (select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'line',c.id) order by r.name)
   from public.roles r left join private.whatsapp_role_lines a on a.organization_id=r.organization_id and a.role_id=r.id
   left join public.whatsapp_business_connections c on c.organization_id=p_org and c.id=a.connection_id and c.status='connected'
   where r.organization_id=p_org and not r.is_owner) end);
end $$;
create function public.whatsapp_access_assign(p_org uuid,p_role uuid,p_line text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not private.wa_manager(p_org,auth.uid()) or not exists(
    select 1 from public.roles where organization_id=p_org and id=p_role and not is_owner
 ) then raise insufficient_privilege; end if;
 if p_line='' then
   delete from private.whatsapp_role_lines where organization_id=p_org and role_id=p_role;
 else
   perform 1 from public.whatsapp_business_connections where organization_id=p_org and id=p_line::uuid and status='connected' for update;
   if not found then raise insufficient_privilege; end if;
   insert into private.whatsapp_role_lines(organization_id,role_id,connection_id,changed_by)
    values(p_org,p_role,p_line::uuid,auth.uid())
    on conflict (organization_id,role_id) do update set connection_id=excluded.connection_id,changed_by=auth.uid(),changed_at=now();
 end if;
 return true;
end $$;
create function private.wa_revoke_line() returns trigger language plpgsql security definer set search_path='' as $$
begin
 delete from private.whatsapp_role_lines where organization_id=old.organization_id and connection_id=old.id;
 return new;
end $$;
revoke all on function private.wa_revoke_line() from public,anon,authenticated;
create trigger wa_disconnect after update of status on public.whatsapp_business_connections
 for each row when (new.status <> 'connected') execute function private.wa_revoke_line();
revoke all on function public.whatsapp_access(uuid),public.whatsapp_access_assign(uuid,uuid,text) from public,anon;
grant execute on function public.whatsapp_access(uuid),public.whatsapp_access_assign(uuid,uuid,text) to authenticated;

create function public.whatsapp_push_recipients(p_org uuid,p_line uuid) returns uuid[]
language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(m.user_id),'{}'::uuid[]) from public.organization_memberships m
 where m.organization_id=p_org and m.status='active' and
 (private.wa_manager(p_org,m.user_id) or private.wa_shared_line(p_org,m.user_id)=p_line)
$$;
revoke all on function public.whatsapp_push_recipients(uuid,uuid) from public,anon,authenticated;
grant execute on function public.whatsapp_push_recipients(uuid,uuid) to service_role;

alter policy whatsapp_connections_read on public.whatsapp_business_connections using (private.wa_allowed(organization_id,id));
alter policy whatsapp_contacts_realtime_select on public.whatsapp_contacts using (private.wa_allowed(organization_id,connection_id));
alter policy whatsapp_messages_realtime_select on public.whatsapp_messages using (private.wa_allowed(organization_id,connection_id));

-- Preserve current RPC signatures, volatility, grants, validation and message
-- formatting. Guard the existing definer bodies before any privileged work.
do $migration$
declare fn record; body text; guard text; original text; total int:=0;
begin
 for fn in select p.oid,p.proname from pg_proc p where p.pronamespace='public'::regnamespace
   and p.proname in ('whatsapp_call_claim','whatsapp_call_release','whatsapp_call_agent_heartbeat',
     'whatsapp_call_disposition','whatsapp_call_push_save','whatsapp_call_history','whatsapp_conversation_history',
     'whatsapp_call_queue','whatsapp_workspace_read','whatsapp_contact_state','whatsapp_window_open',
     'whatsapp_contact_opted_out','whatsapp_contact_save','whatsapp_contact_create','whatsapp_contact_template_opted_in',
     'whatsapp_connection_save','whatsapp_automation_save','whatsapp_call_push_delete')
 loop
  original:=pg_get_functiondef(fn.oid);
  guard:='private.wa_allowed(p_organization_id,p_connection_id)';
  if fn.proname in ('whatsapp_connection_save','whatsapp_automation_save') then
    guard:='private.wa_manager(p_organization_id,auth.uid())';
  elsif fn.proname='whatsapp_call_push_delete' then
    guard:='private.is_member(p_organization_id)';
  elsif fn.proname='whatsapp_workspace_read' then
    guard:=guard||' and (p_section <> ''automations'' or private.wa_manager(p_organization_id,auth.uid()))';
  end if;
  -- Service-only webhook paths such as opt-in keep their existing checks.
  body:=regexp_replace(original,'begin[[:space:]]',E'begin\n  if current_setting(''role'',true) is distinct from ''service_role'' and not coalesce(('||guard||E'),false) then raise insufficient_privilege; end if;\n  ','i');
  if body=original then raise exception 'No entry guard for %',fn.proname; end if;
  -- Explicit WhatsApp roles are sufficient for these scoped operations only.
  body:=regexp_replace(body,'perform private.require_permission\(p_organization_id,\s*''automation\.(manage|view)''\);',
    'if not ('||guard||') then \& end if;','i');
  body:=regexp_replace(body,'not private.has_permission\(p_organization_id,\s*''automation\.(manage|view)''\)',
    '\& and not ('||guard||')','i');
  execute body;
  total:=total+1;
 end loop;
 -- Older hosted projects also have the legacy contact_save RPC.
 if total<>17 + (to_regprocedure('public.whatsapp_contact_save(uuid,uuid,text,text)') is not null)::int then raise exception 'Unexpected number of WhatsApp RPCs: %',total; end if;
end $migration$;
