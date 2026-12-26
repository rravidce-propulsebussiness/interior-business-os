-- Native construction lifecycle commands retain their exact source and actor
-- submission. Canonical website writers remain the only state-transition code.
begin;

create table private.project_stage_lifecycle_sources (
 organization_id uuid not null,
 project_id uuid not null,
 stage_id uuid not null,
 generation uuid not null default gen_random_uuid(),
 primary key(organization_id,project_id,stage_id),
 foreign key(organization_id,project_id,stage_id)
  references private.construction_project_stages(organization_id,project_id,id) on delete cascade
);

-- A revision is an immutable committed fact, not max(identity): concurrent
-- sequences can commit out of order and therefore cannot be CAS versions.
-- A stage version counts its own changes plus project-wide scope changes.
create table private.project_stage_lifecycle_changes (
 id bigint generated always as identity primary key,
 organization_id uuid not null,
 project_id uuid not null,
 stage_id uuid,
 created_at timestamptz not null default now(),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade
);
create index project_stage_lifecycle_revision on private.project_stage_lifecycle_changes
 (organization_id,project_id,stage_id);

create table private.project_stage_lifecycle_receipts (
 organization_id uuid not null,
 actor_id uuid not null references public.profiles(id),
 submission_id uuid not null,
 project_id uuid not null,
 request jsonb not null check(jsonb_typeof(request)='object'),
 receipt jsonb,
 created_at timestamptz not null default now(),
 completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 check((receipt is null and completed_at is null) or
  (receipt is not null and completed_at is not null and jsonb_typeof(receipt)='object'))
);

do $migration$
declare table_name text;
begin
 foreach table_name in array array['project_stage_lifecycle_sources',
  'project_stage_lifecycle_changes','project_stage_lifecycle_receipts'] loop
  execute format('alter table private.%I enable row level security',table_name);
  execute format('alter table private.%I force row level security',table_name);
  execute format('revoke all on private.%I from public,anon,authenticated',table_name);
  execute format('create policy deny_direct_stage_lifecycle on private.%I as restrictive for all to anon,authenticated using(false) with check(false)',table_name);
 end loop;
end;
$migration$;

create function private.project_stage_lifecycle_seed()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into private.project_stage_lifecycle_sources(organization_id,project_id,stage_id)
 values(new.organization_id,new.project_id,new.id);
 return new;
end;
$$;
-- Installing the trigger first takes the stage table's DDL lock before the
-- backfill snapshot. A concurrent stage creation cannot fall between seeding
-- existing rows and enabling generation creation for new rows.
create trigger stage_lifecycle_generation after insert on private.construction_project_stages
 for each row execute function private.project_stage_lifecycle_seed();
insert into private.project_stage_lifecycle_sources(organization_id,project_id,stage_id)
 select organization_id,project_id,id from private.construction_project_stages;

-- Every relevant writer takes the SAME project lock before changing the data.
-- Counting twice is not a serialization boundary: without this lock a scope
-- writer could commit after the final CAS check but before lifecycle commit.
-- Existing supported construction/QC writers already lock project first. The
-- SitePrep canonical writer is brought into that order below. A privileged
-- row-first update can deadlock and roll back; it cannot silently bypass CAS.
create function private.project_stage_lifecycle_changed()
returns trigger language plpgsql security definer set search_path='' as $$
declare prior jsonb;following jsonb;item jsonb;scope record;
 affected jsonb:='[]'::jsonb;v_org uuid;v_project uuid;v_stage uuid;
