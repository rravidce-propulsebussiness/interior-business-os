-- Retained physical planning preserves the established canonical writers.
-- Commercial acceptance, payments and estimate costs are not mutated.
begin;
create table private.operation_plan_global(id boolean primary key default true check(id),marker uuid not null default gen_random_uuid());
insert into private.operation_plan_global(id) values(true);
create table private.operation_plan_project_sources(
 organization_id uuid not null,project_id uuid not null,
 authority_generation uuid not null default gen_random_uuid(),authority_version integer not null default 1 check(authority_version>0),
 gate_generation uuid not null default gen_random_uuid(),gate_version integer not null default 1 check(gate_version>0),
 primary key(organization_id,project_id),foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade
);
insert into private.operation_plan_project_sources(organization_id,project_id) select organization_id,id from public.projects;
create table private.operation_plan_contract_sources(
 organization_id uuid not null,project_id uuid not null,contract_id uuid not null,
 generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0),
 primary key(organization_id,contract_id),foreign key(organization_id,contract_id,project_id) references public.contracts(organization_id,id,project_id) on delete cascade
);
insert into private.operation_plan_contract_sources(organization_id,project_id,contract_id) select organization_id,project_id,id from public.contracts;
create table private.operation_plan_receipts(
 organization_id uuid not null references public.organizations(id) on delete cascade,
 actor_id uuid not null references public.profiles(id),submission_id uuid not null,project_id uuid not null,
 original jsonb not null check(jsonb_typeof(original)='object'),receipt jsonb,created_at timestamptz not null default now(),completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 check((receipt is null and completed_at is null) or (receipt is not null and completed_at is not null and jsonb_typeof(receipt)='object'))
);
create index operation_plan_receipts_project on private.operation_plan_receipts(organization_id,project_id,completed_at);
do $tables$ declare tab text;begin
 foreach tab in array array['operation_plan_global','operation_plan_project_sources','operation_plan_contract_sources','operation_plan_receipts'] loop
  execute format('alter table private.%I enable row level security',tab);
  execute format('alter table private.%I force row level security',tab);
  execute format('revoke all on private.%I from public,anon,authenticated',tab);
  execute format('create policy plan_private on private.%I as restrictive for all to anon,authenticated using(false) with check(false)',tab);
 end loop;
end$tables$;
create function private.operation_plan_bump(p_org uuid,p_project uuid,p_contract uuid,p_authority boolean,p_gate boolean)
returns void language plpgsql security definer set search_path='' as $$begin
 if p_authority then update private.operation_plan_project_sources set
  authority_generation=case when authority_version=2147483647 then gen_random_uuid() else authority_generation end,
  authority_version=case when authority_version=2147483647 then 1 else authority_version+1 end where organization_id=p_org and project_id=p_project;
 end if;
 if p_gate then update private.operation_plan_project_sources set
  gate_generation=case when gate_version=2147483647 then gen_random_uuid() else gate_generation end,
  gate_version=case when gate_version=2147483647 then 1 else gate_version+1 end where organization_id=p_org and project_id=p_project;
 end if;
 if p_contract is not null then update private.operation_plan_contract_sources set
  generation=case when version=2147483647 then gen_random_uuid() else generation end,
  version=case when version=2147483647 then 1 else version+1 end where organization_id=p_org and contract_id=p_contract;
 end if;
end$$;
create function private.operation_plan_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare before_row jsonb;after_row jsonb;r jsonb;org uuid;project uuid;contract uuid;plan uuid;entry record;
begin
 if tg_op<>'INSERT' then before_row=to_jsonb(old);end if;
 if tg_op<>'DELETE' then after_row=to_jsonb(new);end if;
 if tg_table_name='projects' and tg_op='INSERT' then
  insert into private.operation_plan_project_sources(organization_id,project_id) values(new.organization_id,new.id);
 elsif tg_table_name='contracts' and tg_op='INSERT' then
  insert into private.operation_plan_contract_sources(organization_id,project_id,contract_id) values(new.organization_id,new.project_id,new.id);
  perform private.operation_plan_bump(new.organization_id,new.project_id,null,false,true);
 elsif not(tg_op='DELETE' and tg_table_name='projects') then
  for r in select distinct x from unnest(array[before_row,after_row]) x where x is not null order by x loop
   org=(r->>'organization_id')::uuid;project=(r->>'project_id')::uuid;contract=null;plan=null;
   if tg_table_name='projects' then
    project=(r->>'id')::uuid;
    if (before_row->'name',before_row->'code',before_row->'project_type',before_row->'site_address',before_row->'assigned_user_id',before_row->'customer_id')
      is distinct from (after_row->'name',after_row->'code',after_row->'project_type',after_row->'site_address',after_row->'assigned_user_id',after_row->'customer_id')
     then perform private.operation_plan_bump(org,project,null,true,false);end if;
   elsif tg_table_name='project_execution_members' then perform private.operation_plan_bump(org,project,null,true,false);
   elsif tg_table_name in ('project_snags','project_inspections','project_agreement_events','project_advance_requirements','payments') then perform private.operation_plan_bump(org,project,null,false,true);
   elsif tg_table_name='payment_schedules' then
    select c.project_id into project from public.contracts c where c.organization_id=org and c.id=(r->>'contract_id')::uuid;
    perform private.operation_plan_bump(org,project,null,false,true);
   elsif tg_table_name in ('contracts','execution_estimates','execution_estimate_revisions','change_orders') then
    contract=(r->>case when tg_table_name='contracts' then 'id' else 'contract_id' end)::uuid;
    if project is null then select c.project_id into project from public.contracts c where c.organization_id=org and c.id=contract;end if;
    perform private.operation_plan_bump(org,project,contract,false,tg_table_name in ('contracts','change_orders'));
   elsif tg_table_name='change_order_items' then
    select p.project_id,c.contract_id into project,contract from public.change_orders c join public.contracts p on p.organization_id=c.organization_id and p.id=c.contract_id
     where c.organization_id=org and c.id=(r->>'change_order_id')::uuid;
    perform private.operation_plan_bump(org,project,contract,false,true);
   elsif tg_table_name='quotation_items' then
    for entry in select c.id,c.project_id from public.contracts c where c.organization_id=org and c.revision_id=(r->>'revision_id')::uuid order by c.id loop
     perform private.operation_plan_bump(org,entry.project_id,entry.id,false,true);
    end loop;
   else
    if tg_table_name='execution_plans' then plan=(r->>'id')::uuid;contract=(r->>'contract_id')::uuid;
    elsif tg_table_name='task_dependencies' then select t.plan_id into plan from public.project_tasks t where t.organization_id=org and t.id=(r->>'task_id')::uuid;
    else plan=(r->>'plan_id')::uuid;end if;
    if contract is null then select p.contract_id,p.project_id into contract,project from public.execution_plans p where p.organization_id=org and p.id=plan;end if;
    perform private.operation_plan_bump(org,project,contract,false,tg_table_name in ('project_tasks','handover_records'));
   end if;
  end loop;
 end if;
 if tg_op='DELETE' then return old;else return new;end if;
end$$;
create function private.operation_plan_global_changed() returns trigger language plpgsql security definer set search_path='' as $$begin
 perform 1 from private.company_settings_global where id for update;
 update private.operation_plan_global set marker=gen_random_uuid() where id;
 if tg_level='STATEMENT' then return null;elsif tg_op='DELETE' then return old;else return new;end if;
