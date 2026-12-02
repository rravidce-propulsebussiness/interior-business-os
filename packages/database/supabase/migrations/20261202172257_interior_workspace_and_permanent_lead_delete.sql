begin;

-- A permanent lead delete is distinct from the explicit archive command.
-- Only this permission-checked transaction may detach a lead from a contract
-- or delete its append-only CRM activity. Commercial documents stay intact.
create or replace function private.crm_deleting_lead(p_org uuid,p_lead uuid)
returns boolean language sql stable set search_path='' as $$
 select p_lead is not null
   and current_user=pg_catalog.pg_get_userbyid((select proowner from pg_catalog.pg_proc where oid=to_regprocedure('public.crm_delete_lead(uuid,jsonb)')))
   and coalesce(current_setting('business_os.deleting_lead',true),'')=p_lead::text
   and coalesce(current_setting('business_os.deleting_lead_org',true),'')=p_org::text
$$;
revoke all on function private.crm_deleting_lead(uuid,uuid) from public,anon,authenticated;

create or replace function public.crm_delete_lead(p_organization_id uuid,p_input jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
 l public.leads;
 previous_lead text:=coalesce(current_setting('business_os.deleting_lead',true),'');
 previous_org text:=coalesce(current_setting('business_os.deleting_lead_org',true),'');
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
 perform private.crm_require(p_organization_id,'lead.manage');
 if jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>1000 then raise exception 'Invalid deletion' using errcode='22023';end if;
 perform 1 from public.organizations where id=p_organization_id for update;
 select * into l from public.leads where organization_id=p_organization_id and id=(p_input->>'id')::uuid for update;
 if l.id is null then raise exception 'Unavailable lead' using errcode='42501';end if;
 if l.version is distinct from (p_input->>'version')::integer then raise exception 'Stale lead' using errcode='40001';end if;
 perform set_config('business_os.deleting_lead',l.id::text,true);
 perform set_config('business_os.deleting_lead_org',l.organization_id::text,true);
 update public.contracts set lead_id=null where organization_id=l.organization_id and lead_id=l.id;
 delete from private.lead_quotation_links where organization_id=l.organization_id and lead_id=l.id;
 delete from private.gst_stage_invoice_links where organization_id=l.organization_id and lead_id=l.id;
 delete from private.gst_won_lead_invoice_links where organization_id=l.organization_id and lead_id=l.id;
 -- Keep Meta's event ID for webhook deduplication; stop future messages to the deleted lead.
 update public.meta_lead_events set lead_id=null,wa_id=null,whatsapp_status='skipped',whatsapp_error='Lead permanently deleted'
   where organization_id=l.organization_id and lead_id=l.id;
 delete from public.lead_followups where organization_id=l.organization_id and lead_id=l.id;
 delete from public.site_visits where organization_id=l.organization_id and lead_id=l.id;
 delete from public.lead_activities where organization_id=l.organization_id and lead_id=l.id;
 delete from public.leads where organization_id=l.organization_id and id=l.id;
 perform private.crm_audit(l.organization_id,'lead.deleted','leads',l.id);
 perform set_config('business_os.deleting_lead',previous_lead,true);
 perform set_config('business_os.deleting_lead_org',previous_org,true);
 return l.id;
end $$;
revoke all on function public.crm_delete_lead(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crm_delete_lead(uuid,jsonb) to authenticated;

create or replace function private.crm_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if tg_table_schema='public' and tg_table_name='lead_activities' then
      if private.crm_deleting_lead(old.organization_id,old.lead_id) then return old;end if;
    end if;
    if coalesce(current_setting('business_os.test_reset_org', true), '') = old.organization_id::text
       and private.owner_test_reset_allowed(old.organization_id) then
      return old;
    end if;
    if tg_table_schema = 'public' and tg_table_name = 'lead_activities'
       and current_user = pg_catalog.pg_get_userbyid((
         select proowner from pg_catalog.pg_proc
         where oid = 'private.purge_expired_archived_leads()'::regprocedure
       )) then
      if current_setting('business_os.retention_lead', true) = old.lead_id::text
         and exists (
           select 1 from public.leads l
           where l.id = old.lead_id and l.organization_id = old.organization_id
             and l.lifecycle = 'archived'
             and l.archived_at < now() - interval '7 days'
         ) then
        return old;
      end if;
    end if;
  end if;
  raise exception 'Append-only record' using errcode = '23514';
end $$;


-- Add a narrowly scoped exception to each existing guard while preserving all
-- prior retention/reset/financial protections, including deployed hotfixes.
do $guard$
declare definition text;
begin
 definition:=pg_get_functiondef('private.finance_guard()'::regprocedure);
 definition:=regexp_replace(definition,'\mbegin\M', $inject$begin
  if tg_op='UPDATE' and tg_table_schema='public' and tg_table_name='contracts'
     and a->>'lead_id' is not null and b->>'lead_id' is null
     and a-array['lead_id','updated_at'] is not distinct from b-array['lead_id','updated_at']
     and private.crm_deleting_lead((a->>'organization_id')::uuid,(a->>'lead_id')::uuid)
  then return new;end if;
$inject$,'i');
 execute definition;
end $guard$;

create or replace function private.boq_service(p_value text)
returns text language sql immutable set search_path='' as $$
 select case regexp_replace(lower(trim(p_value)),'[[:space:]-]+','_','g')
 when 'interior' then 'interior' when 'interiors' then 'interior' when 'interior_design' then 'interior'
 when 'construction' then 'construction' else null end
$$;

create table public.interior_cutlist_projects(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 title text not null check(length(trim(title)) between 1 and 200),
 project_id uuid,
 lead_id uuid,
 document jsonb not null check(jsonb_typeof(document)='object' and octet_length(document::text)<=1000000),
 version integer not null default 1 check(version>0),
 created_by uuid default auth.uid() references public.profiles(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(organization_id,id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id),
 foreign key(organization_id,lead_id) references public.leads(organization_id,id) on delete set null(lead_id),
 check(project_id is null or lead_id is null)
);
create index interior_cutlist_projects_org on public.interior_cutlist_projects(organization_id,updated_at desc,id);
create index interior_cutlist_projects_lead on public.interior_cutlist_projects(organization_id,lead_id) where lead_id is not null;
create index interior_cutlist_projects_project on public.interior_cutlist_projects(organization_id,project_id) where project_id is not null;
alter table public.interior_cutlist_projects enable row level security;
alter table public.interior_cutlist_projects force row level security;
revoke all on public.interior_cutlist_projects from public,anon,authenticated;
grant select,insert,update on public.interior_cutlist_projects to authenticated;
create policy interior_cutlist_read on public.interior_cutlist_projects for select to authenticated using(private.execution_access(organization_id,'estimate.view'));
create policy interior_cutlist_create on public.interior_cutlist_projects for insert to authenticated with check(private.execution_access(organization_id,'estimate.create'));
create policy interior_cutlist_edit on public.interior_cutlist_projects for update to authenticated using(private.execution_access(organization_id,'estimate.edit')) with check(private.execution_access(organization_id,'estimate.edit'));
create trigger touch_updated_at before update on public.interior_cutlist_projects for each row execute function private.touch_updated_at();

create or replace function private.interior_cutlist_source_guard()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.lead_id is not null and not exists(
   select 1 from public.leads l left join public.industries i on i.id=l.industry_id
   where l.organization_id=new.organization_id and l.id=new.lead_id and l.lifecycle<>'archived'
     and coalesce(private.boq_service(l.service_type),private.boq_service(i.key))='interior'
 ) then raise exception 'Choose an active interior lead' using errcode='22023';end if;
 if new.project_id is not null and not exists(
   select 1 from public.projects p left join public.industries i on i.id=p.industry_id
   where p.organization_id=new.organization_id and p.id=new.project_id and not p.removed_from_workspace and not p.is_sales_prospect
     and coalesce(private.boq_service(p.project_type),private.boq_service(i.key))='interior'
 ) then raise exception 'Choose an interior project' using errcode='22023';end if;
 return new;
end $$;
create trigger interior_cutlist_source_guard before insert or update on public.interior_cutlist_projects for each row execute function private.interior_cutlist_source_guard();

create table public.interior_cutlist_defaults(
 organization_id uuid primary key references public.organizations(id),
 options jsonb not null check(jsonb_typeof(options)='object' and octet_length(options::text)<=200000),
 updated_at timestamptz not null default now()
);
alter table public.interior_cutlist_defaults enable row level security;
alter table public.interior_cutlist_defaults force row level security;
revoke all on public.interior_cutlist_defaults from public,anon,authenticated;
grant select,insert,update on public.interior_cutlist_defaults to authenticated;
create policy interior_defaults_read on public.interior_cutlist_defaults for select to authenticated using(private.execution_access(organization_id,'estimate.view'));
create policy interior_defaults_create on public.interior_cutlist_defaults for insert to authenticated with check(private.execution_access(organization_id,'estimate.edit'));
create policy interior_defaults_edit on public.interior_cutlist_defaults for update to authenticated using(private.execution_access(organization_id,'estimate.edit')) with check(private.execution_access(organization_id,'estimate.edit'));
create trigger touch_updated_at before update on public.interior_cutlist_defaults for each row execute function private.touch_updated_at();
commit;