begin
 if tg_op='UPDATE' and to_jsonb(new)=to_jsonb(old) then return new;end if;
 prior=case when tg_op='INSERT' then null else to_jsonb(old) end;
 following=case when tg_op='DELETE' then null else to_jsonb(new) end;
 for item in select value from jsonb_array_elements(jsonb_build_array(prior,following)) loop
  if item='null'::jsonb then continue;end if;
  v_org=(item->>'organization_id')::uuid;
  v_project=null;
  if tg_argv[0]='contract' then
   select c.project_id into v_project from public.contracts c
    where c.organization_id=v_org and c.id=(item->>'contract_id')::uuid;
  elsif tg_argv[0]='project' then v_project=(item->>'id')::uuid;
  else v_project=(item->>'project_id')::uuid;
  end if;
  v_stage=case when tg_argv[1]='stage' then (item->>'stage_id')::uuid else null end;
  if v_org is not null and v_project is not null then
   affected=affected||jsonb_build_array(jsonb_build_object('org',v_org,'project',v_project,'stage',v_stage));
  end if;
 end loop;
 -- Reparenting, if a canonical table permits it, locks both projects in order.
 for scope in select distinct (x->>'org')::uuid org,(x->>'project')::uuid project,
   (x->>'stage')::uuid stage from jsonb_array_elements(affected) x
   order by 1,2,3 loop
  perform 1 from public.projects p where p.organization_id=scope.org and p.id=scope.project for update;
  if not found then continue;end if; -- An enclosing project deletion owns cleanup.
  if scope.stage is null then
   insert into private.project_stage_lifecycle_changes(organization_id,project_id,stage_id)
    values(scope.org,scope.project,null);
  else
   -- A prerequisite correction also invalidates dependent stage start grants.
   -- UNION bounds traversal even if an administrator is repairing a bad graph.
   with recursive affected_stages(stage_id) as (
    select scope.stage
    union
    select d.stage_id from private.construction_stage_dependencies d
     join affected_stages a on a.stage_id=d.predecessor_id
     where d.organization_id=scope.org and d.project_id=scope.project
   )
   insert into private.project_stage_lifecycle_changes(organization_id,project_id,stage_id)
    select scope.org,scope.project,stage_id from affected_stages;
  end if;
 end loop;
 if tg_op='DELETE' then return old;end if;
 return new;
end;
$$;

-- Scope/definition/permission and field/QC evidence participate even when the
-- existing website RPC (rather than the native receipt wrapper) writes them.
do $migration$
declare t text;
begin
 foreach t in array array[
  'private.construction_project_stages','private.construction_project_workflows',
  'private.construction_stage_dependencies','private.site_state','private.site_team',
  'private.construction_project_roles','private.site_designs','private.site_checks',
  'private.project_quote_timeline_sources',
  'private.project_agreement_events','private.project_advance_requirements',
  'public.contracts','public.payments','public.project_tasks','public.project_inspections'
 ] loop
  execute format('create trigger stage_lifecycle_before_change before insert or update or delete on %s for each row execute function private.project_stage_lifecycle_changed(''direct'',''project'')',t);
 end loop;
 foreach t in array array[
  'private.construction_stage_execution','private.project_stage_activity_progress',
  'private.project_stage_optional_items','private.project_stage_owner_overrides','private.construction_stage_record_links',
  'private.construction_stage_tasks','private.construction_stage_inspections',
  'private.construction_stage_reviews','private.construction_stage_clearances',
  'private.construction_stage_qc_item_reviews'
 ] loop
  execute format('create trigger stage_lifecycle_before_change before insert or update or delete on %s for each row execute function private.project_stage_lifecycle_changed(''direct'',''stage'')',t);
 end loop;
 foreach t in array array['public.change_orders','public.payment_schedules'] loop
  execute format('create trigger stage_lifecycle_before_change before insert or update or delete on %s for each row execute function private.project_stage_lifecycle_changed(''contract'',''project'')',t);
 end loop;
end;
$migration$;
create trigger stage_lifecycle_before_change before update or delete on public.projects
 for each row execute function private.project_stage_lifecycle_changed('project','project');

create function private.project_stage_lifecycle_version(p_org uuid,p_project uuid,p_stage uuid)
returns bigint language sql stable security definer set search_path='' as $$
 select count(*) from private.project_stage_lifecycle_changes c
 where c.organization_id=p_org and c.project_id=p_project and (c.stage_id is null or c.stage_id=p_stage)
$$;

create function private.project_stage_lifecycle_scope(p_org uuid,p_project uuid)
returns void language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or p_org is null or p_project is null
  or not coalesce(private.site_access(p_org,p_project),false)
 then raise exception 'Construction stage access unavailable' using errcode='42501';end if;
end;
$$;

