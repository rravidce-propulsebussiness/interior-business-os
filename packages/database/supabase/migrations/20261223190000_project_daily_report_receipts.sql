-- Independent daily reports retain original actor/submission identity. The
-- existing site report writer owns its role, execution, date and input gates.
begin;
create table private.project_daily_report_sources (
 organization_id uuid not null,project_id uuid not null,context uuid not null default gen_random_uuid(),
 primary key(organization_id,project_id),
 foreign key(project_id) references private.site_state(project_id) on delete cascade,
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade
);
create unique index if not exists site_reports_scope_id_uq on private.site_reports(organization_id,project_id,id);
create table private.project_daily_report_receipts (
 organization_id uuid not null,actor_id uuid not null references public.profiles(id),submission_id uuid not null,
 project_id uuid not null,request jsonb not null check(jsonb_typeof(request)='object'),report_id uuid,receipt jsonb,
 created_at timestamptz not null default now(),completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 foreign key(organization_id,project_id,report_id) references private.site_reports(organization_id,project_id,id),
 check((report_id is null and receipt is null and completed_at is null) or
  (report_id is not null and receipt is not null and completed_at is not null))
);
do $migration$
declare table_name text;
begin
 foreach table_name in array array['project_daily_report_sources','project_daily_report_receipts'] loop
  execute format('alter table private.%I enable row level security',table_name);
  execute format('alter table private.%I force row level security',table_name);
  execute format('revoke all on private.%I from public,anon,authenticated',table_name);
  execute format('create policy deny_direct_daily_reports on private.%I as restrictive for all to anon,authenticated using(false) with check(false)',table_name);
 end loop;
end$migration$;

-- Source allocation is a write-time responsibility. Reports, manager reviews,
-- ordinary project edits and timestamp updates never invalidate one another.
-- A new site state or a phase transition gets a fresh generation, including ABA.
create function private.project_daily_report_site_lock()
returns trigger language plpgsql security definer set search_path='' as $$
declare identity record;prior jsonb;following jsonb;
begin
 prior=case when tg_op='INSERT' then null else to_jsonb(old) end;
 following=case when tg_op='DELETE' then null else to_jsonb(new) end;
 for identity in select distinct (x->>'organization_id')::uuid org,(x->>'project_id')::uuid project
  from jsonb_array_elements(jsonb_build_array(prior,following)) x where x<>'null'::jsonb order by 1,2 loop
  perform 1 from public.projects where organization_id=identity.org and id=identity.project for update;
 end loop;
 if tg_op='DELETE' then return old;end if;return new;
end$$;
create function private.project_daily_report_site_generation()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then
  insert into private.project_daily_report_sources(organization_id,project_id) values(new.organization_id,new.project_id);
 elsif (new.organization_id,new.project_id) is distinct from (old.organization_id,old.project_id) then
  raise exception 'A retained daily-report source cannot be reparented' using errcode='40001';
 elsif new.stage is distinct from old.stage then
  update private.project_daily_report_sources set context=gen_random_uuid() where organization_id=new.organization_id and project_id=new.project_id;
  if not found then raise exception 'Daily-report source generation unavailable' using errcode='40001';end if;
 end if;
 return new;
end$$;
create trigger daily_report_site_lock before insert or update or delete on private.site_state
 for each row execute function private.project_daily_report_site_lock();
create trigger daily_report_site_generation after insert or update on private.site_state
 for each row execute function private.project_daily_report_site_generation();
insert into private.project_daily_report_sources(organization_id,project_id) select organization_id,project_id from private.site_state;

create function private.project_daily_report_scope(p_org uuid,p_project uuid)
returns void language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or p_org is null or p_project is null or not coalesce(private.site_access(p_org,p_project),false)
 then raise exception 'Project daily-report access unavailable' using errcode='42501';end if;
end$$;
create function public.project_site_report_context(p_org uuid,p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare phase text;generation uuid;
begin
 perform private.project_daily_report_scope(p_org,p_project);
 select s.stage,g.context into phase,generation from private.site_state s
  left join private.project_daily_report_sources g on g.organization_id=s.organization_id and g.project_id=s.project_id
  where s.organization_id=p_org and s.project_id=p_project;
 if phase is not null and generation is null then
  return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,'target',null,'policy',null,
   'reason','The original daily-report source generation could not be confirmed.');end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',true,
  'can_submit',generation is not null and phase='execution' and coalesce(private.site_allowed(p_org,p_project,array['manager','site_engineer']),false),
  'target',case when generation is not null then jsonb_build_object('context',generation) else null end,
  'policy',jsonb_build_object('today',to_char(current_date,'YYYY-MM-DD'),'minDate',to_char(current_date-7,'YYYY-MM-DD'),'maxDate',to_char(current_date+1,'YYYY-MM-DD')),'reason',null);
end$$;