end$$;
create function private.operation_plan_insert_lock() returns trigger language plpgsql security definer set search_path='' as $$begin
 -- BEFORE INSERT runs before uniqueness/FK checks. An old insertion must not
 -- reserve a plan/revision key and then wait for our organization or epoch.
 perform 1 from public.organizations where id=new.organization_id for update;
 return new;
end$$;

do $dependencies$ declare tab text;begin
 foreach tab in array array['projects','project_execution_members','contracts','execution_estimates','execution_estimate_revisions',
  'execution_plans','execution_plan_revisions','work_packages','project_milestones','project_tasks','task_dependencies',
  'project_snags','project_inspections','handover_records','payment_schedules','payments','change_orders','change_order_items','quotation_items'] loop
  execute format('create trigger operation_plan_insert_lock before insert on public.%I for each row execute function private.operation_plan_insert_lock()',tab);
  execute format('create trigger operation_plan_changed after insert or update or delete on public.%I for each row execute function private.operation_plan_changed()',tab);
  execute format('create trigger operation_plan_truncated before truncate on public.%I for each statement execute function private.operation_plan_global_changed()',tab);
 end loop;
end$dependencies$;
create trigger operation_plan_changed after insert or update or delete on private.project_agreement_events
 for each row execute function private.operation_plan_changed();
create trigger operation_plan_insert_lock before insert on private.project_agreement_events
 for each row execute function private.operation_plan_insert_lock();
create trigger operation_plan_truncated before truncate on private.project_agreement_events
 for each statement execute function private.operation_plan_global_changed();
create trigger operation_plan_changed after insert or update or delete on private.project_advance_requirements
 for each row execute function private.operation_plan_changed();
create trigger operation_plan_insert_lock before insert on private.project_advance_requirements
 for each row execute function private.operation_plan_insert_lock();
create trigger operation_plan_truncated before truncate on private.project_advance_requirements
 for each statement execute function private.operation_plan_global_changed();
create trigger operation_plan_profile_name after update of full_name on public.profiles
 for each row when(old.full_name is distinct from new.full_name) execute function private.operation_plan_global_changed();
create trigger operation_plan_profile_removed after delete on public.profiles
 for each row execute function private.operation_plan_global_changed();
create trigger operation_plan_profile_truncated before truncate on public.profiles
 for each statement execute function private.operation_plan_global_changed();
create trigger operation_plan_units before insert or update or delete or truncate on public.units
 for each statement execute function private.operation_plan_global_changed();
create trigger operation_plan_receipts_reset before truncate on private.operation_plan_receipts
 for each statement execute function private.operation_plan_global_changed();
create function private.operation_plan_receipt_immutable() returns trigger language plpgsql security definer set search_path='' as $$begin
 if tg_op='DELETE' then
  if exists(select 1 from public.projects where organization_id=old.organization_id and id=old.project_id)
   then raise exception 'The original execution plan receipt is retained' using errcode='40001';end if;
  return old;
 end if;
 if old.receipt is not null or new.receipt is null or new.completed_at is null
  or to_jsonb(new)-array['receipt','completed_at'] is distinct from to_jsonb(old)-array['receipt','completed_at']
 then raise exception 'The original execution plan receipt is immutable' using errcode='40001';end if;
 return new;
end$$;
create trigger operation_plan_receipt_immutable before update or delete on private.operation_plan_receipts
 for each row execute function private.operation_plan_receipt_immutable();
create function private.operation_plan_scope(p_org uuid,p_project uuid) returns void language plpgsql stable security definer set search_path='' as $$begin
 if auth.uid() is null or p_project is null or not coalesce(private.ops_access(p_org,'execution.view',p_project),false)
 then raise exception 'Execution plan project unavailable' using errcode='42501';end if;