create function private.project_stage_lifecycle_context(p_org uuid,p_project uuid,p_stage uuid)
returns text language sql stable security definer set search_path='' as $$
 select s.generation::text||':'||coalesce((
  select case when count(*)=1 then min(private.project_agreement_scope(c.id))
   else md5(coalesce(jsonb_agg(jsonb_build_object('id',c.id,'scope',private.project_agreement_scope(c.id)) order by c.id),'[]'::jsonb)::text) end
   from public.contracts c where c.organization_id=p_org and c.project_id=p_project and c.status='active'
 ),md5('[]')) from private.project_stage_lifecycle_sources s
 where s.organization_id=p_org and s.project_id=p_project and s.stage_id=p_stage
$$;

create function private.project_stage_lifecycle_source(p_org uuid,p_project uuid,p_stage uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare s private.construction_project_stages;state text;revision bigint;context text;
 actions jsonb:='[]'::jsonb;blocks jsonb:='[]'::jsonb;can_write boolean;
 total integer;finished integer;optional integer;checks integer;
begin
 select * into s from private.construction_project_stages
  where organization_id=p_org and project_id=p_project and id=p_stage;
 if not found then raise exception 'Construction stage source unavailable' using errcode='40001';end if;
 context=private.project_stage_lifecycle_context(p_org,p_project,p_stage);
 revision=private.project_stage_lifecycle_version(p_org,p_project,p_stage);
 if context is null or revision>2147483647 then
  raise exception 'Construction stage source unavailable' using errcode='40001';end if;
 select case when private.construction_stage_current(p_org,p_project,p_stage) then 'certified'
   else coalesce((select e.status from private.construction_stage_execution e
    where e.organization_id=p_org and e.project_id=p_project and e.stage_id=p_stage),'not_started') end into state;
 can_write=coalesce(private.site_allowed(p_org,p_project,array['manager','site_engineer']),false);
 if not can_write then blocks=jsonb_build_array('Project owner, site engineer or manager required');
 elsif revision=2147483647 then blocks=jsonb_build_array('This stage source cannot accept another version');
 elsif s.template_code in ('QUOTED_SCOPE','PRECONSTRUCTION','DESIGN','DESIGN_APPROVAL','SITE_SURVEY') then
  blocks=jsonb_build_array('Planning and design stages follow their existing approval workflow');
 elsif state='certified' then blocks=jsonb_build_array('Certified stage requires a formal corrective-action workflow');
 elsif state='completed' then blocks=jsonb_build_array('This stage is already completed');
 elsif not coalesce(private.project_agreement_authorized(p_org,p_project),false)
  or (select stage from private.site_state where organization_id=p_org and project_id=p_project) is distinct from 'execution'
 then blocks=jsonb_build_array('Current signed agreement and execution authorization required');
 elsif state='not_started' then
  blocks=private.construction_stage_start_blockers(p_org,p_project,p_stage);
  if jsonb_array_length(blocks)=0 then actions=jsonb_build_array('start');end if;
 elsif state='on_hold' then actions=jsonb_build_array('resume');
 elsif state='ready_for_qc' then actions=jsonb_build_array('reopen');
 elsif state='in_progress' then
  actions=jsonb_build_array('pause');
  total=jsonb_array_length(s.activities);
  select count(*) into finished from private.project_stage_activity_progress x
   where x.organization_id=p_org and x.project_id=p_project and x.stage_id=p_stage
    and x.activity_index<total and (x.status='completed'
     or (s.template_code<>'SITE_PREP' and x.status='skipped' and x.change_order_id is not null));
  select count(*) into optional from private.project_stage_optional_items o
   where o.organization_id=p_org and o.project_id=p_project and o.stage_id=p_stage
    and not exists(select 1 from private.project_stage_activity_progress x
     where x.organization_id=p_org and x.project_id=p_project and x.stage_id=p_stage
      and x.activity_index=o.item_index and x.status in ('completed','skipped'));
  select count(*) into checks from jsonb_array_elements_text(s.inspection_topics) required(topic)
   where not exists(select 1 from private.site_checks c join private.construction_stage_record_links l
    on l.organization_id=c.organization_id and l.project_id=c.project_id and l.check_id=c.id and l.record_kind='check'
    where l.organization_id=p_org and l.project_id=p_project and l.stage_id=p_stage
     and lower(trim(c.title))=lower(trim(required.topic)) and c.status='passed' and c.photo_id is not null);
  if finished<>total then blocks=blocks||jsonb_build_array('Complete every required stage work item');end if;
  if optional>0 then blocks=blocks||jsonb_build_array('Complete or skip the owner-added stage work items');end if;
  if checks>0 then blocks=blocks||jsonb_build_array('Pass every required stage check with a photo');end if;
  if jsonb_array_length(blocks)=0 then actions=actions||jsonb_build_array(
   case when s.template_code='SITE_PREP' then 'mark_complete' else 'submit_for_qc' end);end if;
 end if;
 return jsonb_build_object('stage_id',p_stage,'title',s.title,'context',context,'version',revision,
  'status',state,'actions',actions,'blockers',coalesce((select jsonb_agg(left(value,1000))
   from (select value from jsonb_array_elements_text(blocks) limit 100) b),'[]'::jsonb));
end;
$$;

create function public.construction_stage_execution_context(p_org uuid,p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sources jsonb;visible jsonb;can_submit boolean;
begin
 perform private.project_stage_lifecycle_scope(p_org,p_project);
 -- Use the same protected stage inventory as the displayed workspace. A
 -- watchman may retain project receipt-read access while structural stage
 -- definitions are intentionally absent from their canonical project view.
 visible=public.construction_project_read(p_org,p_project)->'stages';
 if jsonb_typeof(visible) is distinct from 'array' then
  raise exception 'Construction stage inventory unavailable' using errcode='42501';end if;
 select coalesce(jsonb_agg(private.project_stage_lifecycle_source(p_org,p_project,s.id) order by s.id),'[]'::jsonb)
  into sources from private.construction_project_stages s where s.organization_id=p_org and s.project_id=p_project
   and exists(select 1 from jsonb_array_elements(visible) v where v->>'id'=s.id::text);
 if jsonb_array_length(sources)<>jsonb_array_length(visible) then
  raise exception 'Construction stage inventory changed' using errcode='40001';end if;
 can_submit=coalesce(private.site_allowed(p_org,p_project,array['manager','site_engineer']),false)
  and jsonb_array_length(visible)=(select count(*) from private.construction_project_stages where organization_id=p_org and project_id=p_project);
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',true,
  'can_submit',can_submit,'sources',sources);
end;
$$;

create function private.project_stage_lifecycle_request(
 p_org uuid,p_project uuid,p_stage uuid,p_title text,p_context text,p_expected_version integer,
 p_status text,p_action text,p_submission uuid
) returns jsonb language plpgsql immutable set search_path='' as $$
declare expected text;
begin
 expected=case p_action when 'start' then 'not_started' when 'pause' then 'in_progress'
  when 'resume' then 'on_hold' when 'submit_for_qc' then 'in_progress'
  when 'reopen' then 'ready_for_qc' when 'mark_complete' then 'in_progress' end;
 if p_org is null or p_project is null or p_stage is null or p_submission is null
  or p_title is null or length(p_title)>2000 or length(btrim(p_title)) not between 3 and 180
  or p_context is null or p_context!~'^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}:[0-9a-f]{32}$'
  or p_expected_version is null or p_expected_version not between 0 and 2147483646
  or expected is null or p_status is distinct from expected
 then raise exception 'Invalid construction stage receipt request' using errcode='22023';end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'stage_id',p_stage,
  'title',p_title,'context',p_context,'version',p_expected_version,'status',p_status,'action',p_action);