-- Validate only timeless syntax and canonical content here. Receipt recovery
-- remains possible after the allowed reporting date or the site phase changes.
create function private.project_daily_report_input(p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare report_date date;workers integer;tomorrow integer;
 integer_pattern text=E'^[ \\t\\n\\r\\f\\013]*[+-]?[0-9]+[ \\t\\n\\r\\f\\013]*$';
begin
 if p_project is null or p_submission is null or jsonb_typeof(p_target) is distinct from 'object'
  or jsonb_typeof(p_values) is distinct from 'object' or not(p_target ? 'context') or p_target-'context'<>'{}'::jsonb
  or jsonb_typeof(p_target->'context') is distinct from 'string'
  or (p_target->>'context')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or not(p_values ?& array['report_date','worker_count','completed_work','tomorrow_plan','tomorrow_workers','blockers','checks_done','checks_required'])
  or p_values-array['report_date','worker_count','completed_work','tomorrow_plan','tomorrow_workers','blockers','checks_done','checks_required']<>'{}'::jsonb
  or exists(select 1 from jsonb_each(p_values) x where jsonb_typeof(x.value)<>'string') or octet_length(p_values::text)>16000
 then raise exception 'Invalid exact original daily-report input' using errcode='22023';end if;
 if (p_values->>'report_date')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(p_values->>'report_date',4)='0000'
  or length(p_values->>'worker_count')>128 or (p_values->>'worker_count')!~integer_pattern
  or length(p_values->>'tomorrow_workers')>128 or ((p_values->>'tomorrow_workers')<>'' and (p_values->>'tomorrow_workers')!~integer_pattern)
  or length(btrim(p_values->>'completed_work')) not between 5 and 5000
  or length(btrim(p_values->>'tomorrow_plan')) not between 5 and 3000
  or length(p_values->>'blockers')>2000 or length(p_values->>'checks_done')>3000 or length(p_values->>'checks_required')>3000
 then raise exception 'Check the original report date counts and daily work text' using errcode='22023';end if;
 begin
  report_date=(p_values->>'report_date')::date;
  workers=(p_values->>'worker_count')::integer;
  tomorrow=nullif(p_values->>'tomorrow_workers','')::integer;
 exception when invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Invalid report calendar date or worker count' using errcode='22023';
 end;
 if not isfinite(report_date) or to_char(report_date,'YYYY-MM-DD')<>p_values->>'report_date'
  or workers not between 0 and 10000 or (tomorrow is not null and tomorrow not between 0 and 10000)
 then raise exception 'Invalid report calendar date or worker count' using errcode='22023';end if;
 return jsonb_build_object('projectId',p_project,'target',p_target,'values',p_values,'submissionId',p_submission);
end$$;
create function private.project_daily_report_receipt_complete_once()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.receipt is not null or new.receipt is null or new.report_id is null or new.completed_at is null
  or (new.organization_id,new.actor_id,new.submission_id,new.project_id,new.request,new.created_at)
   is distinct from (old.organization_id,old.actor_id,old.submission_id,old.project_id,old.request,old.created_at)
 then raise exception 'The original daily-report receipt is immutable' using errcode='40001';end if;
 return new;
end$$;
create trigger daily_report_receipt_complete_once before update on private.project_daily_report_receipts
 for each row execute function private.project_daily_report_receipt_complete_once();
create function private.project_daily_report_original_immutable()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (new.organization_id,new.project_id,new.report_date,new.completed_work,new.tomorrow_plan,new.blockers,new.checks_done,new.checks_required,new.worker_count,new.tomorrow_workers,new.created_by,new.created_at)
   is distinct from (old.organization_id,old.project_id,old.report_date,old.completed_work,old.tomorrow_plan,old.blockers,old.checks_done,old.checks_required,old.worker_count,old.tomorrow_workers,old.created_by,old.created_at)
  and exists(select 1 from private.project_daily_report_receipts r where r.organization_id=old.organization_id and r.project_id=old.project_id and r.report_id=old.id)
 then raise exception 'An accepted original daily report cannot be rewritten' using errcode='23514';end if;
 return new;
end$$;
create trigger daily_report_original_immutable before update on private.site_reports
 for each row execute function private.project_daily_report_original_immutable();

create function public.project_site_report_receipt_read(p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare wanted jsonb;stored private.project_daily_report_receipts;
begin
 perform private.project_daily_report_scope(p_org,p_project);
 wanted=private.project_daily_report_input(p_project,p_target,p_values,p_submission);
 select * into stored from private.project_daily_report_receipts where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id is distinct from p_project or stored.request is distinct from wanted then
  raise exception 'This submission belongs to another original daily report' using errcode='40001';end if;
 return stored.receipt;
end$$;
create function public.project_site_report_commit(p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid();wanted jsonb;stored private.project_daily_report_receipts;
 phase text;generation uuid;result jsonb;report private.site_reports;record_id uuid;v_receipt jsonb;
begin
 perform private.project_daily_report_scope(p_org,p_project);
 wanted=private.project_daily_report_input(p_project,p_target,p_values,p_submission);
 select * into stored from private.project_daily_report_receipts where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 if found then
  if stored.project_id is distinct from p_project or stored.request is distinct from wanted then
   raise exception 'This submission belongs to another original daily report' using errcode='40001';end if;
  if stored.receipt is not null then return stored.receipt;end if;
 end if;
 -- Project first, before a fresh receipt's FK KEY SHARE acquisition. Different
 -- independent submissions may both succeed without a lock-upgrade deadlock.
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found then raise exception 'Project daily-report access unavailable' using errcode='42501';end if;
 perform private.project_daily_report_scope(p_org,p_project);
 insert into private.project_daily_report_receipts(organization_id,actor_id,submission_id,project_id,request)
  values(p_org,actor,p_submission,p_project,wanted) on conflict do nothing;
 select * into strict stored from private.project_daily_report_receipts where organization_id=p_org and actor_id=actor and submission_id=p_submission for update;
 if stored.project_id is distinct from p_project or stored.request is distinct from wanted then
  raise exception 'This submission belongs to another original daily report' using errcode='40001';end if;
 if stored.receipt is not null then return stored.receipt;end if;
 select s.stage,g.context into phase,generation from private.site_state s
  join private.project_daily_report_sources g on g.organization_id=s.organization_id and g.project_id=s.project_id
  where s.organization_id=p_org and s.project_id=p_project;
 if phase is distinct from 'execution' or not coalesce(private.site_allowed(p_org,p_project,array['manager','site_engineer']),false) then
  raise exception 'Current site engineer or manager report permission is required' using errcode='42501';end if;
 if generation is null or generation::text is distinct from p_target->>'context' then
  raise exception 'The original project report source changed. Review the current site phase.' using errcode='40001';end if;
 if (p_values->>'report_date')::date not between current_date-7 and current_date+1 then
  raise exception 'Report date outside the current permitted window' using errcode='22023';end if;
 -- Raw strings are intentional. The existing canonical writer alone trims
 -- persisted work/plan text, parses counts, and keeps empty tomorrow as NULL.
 result=public.project_site_command(p_org,p_project,'report_add',p_values);
 if jsonb_typeof(result) is distinct from 'object' or jsonb_typeof(result->'id') is distinct from 'string'
  or result->>'action' is distinct from 'report_add' then
  raise exception 'Canonical daily report was not confirmed' using errcode='23514';end if;
 record_id=(result->>'id')::uuid;
 if record_id is null or result<>jsonb_build_object('id',record_id,'action','report_add') then
  raise exception 'Canonical daily report was not confirmed' using errcode='23514';end if;
 select * into report from private.site_reports where organization_id=p_org and project_id=p_project and id=record_id;
 if not found or report.created_by<>actor or report.report_date<>(p_values->>'report_date')::date
  or report.completed_work<>btrim(p_values->>'completed_work') or report.tomorrow_plan<>btrim(p_values->>'tomorrow_plan')
  or report.blockers<>p_values->>'blockers' or report.checks_done<>p_values->>'checks_done' or report.checks_required<>p_values->>'checks_required'
  or report.worker_count<>(p_values->>'worker_count')::integer or report.tomorrow_workers is distinct from nullif(p_values->>'tomorrow_workers','')::integer
 then raise exception 'The exact original daily report could not be confirmed' using errcode='40001';end if;
 v_receipt=jsonb_build_object('organization_id',p_org,'project_id',p_project,'submission_id',p_submission,'report_id',record_id,'target',p_target,'values',p_values);
 update private.project_daily_report_receipts set report_id=record_id,receipt=v_receipt,completed_at=clock_timestamp()
  where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 return v_receipt;
end$$;

-- Extend only the existing guarded owner reset dependency inventory.
do $migration$
declare entries text;targets regclass[];
begin
 targets=private.test_reset_targets()||array['private.project_daily_report_sources'::regclass,'private.project_daily_report_receipts'::regclass];
 select string_agg(pg_catalog.quote_literal(pg_catalog.format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord)
 into entries from unnest(targets) with ordinality t(target,ord) join pg_catalog.pg_class c on c.oid=t.target
 join pg_catalog.pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path=''
  as $function$ select array[%s]::regclass[] $function$$def$,entries);
end$migration$;
revoke all on function private.project_daily_report_site_lock(),private.project_daily_report_site_generation(),
 private.project_daily_report_scope(uuid,uuid),private.project_daily_report_input(uuid,jsonb,jsonb,uuid),
 private.project_daily_report_receipt_complete_once(),private.project_daily_report_original_immutable() from public,anon,authenticated;
revoke all on function public.project_site_report_context(uuid,uuid),public.project_site_report_commit(uuid,uuid,jsonb,jsonb,uuid),
 public.project_site_report_receipt_read(uuid,uuid,jsonb,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.project_site_report_context(uuid,uuid),public.project_site_report_commit(uuid,uuid,jsonb,jsonb,uuid),
 public.project_site_report_receipt_read(uuid,uuid,jsonb,jsonb,uuid) to authenticated;
commit;