end$$;
create function private.operation_plan_base(p_org uuid,p_project uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_array(e.authority_generation,e.authority_version,cs.source,cs.version,cg.marker,pg.marker,auth.uid(),
  jsonb_build_array(p.name,p.code,p.project_type,p.site_address,p.assigned_user_id,p.customer_id),
  private.ops_access(p_org,'execution.manage',p_project),private.ops_access(p_org,'execution.approve',p_project))
 from private.operation_plan_project_sources e
 join public.projects p on p.organization_id=e.organization_id and p.id=e.project_id
 join private.company_settings_sources cs on cs.organization_id=e.organization_id and cs.section='company'
 cross join private.company_settings_global cg cross join private.operation_plan_global pg
 where e.organization_id=p_org and e.project_id=p_project and cg.id and pg.id;
$$;
create function private.operation_plan_revision(p_revision public.execution_plan_revisions) returns jsonb language sql immutable set search_path='' as $$
 select case when p_revision.id is null or p_revision.revision_number<1 or p_revision.version<1
  or p_revision.scope_fingerprint!~'^[0-9a-f]{32}$' or private.project_stage_field_utf16(p_revision.notes)>20000
  or (p_revision.status in ('approved','superseded') and (p_revision.approved_at is null or p_revision.approved_by is null))
  or (p_revision.status in ('draft','cancelled') and (p_revision.approved_at is not null or p_revision.approved_by is not null))
 then null else jsonb_build_object('id',p_revision.id,'number',p_revision.revision_number,
  'version',p_revision.version,'status',p_revision.status,'estimateRevisionId',p_revision.estimate_revision_id,'scopeFingerprint',p_revision.scope_fingerprint,
  'notes',p_revision.notes,'approvedAt',p_revision.approved_at,'approvedBy',p_revision.approved_by) end;
$$;
-- Check counts and bytes before the canonical aggregator can allocate an
-- unbounded snapshot. A complete review is either admitted or unavailable.
create function private.operation_plan_snapshot(p_org uuid,p_project uuid,p_plan uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare total bigint=1024;n bigint;b bigint;value jsonb;
begin
 select octet_length(to_jsonb(p)::text) into b from public.execution_plans p where organization_id=p_org and project_id=p_project and id=p_plan;
 if b is null then return null;end if;total=total+b;
 select count(*),coalesce(sum(octet_length(to_jsonb(w)::text)+2),0) into n,b from public.work_packages w where organization_id=p_org and plan_id=p_plan;
 if n>500 then return null;end if;total=total+b;
 select count(*),coalesce(sum(octet_length(to_jsonb(m)::text)+2),0) into n,b from public.project_milestones m where organization_id=p_org and plan_id=p_plan;
 if n>500 then return null;end if;total=total+b;
 select count(*),coalesce(sum(octet_length(to_jsonb(t)::text)+2),0) into n,b from public.project_tasks t where organization_id=p_org and plan_id=p_plan;
 if n>500 then return null;end if;total=total+b;
 select count(*),coalesce(sum(octet_length(to_jsonb(d)::text)+2),0) into n,b from public.task_dependencies d join public.project_tasks t on t.id=d.task_id
  where t.organization_id=p_org and t.plan_id=p_plan;
 if n>500 or total+b>2097152 then return null;end if;
 value=private.ops_plan_snapshot(p_plan);
 if octet_length(value::text)>2097152 then return null;end if;
 return value;
end$$;
create function private.operation_plan_row_valid(p_value jsonb,p_kind text) returns boolean language plpgsql immutable security definer set search_path='' as $$
declare key text;v text;keys text[];stamp timestamptz;pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
 if jsonb_typeof(p_value->'version') is distinct from 'number' or (p_value->>'version')!~'^[1-9][0-9]{0,9}$'
  or (p_value->>'version')::bigint>2147483647 then return false;end if;
 keys=array['id','organization_id','project_id'];
 if p_kind='plan' then keys=array_append(keys,'contract_id');elsif p_kind='dependencies' then keys=keys||array['task_id','predecessor_id'];else keys=array_append(keys,'plan_id');end if;
 foreach key in array keys loop
  if jsonb_typeof(p_value->key) is distinct from 'string' or (p_value->>key)!~pattern then return false;end if;
 end loop;
 keys=array['created_by'];
 if p_kind='plan' then keys=array_append(keys,'manager_id');elsif p_kind='work_packages' then keys=keys||array['area_id','scope_id','source_id'];
 elsif p_kind='milestones' then keys=array_append(keys,'owner_id');elsif p_kind='tasks' then keys=keys||array['area_id','work_package_id','milestone_id','assigned_to','blocked_by'];end if;
 foreach key in array keys loop
  if p_value->key<>'null'::jsonb and (jsonb_typeof(p_value->key) is distinct from 'string' or (p_value->>key)!~pattern) then return false;end if;
 end loop;
 keys=array['created_at','updated_at'];if p_kind='tasks' then keys=array_append(keys,'blocked_at');end if;
 foreach key in array keys loop
  if key='blocked_at' and p_value->key='null'::jsonb then continue;end if;v=p_value->>key;
  if jsonb_typeof(p_value->key) is distinct from 'string' or v!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$' or left(v,4)='0000' then return false;end if;
  perform private.operation_plan_date(left(v,10));stamp=v::timestamptz;if not isfinite(stamp) then return false;end if;
 end loop;
 if p_kind in ('plan','milestones','tasks') then
  foreach key in array array['planned_start','planned_end','actual_start','actual_end'] loop
   if p_value->key='null'::jsonb then continue;end if;
   if jsonb_typeof(p_value->key) is distinct from 'string' or p_value->>key='' then return false;end if;
   perform private.operation_plan_date(p_value->>key);
  end loop;
 end if;
 keys=case p_kind when 'plan' then array['notes'] when 'work_packages' then array['notes'] when 'milestones' then array['description','notes'] when 'tasks' then array['description','notes','block_reason'] else '{}'::text[] end;
 foreach key in array keys loop if jsonb_typeof(p_value->key) is distinct from 'string' or private.project_stage_field_utf16(p_value->>key)>20000 then return false;end if;end loop;
 key=case p_kind when 'plan' then 'plan_number' when 'work_packages' then 'name' when 'milestones' then 'name' when 'tasks' then 'title' else null end;
 if key is not null and (jsonb_typeof(p_value->key) is distinct from 'string' or private.project_stage_field_utf16(p_value->>key) not between 1 and 400) then return false;end if;
 if p_kind='plan' and (jsonb_typeof(p_value->'status') is distinct from 'string' or p_value->>'status' not in ('not_started','planning','in_progress','on_hold','punch_list','ready_for_handover','handed_over','completed','cancelled')) then return false;end if;
 if p_kind='work_packages' and (jsonb_typeof(p_value->'source_type') is distinct from 'string' or jsonb_typeof(p_value->'scope_state') is distinct from 'string' or p_value->>'source_type' not in ('manual','quotation','change_order') or p_value->>'scope_state' not in ('not_estimated','estimated','procurement_required','procurement_ready','in_execution','completed','removed_pending_confirmation','no_longer_required')) then return false;end if;
 if p_kind='milestones' and (jsonb_typeof(p_value->'status') is distinct from 'string' or p_value->>'status' not in ('not_started','in_progress','blocked','completed','cancelled') or jsonb_typeof(p_value->'sequence') is distinct from 'number' or (p_value->>'sequence')!~'^-?[0-9]+$') then return false;end if;
 if p_kind='tasks' and (jsonb_typeof(p_value->'status') is distinct from 'string' or jsonb_typeof(p_value->'priority') is distinct from 'string' or p_value->>'status' not in ('todo','in_progress','blocked','done','cancelled') or p_value->>'priority' not in ('low','normal','high','urgent')) then return false;end if;
 keys='{}';if p_kind in ('work_packages','tasks') then keys=array_append(keys,'weight');end if;if p_kind in ('milestones','tasks') then keys=array_append(keys,'completion_percentage');end if;
 foreach key in array keys loop
  v=p_value->>key;
  if jsonb_typeof(p_value->key) is distinct from 'string' or length(v)>64 or v!~'^[0-9]+(\.[0-9]{1,6})?$' or (key='weight' and v::numeric<=0) or (key='completion_percentage' and v::numeric>100) then return false;end if;
 end loop;
 return true;
exception when data_exception then return false;
end$$;
create function private.operation_plan_snapshot_valid(p_value jsonb,p_org uuid,p_project uuid,p_plan uuid) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare item jsonb;entry record;keys text[];seen uuid[];tasks uuid[];packages uuid[];milestones uuid[];identity uuid;
begin
 if jsonb_typeof(p_value) is distinct from 'object' or not(p_value ?& array['plan','work_packages','milestones','tasks','dependencies'])
  or p_value-array['plan','work_packages','milestones','tasks','dependencies']<>'{}' or octet_length(p_value::text)>2097152
  or jsonb_typeof(p_value->'plan') is distinct from 'object' or p_value->'plan'->>'id' is distinct from p_plan::text
  then return false;end if;
 for entry in select * from (values ('plan','execution_plans'),('work_packages','work_packages'),('milestones','project_milestones'),('tasks','project_tasks'),('dependencies','task_dependencies')) x(k,t) loop
  select array_agg(attname::text order by attnum) into keys from pg_attribute where attrelid=('public.'||entry.t)::regclass and attnum>0 and not attisdropped;
  if entry.k<>'plan' and (jsonb_typeof(p_value->entry.k) is distinct from 'array' or jsonb_array_length(p_value->entry.k)>500) then return false;end if;
  seen='{}';
  for item in select jsonb_array_elements(case when entry.k='plan' then jsonb_build_array(p_value->entry.k) else p_value->entry.k end) loop
   if jsonb_typeof(item) is distinct from 'object' or not(item ?& keys) or item-keys<>'{}'
    or item->>'organization_id' is distinct from p_org::text or item->>'project_id' is distinct from p_project::text or not private.operation_plan_row_valid(item,entry.k)
    then return false;end if;
   identity=(item->>'id')::uuid;
   if identity is null or identity=any(seen) then return false;end if;seen=array_append(seen,identity);
   if entry.k not in ('plan','dependencies') and item->>'plan_id' is distinct from p_plan::text then return false;end if;
  end loop;
  if entry.k='tasks' then tasks=seen;elsif entry.k='work_packages' then packages=seen;elsif entry.k='milestones' then milestones=seen;end if;
 end loop;
 for item in select jsonb_array_elements(p_value->'tasks') loop
  if item->>'work_package_id' is not null and not((item->>'work_package_id')::uuid=any(packages))
   or item->>'milestone_id' is not null and not((item->>'milestone_id')::uuid=any(milestones)) then return false;end if;
 end loop;
 for item in select jsonb_array_elements(p_value->'dependencies') loop
  if not((item->>'task_id')::uuid=any(tasks)) or not((item->>'predecessor_id')::uuid=any(tasks))
   or item->>'task_id'=item->>'predecessor_id' then return false;end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(p_value->'dependencies') x group by x->>'task_id',x->>'predecessor_id' having count(*)>1) then return false;end if;
 return true;
exception when invalid_text_representation then return false;
end$$;
create function private.operation_plan_scope_capacity(p_org uuid,p_contract uuid) returns boolean language sql stable security definer set search_path='' as $$
 select count(*)<=5000 and coalesce(sum(bytes),0)<=2097152 from (
  select octet_length(to_jsonb(i)::text)+1024 bytes from public.quotation_items i join public.contracts c on c.revision_id=i.revision_id
   where c.organization_id=p_org and c.id=p_contract
  union all
  select octet_length(to_jsonb(i)::text)+1024 from public.change_order_items i join public.change_orders c on c.id=i.change_order_id
   where c.organization_id=p_org and c.contract_id=p_contract and c.status='approved'
 ) bounded;
$$;
create function private.operation_plan_source(p_org uuid,p_project uuid,p_contract uuid,p_plan uuid,p_revision uuid,p_base jsonb,p_managers jsonb,p_readiness jsonb,p_review jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c public.contracts;p public.execution_plans;r public.execution_plan_revisions;d public.execution_plan_revisions;a public.execution_plan_revisions;
 root public.execution_estimates;e public.execution_estimate_revisions;epoch private.operation_plan_contract_sources;gates private.operation_plan_project_sources;
 contract jsonb;estimate jsonb;draft jsonb;approved jsonb;revision jsonb;saved jsonb;actions jsonb='[]';statuses jsonb='[]';blockers jsonb='[]';target jsonb;detail jsonb;
 fp text;next_number bigint;can_manage boolean;can_approve boolean;agreement boolean;handover boolean=false;open_plan boolean;kind text;
begin
 select * into c from public.contracts where organization_id=p_org and project_id=p_project and id=p_contract;
 select * into epoch from private.operation_plan_contract_sources where organization_id=p_org and project_id=p_project and contract_id=p_contract;
 select * into gates from private.operation_plan_project_sources where organization_id=p_org and project_id=p_project;
 if c.id is null or epoch.contract_id is null or gates.project_id is null or private.project_stage_field_utf16(c.contract_number) not between 1 and 400 then return null;end if;
 contract=jsonb_build_object('id',c.id,'number',c.contract_number,'status',c.status,'version',c.version,'acceptedAt',c.accepted_at);
 select * into root from public.execution_estimates where organization_id=p_org and contract_id=p_contract;
 if root.current_approved_revision_id is not null then
  select * into e from public.execution_estimate_revisions where organization_id=p_org and project_id=p_project and contract_id=p_contract and estimate_id=root.id and id=root.current_approved_revision_id;
  if e.id is null or e.status<>'approved' or e.scope_fingerprint!~'^[0-9a-f]{32}$'
   or private.project_stage_field_utf16(root.estimate_number) not between 1 and 400 then return null;end if;
  if not private.operation_plan_scope_capacity(p_org,p_contract) then return null;end if;
  fp=md5(private.execution_scope(p_contract)::text);
  estimate=jsonb_build_object('id',e.id,'rootId',root.id,'number',root.estimate_number,'revisionNumber',e.revision_number,'version',e.version,'status',e.status,
   'scopeFingerprint',e.scope_fingerprint,'currentScopeFingerprint',fp,'matchesCurrentScope',e.scope_fingerprint=fp,'approvedAt',e.approved_at,'approvedBy',e.approved_by);
 end if;
 can_manage=private.ops_access(p_org,'execution.manage',p_project);can_approve=private.ops_access(p_org,'execution.approve',p_project);
 agreement=private.project_agreement_authorized(p_org,p_project);
 if p_plan is null then
  kind='creation';next_number=1;
  if exists(select 1 from public.execution_plans where contract_id=p_contract) then return null;end if;
  if can_manage and c.status not in ('closed','cancelled') and e.id is not null and e.scope_fingerprint=fp then actions='["plan_create"]';end if;
  detail=jsonb_build_array('creation',contract,estimate,p_managers,actions);
 else
  select * into p from public.execution_plans where organization_id=p_org and project_id=p_project and contract_id=p_contract and id=p_plan;
  if p.id is null or not private.operation_plan_snapshot_valid(p_review,p_org,p_project,p_plan) or p_review->'plan' is distinct from to_jsonb(p) then return null;end if;
  if (select count(*) from public.execution_plan_revisions where organization_id=p_org and plan_id=p.id and status='draft')>1
   or (select count(*) from public.execution_plan_revisions where organization_id=p_org and plan_id=p.id and status='approved')>1 then return null;end if;
  select * into d from public.execution_plan_revisions where organization_id=p_org and project_id=p_project and plan_id=p.id and status='draft';
  select * into a from public.execution_plan_revisions where organization_id=p_org and project_id=p_project and plan_id=p.id and status='approved';
  draft=private.operation_plan_revision(d);approved=private.operation_plan_revision(a);
  if (d.id is not null and draft is null) or (a.id is not null and approved is null) then return null;end if;
  select coalesce(max(revision_number),0)::bigint+1 into next_number from public.execution_plan_revisions where organization_id=p_org and plan_id=p.id;
  if next_number>2147483647 then next_number=null;end if;
  handover=exists(select 1 from public.handover_records where organization_id=p_org and plan_id=p.id and status='approved');
  open_plan=p.status not in ('completed','cancelled','handed_over');
  if p_revision is null then
   kind='plan';
   if can_manage and p.version<=2147483646 then
    if open_plan and d.id is null and next_number is not null and e.id is not null and e.scope_fingerprint=fp then actions=actions||'"plan_revise"'::jsonb;end if;
    statuses=case p.status when 'not_started' then '["planning","in_progress","cancelled"]'::jsonb when 'planning' then '["in_progress","cancelled"]'::jsonb
     when 'in_progress' then '["on_hold","punch_list","cancelled"]'::jsonb when 'on_hold' then '["in_progress","cancelled"]'::jsonb
     when 'punch_list' then '["in_progress","ready_for_handover"]'::jsonb when 'ready_for_handover' then '["punch_list"]'::jsonb
     when 'handed_over' then '["completed"]'::jsonb else '[]'::jsonb end;
    if a.id is null or not agreement then statuses=statuses-'in_progress';end if;
    if not(p_readiness->>'ready')::boolean then statuses=statuses-'ready_for_handover'-'completed';end if;
    if not handover then statuses=statuses-'completed';end if;
    if jsonb_array_length(statuses)>0 then actions=actions||'"plan_status"'::jsonb;end if;
   end if;
   detail=jsonb_build_array('plan',contract,estimate,p_review,draft,approved,next_number,gates.gate_generation,gates.gate_version,p_readiness,agreement,handover,statuses,actions);
  else
   kind='revision';
   select * into r from public.execution_plan_revisions where organization_id=p_org and project_id=p_project and plan_id=p.id and id=p_revision;
   if r.id is null then return null;end if;revision=private.operation_plan_revision(r);if revision is null then return null;end if;
   if r.status in ('approved','superseded') then
    saved=r.snapshot;
    if not private.operation_plan_snapshot_valid(saved,p_org,p_project,p.id) or saved->'plan'->>'contract_id' is distinct from c.id::text then return null;end if;
   elsif r.snapshot is not null then return null;end if;
   if r.status='draft' and r.version<=2147483646 and e.id is not null and e.scope_fingerprint=fp then
    if can_manage and open_plan then actions=actions||'"plan_refresh"'::jsonb;end if;
    if can_approve and r.estimate_revision_id=e.id and jsonb_array_length(p_review->'tasks')>0 then actions=actions||'"plan_approve"'::jsonb;end if;
   end if;
   detail=jsonb_build_array('revision',contract,estimate,p_review,revision,saved,draft,approved,next_number,actions);
  end if;
 end if;
 if jsonb_array_length(actions)=0 then blockers='["The current permission, plan state, approved estimate or physical readiness does not allow this action."]';end if;
 target=jsonb_build_object('contractId',c.id,'planId',p.id,'revisionId',r.id,'planVersion',coalesce(p.version,0),'revisionVersion',coalesce(r.version,0),
  'context',epoch.generation::text||':'||md5(jsonb_build_array(p_base,epoch.version,detail)::text));
 return jsonb_build_object('kind',kind,'target',target,'contract',contract,'plan',case when p.id is null then null else to_jsonb(p) end,'revision',revision,
  'estimate',estimate,'review',p_review,'savedSnapshot',saved,'draftRevision',draft,'approvedRevision',approved,'nextRevisionNumber',next_number,
  'readiness',p_readiness,'agreementAuthorized',agreement,'hasApprovedHandover',handover,
  'datePolicy',jsonb_build_object('blankCreateDateBehavior','leave_unset','minimum','0001-01-01','maximum','9999-12-31'),
  'allowedStatuses',statuses,'actions',actions,'blockers',blockers);
end$$;
create function public.operation_plan_context(p_org uuid,p_project uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb;readiness jsonb;managers jsonb='[]';creations jsonb='[]';sources jsonb='[]';source jsonb;review jsonb;result jsonb;
 entry record;revision record;problem text;used_bytes bigint=2048;row_bytes bigint;can_manage boolean;
begin
 perform private.operation_plan_scope(p_org,p_project);
 base=private.operation_plan_base(p_org,p_project);
 if base is null then raise exception 'Current execution plan authority unavailable' using errcode='40001';end if;
 readiness=private.ops_readiness(p_org,p_project);can_manage=private.ops_access(p_org,'execution.manage',p_project);
 if (select count(*) from (select 1 from public.contracts c where c.organization_id=p_org and c.project_id=p_project
    and not exists(select 1 from public.execution_plans p where p.contract_id=c.id) limit 251) x)>250
  or (select count(*) from (select 1 from public.execution_plans p where organization_id=p_org and project_id=p_project
    union all select 1 from public.execution_plan_revisions r where organization_id=p_org and project_id=p_project limit 501) x)>500
 then problem='The complete contract or execution plan inventory exceeds its review capacity.';end if;
 if problem is null and can_manage then
  for entry in select m.user_id id,coalesce(nullif(btrim(p.full_name),''),m.user_id::text) label from public.organization_memberships m join public.profiles p on p.id=m.user_id
   where m.organization_id=p_org and m.status='active' and p.status='active' and m.branch_id is null
   and exists(select 1 from public.membership_roles mr join public.role_permissions rp on rp.role_id=mr.role_id and rp.organization_id=p_org join public.permissions g on g.id=rp.permission_id
    where mr.membership_id=m.id and mr.branch_id is null and g.key='execution.view')
   and (exists(select 1 from public.project_execution_members pm where pm.organization_id=p_org and pm.project_id=p_project and pm.user_id=m.user_id and pm.active)
    or exists(select 1 from public.projects pr where pr.organization_id=p_org and pr.id=p_project and pr.assigned_user_id=m.user_id)
    or exists(select 1 from public.membership_roles mr join public.role_permissions rp on rp.role_id=mr.role_id and rp.organization_id=p_org join public.permissions g on g.id=rp.permission_id
     where mr.membership_id=m.id and mr.branch_id is null and g.key='execution.view_all')) order by m.user_id limit 251 loop
   if jsonb_array_length(managers)>=250 or private.project_stage_field_utf16(entry.label) not between 1 and 400 then problem='The complete current plan manager inventory is unavailable.';exit;end if;
   source=jsonb_build_object('id',entry.id,'label',entry.label);row_bytes=octet_length(source::text)+2;
   if used_bytes+row_bytes>1048576 then problem='The complete execution plan review exceeds one MiB.';exit;end if;
   used_bytes=used_bytes+row_bytes;managers=managers||jsonb_build_array(source);
  end loop;
 end if;
 if problem is null then
  for entry in select c.id from public.contracts c where c.organization_id=p_org and c.project_id=p_project
   and not exists(select 1 from public.execution_plans p where p.contract_id=c.id) order by c.id loop
   source=private.operation_plan_source(p_org,p_project,entry.id,null,null,base,managers,readiness,null);
   if source is null then problem='A complete contract and current estimate source could not be confirmed.';exit;end if;
   row_bytes=octet_length(source::text)+2;
   if used_bytes+row_bytes>1048576 then problem='The complete execution plan review exceeds one MiB.';exit;end if;
   used_bytes=used_bytes+row_bytes;creations=creations||jsonb_build_array(source);
  end loop;
 end if;
 if problem is null then
  for entry in select id,contract_id from public.execution_plans where organization_id=p_org and project_id=p_project order by id loop
   review=private.operation_plan_snapshot(p_org,p_project,entry.id);
   if review is null then problem='A complete task, milestone, package and dependency review exceeds its capacity.';exit;end if;
   source=private.operation_plan_source(p_org,p_project,entry.contract_id,entry.id,null,base,managers,readiness,review);
   if source is null then problem='The complete current physical execution plan could not be confirmed.';exit;end if;
   row_bytes=octet_length(source::text)+2;
   if used_bytes+row_bytes>1048576 then problem='The complete execution plan review exceeds one MiB.';exit;end if;
   used_bytes=used_bytes+row_bytes;sources=sources||jsonb_build_array(source);
   for revision in select id from public.execution_plan_revisions where organization_id=p_org and project_id=p_project and plan_id=entry.id order by id loop
    source=private.operation_plan_source(p_org,p_project,entry.contract_id,entry.id,revision.id,base,managers,readiness,review);
    if source is null then problem='A complete current or originally approved execution plan snapshot could not be confirmed.';exit;end if;
    row_bytes=octet_length(source::text)+2;
    if used_bytes+row_bytes>1048576 then problem='The complete execution plan review exceeds one MiB.';exit;end if;
    used_bytes=used_bytes+row_bytes;sources=sources||jsonb_build_array(source);
   end loop;
   if problem is not null then exit;end if;
  end loop;
 end if;
 if problem is null then
  result=jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',true,
   'can_submit',exists(select 1 from jsonb_array_elements(creations||sources) x where jsonb_array_length(x->'actions')>0),
   'creations',creations,'sources',sources,'managers',managers,'readiness',readiness,'reason',null);
  if octet_length(result::text)<=1048576 then return result;end if;
  problem='The complete execution plan review exceeds one MiB.';
 end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,
  'creations','[]'::jsonb,'sources','[]'::jsonb,'managers','[]'::jsonb,'readiness',null,'reason',problem);
end$$;
-- Recovery checks immutable shape only. Today's semantic eligibility cannot
-- erase the original values or turn a previous canonical no-op into proof.
create function private.operation_plan_original(p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare key text;fields text[];pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
 if p_project is null or p_submission is null or p_operation is null or p_operation not in ('plan_create','plan_revise','plan_refresh','plan_approve','plan_status')
  or jsonb_typeof(p_target) is distinct from 'object' or jsonb_typeof(p_values) is distinct from 'object'
  or not(p_target ?& array['contractId','planId','revisionId','planVersion','revisionVersion','context'])
  or p_target-array['contractId','planId','revisionId','planVersion','revisionVersion','context']<>'{}'
  or jsonb_typeof(p_target->'contractId') is distinct from 'string' or (p_target->>'contractId')!~pattern
  or jsonb_typeof(p_target->'context') is distinct from 'string'
  or (p_target->>'context')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$'
 then raise exception 'Invalid original execution plan' using errcode='22023';end if;
 foreach key in array array['planVersion','revisionVersion'] loop
  if jsonb_typeof(p_target->key) is distinct from 'number' or (p_target->>key)!~'^(0|[1-9][0-9]{0,9})$'
   or (p_target->>key)::bigint>2147483647 then raise exception 'Invalid original execution plan version' using errcode='22023';end if;
 end loop;
 if p_operation='plan_create' then
  if p_target->'planId'<>'null'::jsonb or p_target->'revisionId'<>'null'::jsonb or p_target->>'planVersion'<>'0' or p_target->>'revisionVersion'<>'0'
  then raise exception 'Creation requires its exact unoccupied contract source' using errcode='22023';end if;
  fields=array['contract_id','manager_id','planned_start','planned_end','notes'];
 else
  if jsonb_typeof(p_target->'planId') is distinct from 'string' or (p_target->>'planId')!~pattern or p_target->>'planVersion'='0'
  then raise exception 'An exact current plan source is required' using errcode='22023';end if;
  if p_operation in ('plan_refresh','plan_approve') then
   if jsonb_typeof(p_target->'revisionId') is distinct from 'string' or (p_target->>'revisionId')!~pattern or p_target->>'revisionVersion'='0'
   then raise exception 'An exact current plan revision source is required' using errcode='22023';end if;
   fields='{}';
  else
   if p_target->'revisionId'<>'null'::jsonb or p_target->>'revisionVersion'<>'0' then raise exception 'A plan action cannot borrow a revision identity' using errcode='22023';end if;
   fields=case p_operation when 'plan_revise' then array['notes'] else array['status','reason'] end;
  end if;
 end if;
 if not(p_values ?& fields) or p_values-fields<>'{}' then raise exception 'Invalid original execution plan fields' using errcode='22023';end if;
 foreach key in array fields loop
  if jsonb_typeof(p_values->key) is distinct from 'string' or private.project_stage_field_utf16(p_values->>key)>
   (case when key in ('notes','reason') then 16000 else 128 end) then raise exception 'Invalid raw execution plan text' using errcode='22023';end if;
 end loop;
 return jsonb_build_object('operation',p_operation,'projectId',p_project,'target',p_target,'values',p_values,'submissionId',p_submission);
end$$;
create function public.operation_plan_receipt_read(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare original jsonb;stored private.operation_plan_receipts;
begin
 original=private.operation_plan_original(p_project,p_operation,p_target,p_values,p_submission);
 perform private.operation_plan_scope(p_org,p_project);
 select * into stored from private.operation_plan_receipts where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id<>p_project or stored.original is distinct from original then raise exception 'The original execution plan changed' using errcode='40001';end if;
 if stored.receipt is null then raise exception 'The original execution plan is not yet confirmed' using errcode='40001';end if;
 return stored.receipt;
end$$;
create function private.operation_plan_date(p_value text) returns date language plpgsql immutable set search_path='' as $$declare d date;begin
 if p_value='' then return null;end if;
 if p_value is null or p_value!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(p_value,4)='0000'
  then raise exception 'Use a complete ISO plan date or leave it unset' using errcode='22023';end if;
 d=p_value::date;
 if not isfinite(d) or d<date '0001-01-01' or d>date '9999-12-31' then raise exception 'Invalid plan date' using errcode='22023';end if;
 return d;
end$$;
create function public.operation_plan_commit(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare original jsonb;v_receipt jsonb;context jsonb;source jsonb;canonical jsonb;before_revisions jsonb;after_revisions jsonb;before_others jsonb;after_others jsonb;
 p_before public.execution_plans;p_after public.execution_plans;r_before public.execution_plan_revisions;r_after public.execution_plan_revisions;
 approved_before public.execution_plan_revisions;approved_after public.execution_plan_revisions;contract public.contracts;
 saved_id uuid;actor uuid=auth.uid();manager uuid;key text;expected_start date;expected_end date;superseded jsonb;result jsonb;
 pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
 original=private.operation_plan_original(p_project,p_operation,p_target,p_values,p_submission);
 v_receipt=public.operation_plan_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);
 if v_receipt is not null then return v_receipt;end if;
 perform 1 from private.company_settings_global where id for share;
 if not found then raise exception 'Current company authority unavailable' using errcode='40001';end if;
 perform 1 from private.operation_plan_global where id for share;
 if not found then raise exception 'Current execution plan authority unavailable' using errcode='40001';end if;
 perform 1 from public.organizations where id=p_org for update;
 if not found then raise exception 'Execution plan company unavailable' using errcode='42501';end if;
 v_receipt=public.operation_plan_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);
 if v_receipt is not null then return v_receipt;end if;
 -- Canonical writers own the organization first. Older direct row writers
 -- can start inversely; never wait on their row or epoch while holding it.
 begin
  perform 1 from public.projects where organization_id=p_org and id=p_project for update nowait;
  if not found then raise exception 'Execution plan project unavailable' using errcode='42501';end if;
  perform 1 from public.organization_memberships where organization_id=p_org and user_id=actor for key share nowait;
  if not found then raise exception 'Execution plan membership unavailable' using errcode='42501';end if;
  perform 1 from public.profiles where id=actor for key share nowait;
  if not found then raise exception 'Execution plan actor unavailable' using errcode='42501';end if;
  select * into contract from public.contracts where organization_id=p_org and project_id=p_project and id=(p_target->>'contractId')::uuid for share nowait;
  if not found then raise exception 'The original contract is unavailable' using errcode='40001';end if;
  if p_operation='plan_create' then
   if (p_values->>'contract_id')!~*pattern or (p_values->>'contract_id')::uuid<>contract.id
    or (p_values->>'manager_id'<>'' and (p_values->>'manager_id')!~*pattern)
   then raise exception 'Choose the exact reviewed contract and an optional current manager' using errcode='22023';end if;
   manager=nullif(p_values->>'manager_id','')::uuid;
   if manager is not null then
    perform 1 from public.organization_memberships where organization_id=p_org and user_id=manager for key share nowait;
    if not found then raise exception 'The reviewed manager is unavailable' using errcode='40001';end if;
    perform 1 from public.profiles where id=manager for key share nowait;
    if not found then raise exception 'The reviewed manager is unavailable' using errcode='40001';end if;
   end if;
  else
   if p_operation in ('plan_refresh','plan_approve') then
    select * into r_before from public.execution_plan_revisions where organization_id=p_org and project_id=p_project
     and plan_id=(p_target->>'planId')::uuid and id=(p_target->>'revisionId')::uuid for update nowait;
    if not found then raise exception 'The original execution plan revision is unavailable' using errcode='40001';end if;
   end if;
   select * into p_before from public.execution_plans where organization_id=p_org and project_id=p_project and contract_id=contract.id and id=(p_target->>'planId')::uuid for update nowait;
   if not found then raise exception 'The original execution plan is unavailable' using errcode='40001';end if;
   perform 1 from public.execution_plan_revisions where organization_id=p_org and plan_id=p_before.id order by id for update nowait;
   perform 1 from public.work_packages where organization_id=p_org and plan_id=p_before.id order by id for share nowait;
   perform 1 from public.project_milestones where organization_id=p_org and plan_id=p_before.id order by id for share nowait;
   perform 1 from public.project_tasks where organization_id=p_org and plan_id=p_before.id order by id for share nowait;
   perform 1 from public.task_dependencies d join public.project_tasks t on t.id=d.task_id where t.organization_id=p_org and t.plan_id=p_before.id order by d.id for share of d nowait;
  end if;
  perform 1 from public.execution_estimates where organization_id=p_org and contract_id=contract.id order by id for share nowait;
  perform 1 from public.execution_estimate_revisions where organization_id=p_org and contract_id=contract.id order by id for share nowait;
  perform 1 from public.quotation_items where organization_id=p_org and revision_id=contract.revision_id order by id for share nowait;
  perform 1 from public.change_orders where organization_id=p_org and contract_id=contract.id order by id for share nowait;
  perform 1 from public.change_order_items i join public.change_orders c on c.id=i.change_order_id where c.organization_id=p_org and c.contract_id=contract.id order by i.id for share of i nowait;
  perform 1 from private.operation_plan_project_sources where organization_id=p_org and project_id=p_project for update nowait;
  if not found then raise exception 'Current project source unavailable' using errcode='40001';end if;
  perform 1 from private.operation_plan_contract_sources where organization_id=p_org and project_id=p_project and contract_id=contract.id for update nowait;
  if not found then raise exception 'Current contract source unavailable' using errcode='40001';end if;
 exception when lock_not_available then
  raise exception 'The plan, estimate, review or current authority is changing. Review the retained original after that change.' using errcode='40001';
 end;
 context=public.operation_plan_context(p_org,p_project);
 if context->'complete' is distinct from 'true'::jsonb then raise exception 'Review the complete current execution plan source' using errcode='40001';end if;
 select x into source from jsonb_array_elements(case when p_operation='plan_create' then context->'creations' else context->'sources' end) x where x->'target' is not distinct from p_target;
 if source is null then raise exception 'The execution plan source changed. Review the retained original.' using errcode='40001';end if;
 if not(source->'actions' ? p_operation) then raise exception 'Current permission, estimate, physical review or status does not allow this execution plan action' using errcode='42501';end if;
 foreach key in array array['notes','reason'] loop
  if p_values ? key and private.project_stage_field_utf16(p_values->>key)>10000 then raise exception 'An execution plan note exceeds its submission limit' using errcode='22023';end if;
 end loop;
 if p_operation='plan_create' then
  if manager is not null and not exists(select 1 from jsonb_array_elements(context->'managers') x where (x->>'id')::uuid=manager)
   then raise exception 'Choose a current reviewed plan manager' using errcode='42501';end if;
  if exists(select 1 from public.execution_plans where contract_id=contract.id) then raise exception 'An existing plan cannot prove this original creation' using errcode='40001';end if;
  expected_start=private.operation_plan_date(p_values->>'planned_start');expected_end=private.operation_plan_date(p_values->>'planned_end');
  if expected_start is not null and expected_end is not null and expected_end<expected_start then raise exception 'The planned end date precedes the start date' using errcode='22023';end if;
  canonical=jsonb_build_object('contract_id',p_values->>'contract_id','notes',p_values->>'notes');
  foreach key in array array['manager_id','planned_start','planned_end'] loop
   if p_values->>key<>'' then canonical=canonical||jsonb_build_object(key,p_values->>key);end if;
  end loop;
 elsif p_operation='plan_revise' then
  if exists(select 1 from public.execution_plan_revisions where plan_id=p_before.id and status='draft') then raise exception 'An existing draft cannot prove this original revision' using errcode='40001';end if;
  canonical=jsonb_build_object('id',p_before.id,'version',p_before.version,'notes',p_values->>'notes');
 elsif p_operation='plan_status' then
  if not(source->'allowedStatuses' ? (p_values->>'status')) or length(private.company_settings_js_trim(p_values->>'reason'))=0
   or ((p_values->>'status') in ('on_hold','cancelled') and length(btrim(p_values->>'reason'))<3)
  then raise exception 'Choose a current physical status and complete its reason' using errcode='22023';end if;
  canonical=p_values||jsonb_build_object('id',p_before.id,'version',p_before.version);
 else canonical=jsonb_build_object('id',r_before.id,'version',r_before.version);
 end if;
 if octet_length(canonical::text)>20000 then raise exception 'The canonical execution plan command exceeds 20000 bytes' using errcode='22023';end if;
 select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') into before_revisions from public.execution_plan_revisions r where organization_id=p_org and plan_id=p_before.id;
 select * into approved_before from public.execution_plan_revisions where organization_id=p_org and plan_id=p_before.id and status='approved';
 insert into private.operation_plan_receipts(organization_id,actor_id,submission_id,project_id,original) values(p_org,actor,p_submission,p_project,original);
 if p_operation='plan_refresh' then saved_id=public.operations_plan_refresh(p_org,r_before.id,r_before.version);
 else saved_id=public.operations_plan(p_org,substring(p_operation from 6),canonical);end if;
 if p_operation='plan_create' then
  select * into p_after from public.execution_plans where organization_id=p_org and project_id=p_project and contract_id=contract.id and id=saved_id;
  select * into r_after from public.execution_plan_revisions where organization_id=p_org and project_id=p_project and plan_id=p_after.id and revision_number=1;
 else
  select * into p_after from public.execution_plans where organization_id=p_org and project_id=p_project and id=p_before.id;
  if p_operation<>'plan_status' then select * into r_after from public.execution_plan_revisions where organization_id=p_org and project_id=p_project and plan_id=p_after.id and id=saved_id;end if;
 end if;
 if p_after.id is null or p_after.contract_id<>contract.id or (p_operation<>'plan_status' and r_after.id is null)
 then raise exception 'The exact canonical execution plan effect was not acknowledged' using errcode='40001';end if;
 select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') into after_revisions from public.execution_plan_revisions r where organization_id=p_org and plan_id=p_after.id;
 if p_operation='plan_create' then
  if p_after.id<>saved_id or p_after.version<>1 or p_after.status<>'planning' or p_after.created_by is distinct from actor
   or p_after.notes is distinct from p_values->>'notes' or p_after.manager_id is distinct from manager
   or p_after.planned_start is distinct from expected_start or p_after.planned_end is distinct from expected_end
   or p_after.actual_start is not null or p_after.actual_end is not null or jsonb_array_length(after_revisions)<>1
   or r_after.version<>1 or r_after.revision_number<>1 or r_after.notes<>''
   or exists(select 1 from public.project_tasks where plan_id=p_after.id) or exists(select 1 from public.work_packages where plan_id=p_after.id)
   or exists(select 1 from public.project_milestones where plan_id=p_after.id)
  then raise exception 'An existing or inconsistent plan cannot prove this original creation' using errcode='40001';end if;
 elsif p_operation='plan_revise' then
  if p_after.version<>p_before.version+1 or to_jsonb(p_after)-array['version','updated_at'] is distinct from to_jsonb(p_before)-array['version','updated_at']
   or r_after.version<>1 or r_after.revision_number<>(source->>'nextRevisionNumber')::integer or r_after.notes is distinct from p_values->>'notes'
   or exists(select 1 from jsonb_array_elements(before_revisions) x where x->>'id'=r_after.id::text)
   or jsonb_array_length(after_revisions)<>jsonb_array_length(before_revisions)+1
  then raise exception 'An existing or inconsistent draft cannot prove this original revision' using errcode='40001';end if;
 elsif p_operation='plan_status' then
  expected_start=case when p_values->>'status'='in_progress' then coalesce(p_before.actual_start,current_date) else p_before.actual_start end;
  expected_end=case when p_values->>'status'='completed' then current_date else p_before.actual_end end;
  if saved_id<>p_before.id or p_after.version<>p_before.version+1 or p_after.status is distinct from p_values->>'status'
   or p_after.actual_start is distinct from expected_start or p_after.actual_end is distinct from expected_end
   or to_jsonb(p_after)-array['status','version','updated_at','actual_start','actual_end'] is distinct from to_jsonb(p_before)-array['status','version','updated_at','actual_start','actual_end']
   or after_revisions is distinct from before_revisions
  then raise exception 'The exact physical plan status effect was not acknowledged' using errcode='40001';end if;
 else
  if to_jsonb(p_after) is distinct from to_jsonb(p_before) or r_after.id<>r_before.id or r_after.version<>r_before.version+1
  then raise exception 'Revision refresh and approval must preserve the plan version and identity' using errcode='40001';end if;
  if p_operation='plan_refresh' then
   if r_after.status<>'draft' or to_jsonb(r_after)-array['estimate_revision_id','scope_fingerprint','version','updated_at']
      is distinct from to_jsonb(r_before)-array['estimate_revision_id','scope_fingerprint','version','updated_at']
   then raise exception 'The exact current estimate refresh was not acknowledged' using errcode='40001';end if;
  else
   if r_after.status<>'approved' or r_after.approved_by is distinct from actor or r_after.approved_at is distinct from now()
    or r_after.snapshot is distinct from source->'review'
    or to_jsonb(r_after)-array['status','version','updated_at','snapshot','approved_by','approved_at']
      is distinct from to_jsonb(r_before)-array['status','version','updated_at','snapshot','approved_by','approved_at']
   then raise exception 'The complete original approved execution snapshot was not acknowledged' using errcode='40001';end if;
   if approved_before.id is not null then
    select * into approved_after from public.execution_plan_revisions where id=approved_before.id and organization_id=p_org;
    if approved_after.id is null or approved_after.status<>'superseded' or to_jsonb(approved_after)-array['status','updated_at']
       is distinct from to_jsonb(approved_before)-array['status','updated_at']
    then raise exception 'The previous approval snapshot and version must remain unchanged' using errcode='40001';end if;
    superseded=jsonb_build_object('id',approved_after.id,'version',approved_after.version,'status','superseded');
   end if;
  end if;
 end if;
 if p_operation in ('plan_create','plan_revise','plan_refresh') then
  if r_after.status<>'draft' or r_after.estimate_revision_id::text is distinct from source->'estimate'->>'id'
   or r_after.scope_fingerprint is distinct from source->'estimate'->>'scopeFingerprint'
   or r_after.approved_at is not null or r_after.approved_by is not null or r_after.snapshot is not null
   or (p_operation in ('plan_create','plan_revise') and r_after.created_by is distinct from actor)
  then raise exception 'The exact draft estimate basis was not acknowledged' using errcode='40001';end if;
 end if;
 if p_operation<>'plan_create' then
  if private.ops_plan_snapshot(p_after.id)-'plan' is distinct from (source->'review')-'plan'
   then raise exception 'The canonical plan command changed the reviewed physical inventory' using errcode='40001';end if;
 end if;
 if p_operation not in ('plan_create','plan_status') then
  select coalesce(jsonb_agg(x order by x->>'id'),'[]') into before_others from jsonb_array_elements(before_revisions) x
   where x->>'id'<>r_after.id::text and (p_operation<>'plan_approve' or approved_before.id is null or x->>'id'<>approved_before.id::text);
  select coalesce(jsonb_agg(x order by x->>'id'),'[]') into after_others from jsonb_array_elements(after_revisions) x
   where x->>'id'<>r_after.id::text and (p_operation<>'plan_approve' or approved_before.id is null or x->>'id'<>approved_before.id::text);
  if after_others is distinct from before_others then raise exception 'Another original plan revision changed unexpectedly' using errcode='40001';end if;
 end if;
 result=jsonb_build_object('id',case when p_operation in ('plan_create','plan_status') then p_after.id else r_after.id end,
  'entity',case when p_operation in ('plan_create','plan_status') then 'execution_plans' else 'execution_plan_revisions' end,
  'version',case when p_operation in ('plan_create','plan_status') then p_after.version else r_after.version end,
  'status',case when p_operation in ('plan_create','plan_status') then p_after.status else r_after.status end,
  'planId',p_after.id,'planVersion',p_after.version,'planStatus',p_after.status,
  'revisionId',r_after.id,'revisionVersion',r_after.version,'revisionStatus',r_after.status,'estimateRevisionId',r_after.estimate_revision_id,
  'scopeFingerprint',r_after.scope_fingerprint,'supersededRevision',superseded);
 v_receipt=jsonb_build_object('organization_id',p_org,'project_id',p_project,'submission_id',p_submission,'operation',p_operation,'target',p_target,'values',p_values,'result',result);
 update private.operation_plan_receipts set receipt=v_receipt,completed_at=now() where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 return v_receipt;
end$$;

do $feed$ declare entry record;begin
 for entry in select * from (values
  ('private.operation_plan_global'::regclass,'global'),('private.operation_plan_project_sources'::regclass,'project'),
  ('private.operation_plan_contract_sources'::regclass,'project'),('private.operation_plan_receipts'::regclass,'project')
 ) x(tab,mode) loop
  insert into private.mobile_project_feed_dependencies(relation,mode) values(entry.tab,entry.mode);
  execute format('create trigger mobile_project_feed_changed after insert or update or delete on %s for each row execute function private.mobile_project_feed_changed(%L)',entry.tab,entry.mode);
  execute format('create trigger mobile_project_feed_truncated after truncate on %s for each statement execute function private.mobile_project_feed_truncated()',entry.tab);
 end loop;
 perform private.mobile_project_feed_enqueue('global');
end$feed$;
revoke all on function private.operation_plan_bump(uuid,uuid,uuid,boolean,boolean),private.operation_plan_changed(),private.operation_plan_global_changed(),
 private.operation_plan_insert_lock(),private.operation_plan_receipt_immutable(),private.operation_plan_scope(uuid,uuid),private.operation_plan_base(uuid,uuid),
 private.operation_plan_revision(public.execution_plan_revisions),private.operation_plan_snapshot(uuid,uuid,uuid),private.operation_plan_snapshot_valid(jsonb,uuid,uuid,uuid),
 private.operation_plan_row_valid(jsonb,text),
 private.operation_plan_scope_capacity(uuid,uuid),
 private.operation_plan_source(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb,jsonb),private.operation_plan_original(uuid,text,jsonb,jsonb,uuid),private.operation_plan_date(text)
 from public,anon,authenticated;
revoke all on function public.operation_plan_context(uuid,uuid),public.operation_plan_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),
 public.operation_plan_commit(uuid,uuid,text,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.operation_plan_context(uuid,uuid),public.operation_plan_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),
 public.operation_plan_commit(uuid,uuid,text,jsonb,jsonb,uuid) to authenticated;
do $reset$ declare entries text;targets regclass[]=private.test_reset_targets()||array[
 'private.operation_plan_project_sources'::regclass,'private.operation_plan_contract_sources'::regclass,'private.operation_plan_receipts'::regclass];
begin
 select string_agg(quote_literal(format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord) into entries
 from unnest(targets) with ordinality t(target,ord) join pg_class c on c.oid=t.target join pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path='' as $body$ select array[%s]::regclass[] $body$$def$,entries);
end$reset$;
commit;