end;
$$;

create function private.project_stage_lifecycle_receipt_complete_only()
returns trigger language plpgsql set search_path='' as $$
declare expected_status text;
begin
 expected_status=case old.request->>'action' when 'pause' then 'on_hold'
  when 'submit_for_qc' then 'ready_for_qc' when 'mark_complete' then 'completed' else 'in_progress' end;
 if old.receipt is not null or new.receipt is null or new.completed_at is null
  or new.organization_id is distinct from old.organization_id or new.actor_id is distinct from old.actor_id
  or new.submission_id is distinct from old.submission_id or new.project_id is distinct from old.project_id
  or new.request is distinct from old.request or new.created_at is distinct from old.created_at
  or new.receipt is distinct from jsonb_build_object('organization_id',old.organization_id,
   'project_id',old.project_id,'stage_id',old.request->>'stage_id','action',old.request->>'action',
   'context',old.request->>'context','version',(old.request->>'version')::integer+1,
   'status',expected_status,'submission_id',old.submission_id)
 then raise exception 'An accepted construction stage receipt is immutable' using errcode='23514';end if;
 return new;
end;
$$;
create trigger complete_stage_lifecycle_receipt_once before update on private.project_stage_lifecycle_receipts
 for each row execute function private.project_stage_lifecycle_receipt_complete_only();

create function public.construction_stage_execution_commit(
 p_org uuid,p_project uuid,p_stage uuid,p_title text,p_context text,p_expected_version integer,
 p_status text,p_action text,p_submission uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid();wanted jsonb;stored private.project_stage_lifecycle_receipts;
 source jsonb;result jsonb;expected_status text;accepted jsonb;
begin
 perform private.project_stage_lifecycle_scope(p_org,p_project);
 wanted=private.project_stage_lifecycle_request(p_org,p_project,p_stage,p_title,p_context,p_expected_version,p_status,p_action,p_submission);
 -- Lock the project before receipt/execution rows, exactly as canonical writes.
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 perform private.project_stage_lifecycle_scope(p_org,p_project);
 insert into private.project_stage_lifecycle_receipts(organization_id,actor_id,submission_id,project_id,request)
  values(p_org,actor,p_submission,p_project,wanted) on conflict(organization_id,actor_id,submission_id) do nothing;
 select * into strict stored from private.project_stage_lifecycle_receipts
  where organization_id=p_org and actor_id=actor and submission_id=p_submission for update;
 if stored.project_id is distinct from p_project or stored.request is distinct from wanted
 then raise exception 'This submission belongs to a different stage action' using errcode='40001';end if;
 perform private.project_stage_lifecycle_scope(p_org,p_project);
 -- Historical acknowledgement requires current read access, not a fresh write
 -- grant or the old source still being current. It never invokes a writer.
 if stored.receipt is not null then return stored.receipt;end if;
 if not coalesce(private.site_allowed(p_org,p_project,array['manager','site_engineer']),false)
 then raise exception 'Project owner, site engineer or manager required' using errcode='42501';end if;
 if not exists(select 1 from jsonb_array_elements(public.construction_project_read(p_org,p_project)->'stages') s
  where s->>'id'=p_stage::text)
 then raise exception 'Construction stage is outside the current visible scope' using errcode='42501';end if;
 source=private.project_stage_lifecycle_source(p_org,p_project,p_stage);
 if source->>'title' is distinct from p_title or source->>'context' is distinct from p_context
  or (source->>'version')::bigint is distinct from p_expected_version::bigint
  or source->>'status' is distinct from p_status
 then raise exception 'The construction stage source changed; review the current stage' using errcode='40001';end if;
 if not (source->'actions' ? p_action)
 then raise exception 'This stage action is not currently authorized: %',source->'blockers' using errcode='23514';end if;
 expected_status=case p_action when 'pause' then 'on_hold' when 'submit_for_qc' then 'ready_for_qc'
  when 'mark_complete' then 'completed' else 'in_progress' end;
 if p_action='mark_complete' then result=public.site_preparation_complete_command(p_org,p_project,p_stage);
 else result=public.construction_stage_execution_command(p_org,p_project,p_stage,p_action,'');end if;
 if result is distinct from jsonb_build_object('saved',true,'status',expected_status)
  or not exists(select 1 from private.construction_stage_execution e
   where e.organization_id=p_org and e.project_id=p_project and e.stage_id=p_stage
    and e.status=expected_status and e.updated_by=actor)
  or private.project_stage_lifecycle_context(p_org,p_project,p_stage) is distinct from p_context
  or private.project_stage_lifecycle_version(p_org,p_project,p_stage) is distinct from p_expected_version::bigint+1
 then raise exception 'Canonical stage receipt was not confirmed' using errcode='23514';end if;
 perform private.project_stage_lifecycle_scope(p_org,p_project);
 if not coalesce(private.site_allowed(p_org,p_project,array['manager','site_engineer']),false)
 then raise exception 'Stage authority changed before acceptance' using errcode='42501';end if;
 accepted=jsonb_build_object('organization_id',p_org,'project_id',p_project,'stage_id',p_stage,
  'action',p_action,'context',p_context,'version',p_expected_version+1,'status',expected_status,'submission_id',p_submission);
 update private.project_stage_lifecycle_receipts set receipt=accepted,completed_at=now()
  where organization_id=p_org and actor_id=actor and submission_id=p_submission and receipt is null;
 if not found then raise exception 'Stage receipt changed before acceptance' using errcode='40001';end if;
 return accepted;
end;
$$;

create function public.construction_stage_execution_receipt_read(
 p_org uuid,p_project uuid,p_stage uuid,p_title text,p_context text,p_expected_version integer,
 p_status text,p_action text,p_submission uuid
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare wanted jsonb;stored private.project_stage_lifecycle_receipts;
begin
 perform private.project_stage_lifecycle_scope(p_org,p_project);
 wanted=private.project_stage_lifecycle_request(p_org,p_project,p_stage,p_title,p_context,p_expected_version,p_status,p_action,p_submission);
 -- No project/receipt row lock, placeholder, CAS update or fallback dispatch.
 -- An uncommitted receipt is deliberately unknown to the independent lookup.
 select * into stored from private.project_stage_lifecycle_receipts
  where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id is distinct from p_project or stored.request is distinct from wanted
 then raise exception 'This submission belongs to a different stage action' using errcode='40001';end if;
 return stored.receipt;
end;
$$;

revoke all on function private.project_stage_lifecycle_seed(),private.project_stage_lifecycle_changed(),
 private.project_stage_lifecycle_version(uuid,uuid,uuid),private.project_stage_lifecycle_scope(uuid,uuid),
 private.project_stage_lifecycle_context(uuid,uuid,uuid),private.project_stage_lifecycle_source(uuid,uuid,uuid),
 private.project_stage_lifecycle_request(uuid,uuid,uuid,text,text,integer,text,text,uuid),
 private.project_stage_lifecycle_receipt_complete_only() from public,anon,authenticated;
revoke all on function public.construction_stage_execution_context(uuid,uuid),
 public.construction_stage_execution_commit(uuid,uuid,uuid,text,text,integer,text,text,uuid),
 public.construction_stage_execution_receipt_read(uuid,uuid,uuid,text,text,integer,text,text,uuid) from public,anon;
grant execute on function public.construction_stage_execution_context(uuid,uuid),
 public.construction_stage_execution_commit(uuid,uuid,uuid,text,text,integer,text,text,uuid),
 public.construction_stage_execution_receipt_read(uuid,uuid,uuid,text,text,integer,text,text,uuid) to authenticated;

-- Keep the owner-only guarded reset's dependency inventory complete. This
-- only extends its inventory; no reset or destructive operation runs here.
do $migration$
declare entries text;targets regclass[];
begin
 targets=private.test_reset_targets()||array['private.project_stage_lifecycle_sources'::regclass,
  'private.project_stage_lifecycle_changes'::regclass,'private.project_stage_lifecycle_receipts'::regclass];
 select string_agg(pg_catalog.quote_literal(pg_catalog.format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord)
  into entries from unnest(targets) with ordinality t(target,ord)
  join pg_catalog.pg_class c on c.oid=t.target join pg_catalog.pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets()
  returns regclass[] language sql stable set search_path=''
  as $function$ select array[%s]::regclass[] $function$$def$,entries);
end;
$migration$;

-- Preserve the canonical SitePrep completion checks; only establish the common
-- project-before-execution lock order needed by its lifecycle source trigger.
CREATE OR REPLACE FUNCTION public.site_preparation_complete_command(
  p_org uuid,
  p_project uuid,
  p_stage uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_stage private.construction_project_stages;
  v_execution private.construction_stage_execution;
  v_total integer;
  v_completed integer;
  v_optional integer;
  v_missing_checks integer;
BEGIN
  IF NOT private.site_allowed(p_org, p_project, ARRAY['manager', 'site_engineer']) THEN
    RAISE EXCEPTION 'Project owner, site engineer or manager required' USING errcode = '42501';
  END IF;

  -- Match every other canonical lifecycle/QC command: project first, then
  -- execution. The source invalidation trigger holds this project lock too.
  PERFORM 1 FROM public.projects
   WHERE organization_id = p_org AND id = p_project FOR UPDATE;
  IF NOT FOUND OR NOT coalesce(private.site_allowed(p_org, p_project, ARRAY['manager', 'site_engineer']), false) THEN
    RAISE EXCEPTION 'Project owner, site engineer or manager required' USING errcode = '42501';
  END IF;

  SELECT * INTO v_stage
    FROM private.construction_project_stages
   WHERE organization_id = p_org AND project_id = p_project AND id = p_stage;
  IF NOT FOUND OR v_stage.template_code <> 'SITE_PREP' THEN
    RAISE EXCEPTION 'Only the site marking and excavation stage can be completed without QC' USING errcode = '22023';
  END IF;

  SELECT * INTO v_execution
    FROM private.construction_stage_execution
   WHERE organization_id = p_org AND project_id = p_project AND stage_id = p_stage
   FOR UPDATE;
  IF v_execution.stage_id IS NULL OR v_execution.status <> 'in_progress' THEN
    RAISE EXCEPTION 'Start site preparation before completing it' USING errcode = '23514';
  END IF;

  SELECT jsonb_array_length(v_stage.activities) INTO v_total;
  SELECT count(*) INTO v_completed
    FROM private.project_stage_activity_progress x
   WHERE x.organization_id = p_org AND x.project_id = p_project AND x.stage_id = p_stage
     AND x.activity_index < v_total AND x.status = 'completed';
  IF v_completed <> v_total THEN
    RAISE EXCEPTION 'Complete all % site preparation work items first (% recorded)', v_total, v_completed
      USING errcode = '23514';
  END IF;
  SELECT count(*) INTO v_optional
    FROM private.project_stage_optional_items o
   WHERE o.organization_id = p_org AND o.project_id = p_project AND o.stage_id = p_stage
     AND NOT EXISTS (
       SELECT 1 FROM private.project_stage_activity_progress x
        WHERE x.organization_id = p_org AND x.project_id = p_project AND x.stage_id = p_stage
          AND x.activity_index = o.item_index AND x.status IN ('completed', 'skipped')
     );
  IF v_optional > 0 THEN
    RAISE EXCEPTION 'Complete or skip % owner-added site preparation work items first', v_optional
      USING errcode = '23514';
  END IF;

  SELECT count(*) INTO v_missing_checks
    FROM jsonb_array_elements_text(v_stage.inspection_topics) AS required(topic_name)
   WHERE NOT EXISTS (
     SELECT 1
       FROM private.site_checks c
       JOIN private.construction_stage_record_links l
         ON l.organization_id = c.organization_id
        AND l.project_id = c.project_id
        AND l.check_id = c.id
        AND l.record_kind = 'check'
      WHERE l.organization_id = p_org AND l.project_id = p_project AND l.stage_id = p_stage
        AND lower(trim(c.title)) = lower(trim(required.topic_name))
        AND c.status = 'passed' AND c.photo_id IS NOT NULL
   );
  IF v_missing_checks > 0 THEN
    RAISE EXCEPTION 'Complete all % site checks with evidence before finishing site preparation', v_missing_checks
      USING errcode = '23514';
  END IF;

  UPDATE private.construction_stage_execution
     SET status = 'completed', field_finished_at = now(), updated_at = now(), updated_by = auth.uid()
   WHERE organization_id = p_org AND project_id = p_project AND stage_id = p_stage;
  PERFORM private.site_log(p_org, p_project, 'construction.stage.site_preparation_completed', p_stage);
  RETURN jsonb_build_object('saved', true, 'status', 'completed');
END
$function$;

REVOKE ALL ON FUNCTION public.site_preparation_complete_command(uuid, uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.site_preparation_complete_command(uuid, uuid, uuid) TO authenticated;

-- Owner definition edits previously locked the stage before its project. A
-- concurrent start inserts an execution row with a stage foreign-key lock, so
-- align this supported writer before installing the new project-lock boundary.
do $migration$
declare definition text;needle text:=' select * into s from private.construction_project_stages';
begin
 definition=pg_get_functiondef('public.project_stage_owner_edit(uuid,uuid,uuid,integer,jsonb)'::regprocedure);
 if position(needle in definition)=0 then raise exception 'Unexpected canonical owner stage editor';end if;
 definition=replace(definition,needle,$lock$
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found or not coalesce(private.site_owner(p_org),false)
  or not coalesce(private.construction_can_manage(p_org,p_project),false)
 then raise exception 'Company owner required' using errcode='42501';end if;
 select * into s from private.construction_project_stages$lock$);
 execute definition;
end;
$migration$;

commit;
