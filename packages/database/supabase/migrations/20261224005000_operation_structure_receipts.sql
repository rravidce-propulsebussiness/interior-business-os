-- Retained schedule structure uses the existing canonical physical writers.
-- Historical row readers retain canonical text under the existing whole-source budgets.
begin;
create or replace function private.operation_plan_row_valid(p_value jsonb,p_kind text) returns boolean language plpgsql immutable security definer set search_path='' as $$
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
 foreach key in array keys loop if jsonb_typeof(p_value->key) is distinct from 'string' or private.project_stage_field_utf16(p_value->>key)>2097152 then return false;end if;end loop;
 key=case p_kind when 'plan' then 'plan_number' when 'work_packages' then 'name' when 'milestones' then 'name' when 'tasks' then 'title' else null end;
 if key is not null then
  if jsonb_typeof(p_value->key) is distinct from 'string' then return false;end if;
  if p_kind='plan' then
   if private.project_stage_field_utf16(p_value->>key) not between 1 and 400 then return false;end if;
  elsif private.project_stage_field_utf16(p_value->>key)>2097152 or length(btrim(p_value->>key)) not between 1 and 200 then return false;end if;
 end if;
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
create or replace function private.operation_plan_revision(p_revision public.execution_plan_revisions) returns jsonb language sql immutable set search_path='' as $$
 select case when p_revision.id is null or p_revision.revision_number<1 or p_revision.version<1
  or p_revision.scope_fingerprint!~'^[0-9a-f]{32}$' or private.project_stage_field_utf16(p_revision.notes)>2097152
  or (p_revision.status in ('approved','superseded') and (p_revision.approved_at is null or p_revision.approved_by is null))
  or (p_revision.status in ('draft','cancelled') and (p_revision.approved_at is not null or p_revision.approved_by is not null))
 then null else jsonb_build_object('id',p_revision.id,'number',p_revision.revision_number,
  'version',p_revision.version,'status',p_revision.status,'estimateRevisionId',p_revision.estimate_revision_id,'scopeFingerprint',p_revision.scope_fingerprint,
  'notes',p_revision.notes,'approvedAt',p_revision.approved_at,'approvedBy',p_revision.approved_by) end;
$$;
-- Epochs deliberately separate plan/draft authority, each reference category,
-- and individual records. A task insertion does not invalidate task creation.
create table private.operation_structure_sources(
 organization_id uuid not null,project_id uuid not null,kind text not null,id uuid not null,
 plan_id uuid,generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0),
 primary key(organization_id,kind,id),foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade
);
create table private.operation_structure_receipts(
 organization_id uuid not null references public.organizations(id) on delete cascade,actor_id uuid not null references public.profiles(id),
 submission_id uuid not null,project_id uuid not null,entity text not null check(entity in ('work_packages','project_milestones','project_tasks')),
 original jsonb not null check(jsonb_typeof(original)='object'),receipt jsonb,created_at timestamptz not null default now(),completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 check((receipt is null and completed_at is null) or (receipt is not null and completed_at is not null and jsonb_typeof(receipt)='object'))
);
create index operation_structure_sources_project on private.operation_structure_sources(organization_id,project_id,kind,plan_id);
create index operation_structure_receipts_project on private.operation_structure_receipts(organization_id,project_id,entity,completed_at);
do $tables$ declare tab text;begin
 foreach tab in array array['operation_structure_sources','operation_structure_receipts'] loop
  execute format('alter table private.%I enable row level security',tab);
  execute format('alter table private.%I force row level security',tab);
  execute format('revoke all on private.%I from public,anon,authenticated',tab);
  execute format('create policy structure_private on private.%I as restrictive for all to anon,authenticated using(false) with check(false)',tab);
 end loop;
end$tables$;
create function private.operation_structure_bump(p_org uuid,p_project uuid,p_kind text,p_id uuid,p_plan uuid default null)
returns void language plpgsql security definer set search_path='' as $$begin
 if p_id is null or not exists(select 1 from public.projects where organization_id=p_org and id=p_project) then return;end if;
 insert into private.operation_structure_sources(organization_id,project_id,kind,id,plan_id) values(p_org,p_project,p_kind,p_id,p_plan)
 on conflict(organization_id,kind,id) do update set project_id=excluded.project_id,plan_id=excluded.plan_id,
  generation=case when operation_structure_sources.version=2147483647 then gen_random_uuid() else operation_structure_sources.generation end,
  version=case when operation_structure_sources.version=2147483647 then 1 else operation_structure_sources.version+1 end;
end$$;
create function private.operation_structure_epoch(p_org uuid,p_kind text,p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_array(generation,version) from private.operation_structure_sources where organization_id=p_org and kind=p_kind and id=p_id;
$$;
insert into private.operation_structure_sources(organization_id,project_id,kind,id) select organization_id,id,'areas',id from public.projects;
insert into private.operation_structure_sources(organization_id,project_id,kind,id) select organization_id,project_id,'catalog',id from public.contracts;
insert into private.operation_structure_sources(organization_id,project_id,kind,id,plan_id)
 select p.organization_id,p.project_id,k,p.id,p.id from public.execution_plans p cross join unnest(array['plan','work_packages','project_milestones','project_tasks','dependencies'])k;
do $records$ declare tab text;begin
 foreach tab in array array['work_packages','project_milestones','project_tasks'] loop
  execute format('insert into private.operation_structure_sources(organization_id,project_id,kind,id,plan_id) select organization_id,project_id,%L,id,plan_id from public.%I','record_'||tab,tab);
 end loop;
end$records$;
create function private.operation_structure_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare before_row jsonb;after_row jsonb;r jsonb;org uuid;project uuid;plan uuid;contract uuid;entry record;kind text;
begin
 if tg_op<>'INSERT' then before_row=to_jsonb(old);end if;
 if tg_op<>'DELETE' then after_row=to_jsonb(new);end if;
 for r in select distinct x from unnest(array[before_row,after_row]) x where x is not null order by x loop
  org=(r->>'organization_id')::uuid;project=(r->>'project_id')::uuid;plan=null;contract=null;
  if tg_table_name='projects' then
   if tg_op='INSERT' then perform private.operation_structure_bump(org,(r->>'id')::uuid,'areas',(r->>'id')::uuid);end if;
  elsif tg_table_name='project_areas' then perform private.operation_structure_bump(org,project,'areas',project);
  elsif tg_table_name='execution_plans' then
   plan=(r->>'id')::uuid;perform private.operation_structure_bump(org,project,'plan',plan,plan);
   if tg_op='INSERT' then foreach kind in array array['work_packages','project_milestones','project_tasks','dependencies'] loop
    perform private.operation_structure_bump(org,project,kind,plan,plan);end loop;end if;
  elsif tg_table_name='execution_plan_revisions' then
   perform private.operation_structure_bump(org,project,'plan',(r->>'plan_id')::uuid,(r->>'plan_id')::uuid);
  elsif tg_table_name in ('work_packages','project_milestones','project_tasks') then
   plan=(r->>'plan_id')::uuid;
   perform private.operation_structure_bump(org,project,tg_table_name,plan,plan);
   perform private.operation_structure_bump(org,project,'record_'||tg_table_name,(r->>'id')::uuid,plan);
  elsif tg_table_name='task_dependencies' then
   select t.plan_id,t.project_id into plan,project from public.project_tasks t where t.organization_id=org and t.id=(r->>'task_id')::uuid;
   perform private.operation_structure_bump(org,project,'dependencies',plan,plan);
  elsif tg_table_name='quotation_items' then
   for entry in select c.id,c.project_id from public.contracts c where c.organization_id=org and c.revision_id=(r->>'revision_id')::uuid order by c.id loop
    perform private.operation_structure_bump(org,entry.project_id,'catalog',entry.id);end loop;
  else
   contract=(r->>case when tg_table_name='contracts' then 'id' else 'contract_id' end)::uuid;
   if contract is null and tg_table_name='change_order_items' then select c.contract_id into contract from public.change_orders c where c.organization_id=org and c.id=(r->>'change_order_id')::uuid;end if;
   if project is null then select c.project_id into project from public.contracts c where c.organization_id=org and c.id=contract;end if;
   perform private.operation_structure_bump(org,project,'catalog',contract);
  end if;
 end loop;
 if tg_op='DELETE' then return old;else return new;end if;
end$$;
do $dependencies$ declare tab text;begin
 foreach tab in array array['projects','project_areas','execution_plans','execution_plan_revisions','work_packages','project_milestones','project_tasks','task_dependencies',
  'contracts','execution_estimate_scope_items','execution_estimate_revisions','quotation_items','change_orders','change_order_items'] loop
  execute format('create trigger operation_structure_changed after insert or update or delete on public.%I for each row execute function private.operation_structure_changed()',tab);
  execute format('create trigger operation_structure_truncated before truncate on public.%I for each statement execute function private.operation_plan_global_changed()',tab);
 end loop;
 foreach tab in array array['project_areas','execution_estimate_scope_items'] loop
  execute format('create trigger operation_structure_insert_lock before insert on public.%I for each row execute function private.operation_plan_insert_lock()',tab);
 end loop;
end$dependencies$;
create trigger operation_structure_receipts_reset before truncate on private.operation_structure_receipts
 for each statement execute function private.operation_plan_global_changed();
create function private.operation_structure_receipt_immutable() returns trigger language plpgsql security definer set search_path='' as $$begin
 if tg_op='DELETE' then
  if exists(select 1 from public.projects where organization_id=old.organization_id and id=old.project_id)
   then raise exception 'The original structure receipt is retained' using errcode='40001';end if;return old;
 end if;
 if old.receipt is not null or new.receipt is null or new.completed_at is null
  or to_jsonb(new)-array['receipt','completed_at'] is distinct from to_jsonb(old)-array['receipt','completed_at']
 then raise exception 'The original structure receipt is immutable' using errcode='40001';end if;return new;
end$$;
create trigger operation_structure_receipt_immutable before update or delete on private.operation_structure_receipts
 for each row execute function private.operation_structure_receipt_immutable();
create function private.operation_structure_entity(p_operation text) returns text language sql immutable set search_path='' as $$
 select case p_operation when 'save_work_packages' then 'work_packages' when 'save_project_milestones' then 'project_milestones'
 when 'save_project_tasks' then 'project_tasks' when 'dependency_add' then 'project_tasks' when 'dependency_remove' then 'project_tasks' end;
$$;
create function private.operation_structure_scope(p_org uuid,p_project uuid,p_entity text) returns void language plpgsql stable security definer set search_path='' as $$
declare permission text=case p_entity when 'work_packages' then 'execution.view' when 'project_milestones' then 'milestone.view' when 'project_tasks' then 'task.view' end;
begin
 if auth.uid() is null or p_project is null or permission is null or not coalesce(private.ops_access(p_org,permission,p_project),false)
 then raise exception 'Schedule structure project unavailable' using errcode='42501';end if;
end$$;
create function private.operation_structure_assignee(p_org uuid,p_project uuid,p_person uuid) returns boolean language plpgsql stable security definer set search_path='' as $$begin
 if p_person is null then return true;end if;
 perform private.ops_assignee(p_org,p_project,p_person);return true;
 exception when insufficient_privilege then return false;
end$$;
create function private.operation_structure_label(p_value text,p_id uuid) returns text language sql immutable set search_path='' as $$
 select case when private.project_stage_field_utf16(coalesce(nullif(btrim(p_value),''),p_id::text))<=400
 then coalesce(nullif(btrim(p_value),''),p_id::text) end;
$$;
create function private.operation_structure_commercial(p_org uuid,p_contract uuid,p_type text,p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select case p_type when 'quotation' then exists(select 1 from public.contracts c join public.quotation_items i on i.revision_id=c.revision_id and i.organization_id=c.organization_id
  where c.organization_id=p_org and c.id=p_contract and i.id=p_id and not i.optional and not exists(
   select 1 from public.change_order_items ci join public.change_orders co on co.id=ci.change_order_id
   where co.organization_id=p_org and co.contract_id=c.id and co.status='approved' and ci.original_item_id=i.id and ci.change_type in ('deletion','modification')))
 when 'change_order' then exists(select 1 from public.change_order_items ci join public.change_orders co on co.id=ci.change_order_id and co.organization_id=ci.organization_id
  where co.organization_id=p_org and co.contract_id=p_contract and co.status='approved' and ci.id=p_id and ci.change_type in ('addition','modification')) else false end;
$$;
create function private.operation_structure_empty_choices() returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('areas',null,'scopes',null,'commercialSources',null,'members',null,'workPackages',null,'milestones',null,'tasks',null,'dependencies',null);
$$;
-- Each directory has exactly the caller's current SELECT visibility. In
-- particular profiles_self means a membership directory cannot reveal peers.
create function private.operation_structure_choices(p_org uuid,p_project uuid,p_entity text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare choices jsonb=private.operation_structure_empty_choices();rows jsonb;name text;entry record;bad boolean;
begin
 if p_entity in ('work_packages','project_tasks') and private.commercial_access(p_org,'project.view','projects') then
  select coalesce(jsonb_agg(x order by x.id),'[]') into rows from(select a.id,private.operation_structure_label(a.name,a.id) label,a.version from public.project_areas a where a.organization_id=p_org and a.project_id=p_project order by a.id limit 501)x;
  if jsonb_array_length(rows)<=500 and not exists(select 1 from jsonb_array_elements(rows)x where x->'label'='null') then choices=jsonb_set(choices,'{areas}',rows);end if;
 end if;
 if p_entity in ('project_milestones','project_tasks') then
  select coalesce(jsonb_agg(x order by x.id),'[]') into rows from(select m.user_id id,private.operation_structure_label(p.full_name,m.user_id) label
   from public.organization_memberships m join public.profiles p on p.id=m.user_id
   where m.organization_id=p_org and m.user_id=auth.uid() and private.is_active_user() and private.is_member(p_org)
   and m.status='active' and p.status='active' and private.operation_structure_assignee(p_org,p_project,m.user_id))x;
  if not exists(select 1 from jsonb_array_elements(rows)x where x->'label'='null') then choices=jsonb_set(choices,'{members}',rows);end if;
 end if;
 if p_entity='work_packages' and private.execution_access(p_org,'estimate.view') then
  select coalesce(jsonb_agg(x order by x.id),'[]') into rows from(select s.id,private.operation_structure_label(coalesce(s.snapshot->>'name',s.area_name),s.id) label,
   s.contract_id "contractId",s.revision_id "revisionId",s.source_type "sourceType",s.source_id "sourceId"
   from public.execution_estimate_scope_items s join public.execution_estimate_revisions r on r.organization_id=s.organization_id and r.id=s.revision_id
   where s.organization_id=p_org and r.project_id=p_project and exists(select 1 from public.execution_plans p where p.organization_id=p_org and p.project_id=p_project and p.contract_id=s.contract_id)
   order by s.id limit 501)x;
  if jsonb_array_length(rows)<=500 and not exists(select 1 from jsonb_array_elements(rows)x where x->'label'='null') then choices=jsonb_set(choices,'{scopes}',rows);end if;
 end if;
 if p_entity='work_packages' and (private.commercial_access(p_org,'quotation.view','quotation') or private.finance_access(p_org,'change_order.view')) then
  select coalesce(jsonb_agg(x order by x."contractId",x."sourceType",x."sourceId"),'[]') into rows from(
   select c.id "contractId",'quotation'::text "sourceType",i.id "sourceId",private.operation_structure_label(coalesce(i.snapshot->>'name',i.description),i.id) label
   from public.contracts c join public.quotation_items i on i.organization_id=c.organization_id and i.revision_id=c.revision_id
   where c.organization_id=p_org and c.project_id=p_project and private.commercial_access(p_org,'quotation.view','quotation')
    and exists(select 1 from public.execution_plans p where p.contract_id=c.id) and private.operation_structure_commercial(p_org,c.id,'quotation',i.id)
   union all
   select co.contract_id,'change_order'::text,ci.id,private.operation_structure_label(coalesce(ci.new_snapshot->>'name',ci.description),ci.id)
   from public.change_order_items ci join public.change_orders co on co.organization_id=ci.organization_id and co.id=ci.change_order_id join public.contracts c on c.organization_id=co.organization_id and c.id=co.contract_id
   where co.organization_id=p_org and c.project_id=p_project and private.finance_access(p_org,'change_order.view')
    and exists(select 1 from public.execution_plans p where p.contract_id=c.id) and private.operation_structure_commercial(p_org,c.id,'change_order',ci.id)
   order by "contractId","sourceType","sourceId" limit 501)x;
  if jsonb_array_length(rows)<=500 and not exists(select 1 from jsonb_array_elements(rows)x where x->'label'='null') then choices=jsonb_set(choices,'{commercialSources}',rows);end if;
 end if;
 if p_entity='project_tasks' then
  foreach name in array array['workPackages','milestones','tasks'] loop
   if name='milestones' and not private.ops_access(p_org,'milestone.view',p_project) then continue;end if;
   if name='tasks' and not private.ops_access(p_org,'task.view',p_project) then continue;end if;
   if name='workPackages' then
    select coalesce(jsonb_agg(x order by x.id),'[]') into rows from(select w.id,private.operation_structure_label(w.name,w.id) label,w.version,w.plan_id "planId" from public.work_packages w where w.organization_id=p_org and w.project_id=p_project order by w.id limit 501)x;
   elsif name='milestones' then
    select coalesce(jsonb_agg(x order by x.id),'[]') into rows from(select m.id,private.operation_structure_label(m.name,m.id) label,m.version,m.plan_id "planId" from public.project_milestones m where m.organization_id=p_org and m.project_id=p_project order by m.id limit 501)x;
   else
    select coalesce(jsonb_agg(x order by x.id),'[]') into rows from(select t.id,private.operation_structure_label(t.title,t.id) label,t.version,t.plan_id "planId",t.status from public.project_tasks t where t.organization_id=p_org and t.project_id=p_project order by t.id limit 501)x;
   end if;
   if jsonb_array_length(rows)<=500 and not exists(select 1 from jsonb_array_elements(rows)x where x->'label'='null') then choices=jsonb_set(choices,array[name],rows);end if;
  end loop;
  if choices->'tasks'<>'null'::jsonb then
   select coalesce(jsonb_agg(x order by x.id),'[]') into rows from(select d.id,t.plan_id "planId",d.task_id "taskId",d.predecessor_id "predecessorId",d.version
    from public.task_dependencies d join public.project_tasks t on t.organization_id=d.organization_id and t.id=d.task_id
    where d.organization_id=p_org and d.project_id=p_project order by d.id limit 501)x;
   bad=jsonb_array_length(rows)>500 or exists(select 1 from jsonb_array_elements(rows)d where d->>'taskId'=d->>'predecessorId'
    or not exists(select 1 from jsonb_array_elements(choices->'tasks')t where t->>'id'=d->>'taskId' and t->>'planId'=d->>'planId')
    or not exists(select 1 from jsonb_array_elements(choices->'tasks')t where t->>'id'=d->>'predecessorId' and t->>'planId'=d->>'planId'));
   if not bad then choices=jsonb_set(choices,'{dependencies}',rows);end if;
  end if;
 end if;
 return choices;
end$$;
create function private.operation_structure_kept(p_org uuid,p_project uuid,p_plan public.execution_plans,p_record jsonb) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb='[]';field text;reference_id uuid;eligible boolean;scope public.execution_estimate_scope_items;
begin
 if p_record is null then return result;end if;
 foreach field in array array['area_id','owner_id','assigned_to','work_package_id','milestone_id','scope_id','source_id'] loop
  reference_id=(p_record->>field)::uuid;if reference_id is null then continue;end if;
  case field
  when 'area_id' then eligible=exists(select 1 from public.project_areas where organization_id=p_org and project_id=p_project and id=reference_id);
  when 'owner_id','assigned_to' then eligible=private.operation_structure_assignee(p_org,p_project,reference_id);
  when 'work_package_id' then eligible=exists(select 1 from public.work_packages w where w.organization_id=p_org and w.project_id=p_project and w.plan_id=p_plan.id and w.id=reference_id);
  when 'milestone_id' then eligible=exists(select 1 from public.project_milestones m where m.organization_id=p_org and m.project_id=p_project and m.plan_id=p_plan.id and m.id=reference_id);
  when 'source_id' then
   if p_record->>'source_type' not in ('quotation','change_order') then continue;end if;
   eligible=private.operation_structure_commercial(p_org,p_plan.contract_id,p_record->>'source_type',reference_id);
  when 'scope_id' then
   if p_record->>'source_type' not in ('quotation','change_order') or p_record->>'source_id' is null then continue;end if;
   select * into scope from public.execution_estimate_scope_items s where s.organization_id=p_org and s.contract_id=p_plan.contract_id and s.id=reference_id;
   eligible=scope.id is not null and scope.source_type=p_record->>'source_type' and scope.source_id::text=p_record->>'source_id';
  end case;
  result=result||jsonb_build_array(jsonb_build_object('field',field,'id',reference_id,'eligible',eligible)||
   case when field='source_id' then jsonb_build_object('sourceType',p_record->>'source_type')
    when field='scope_id' then jsonb_build_object('sourceType',p_record->>'source_type','sourceId',p_record->>'source_id') else '{}'::jsonb end);
 end loop;return result;
end$$;
create function private.operation_structure_source(p_org uuid,p_project uuid,p_entity text,p_plan public.execution_plans,p_record jsonb,p_base jsonb,p_choices jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare draft public.execution_plan_revisions;plan jsonb;revision jsonb;target jsonb;actions jsonb='[]';kept jsonb;proof jsonb;selection jsonb='{}';epochs jsonb;
 key text;rows jsonb;record_epoch jsonb;record_id uuid=(p_record->>'id')::uuid;record_version integer=coalesce((p_record->>'version')::integer,0);
 manage text=case p_entity when 'work_packages' then 'execution.manage' when 'project_milestones' then 'milestone.manage' else 'task.manage' end;
begin
 if p_plan.id is null or p_plan.organization_id<>p_org or p_plan.project_id<>p_project then return null;end if;
 if p_record is not null and (p_record->>'organization_id'<>p_org::text or p_record->>'project_id'<>p_project::text or p_record->>'plan_id'<>p_plan.id::text
  or not private.operation_plan_row_valid(p_record,case p_entity when 'work_packages' then 'work_packages' when 'project_milestones' then 'milestones' else 'tasks' end)) then return null;end if;
 if (select count(*) from public.execution_plan_revisions where organization_id=p_org and plan_id=p_plan.id and status='draft')>1 then return null;end if;
 select * into draft from public.execution_plan_revisions where organization_id=p_org and project_id=p_project and plan_id=p_plan.id and status='draft';
 plan=jsonb_build_object('id',p_plan.id,'version',p_plan.version,'contractId',p_plan.contract_id,'status',p_plan.status);
 if draft.id is not null then revision=jsonb_build_object('id',draft.id,'number',draft.revision_number,'version',draft.version,'status','draft');end if;
 kept=private.operation_structure_kept(p_org,p_project,p_plan,p_record);
 epochs=jsonb_build_array(private.operation_structure_epoch(p_org,'plan',p_plan.id));
 if epochs->0='null'::jsonb then return null;end if;
 if p_entity in ('work_packages','project_tasks') then
  epochs=epochs||jsonb_build_array(private.operation_structure_epoch(p_org,'areas',p_project));selection=selection||jsonb_build_object('areas',p_choices->'areas');
 end if;
 if p_entity='work_packages' then
  epochs=epochs||jsonb_build_array(private.operation_structure_epoch(p_org,'catalog',p_plan.contract_id));
  foreach key in array array['scopes','commercialSources'] loop
   if p_choices->key='null'::jsonb then rows='null';else select coalesce(jsonb_agg(x order by x::text),'[]') into rows from jsonb_array_elements(p_choices->key)x where x->>'contractId'=p_plan.contract_id::text;end if;
   selection=selection||jsonb_build_object(key,rows);
  end loop;
 else selection=selection||jsonb_build_object('members',p_choices->'members');end if;
 if p_entity='project_tasks' then
  epochs=epochs||jsonb_build_array(private.operation_structure_epoch(p_org,'work_packages',p_plan.id),private.operation_structure_epoch(p_org,'project_milestones',p_plan.id));
  foreach key in array array['workPackages','milestones','tasks','dependencies'] loop
   if record_id is null and key in ('tasks','dependencies') then continue;end if;
   if p_choices->key='null'::jsonb then rows='null';else select coalesce(jsonb_agg(x order by x::text),'[]') into rows from jsonb_array_elements(p_choices->key)x where x->>'planId'=p_plan.id::text;end if;
   selection=selection||jsonb_build_object(key,rows);
  end loop;
  if record_id is not null then epochs=epochs||jsonb_build_array(private.operation_structure_epoch(p_org,'project_tasks',p_plan.id),private.operation_structure_epoch(p_org,'dependencies',p_plan.id));end if;
 end if;
 if exists(select 1 from jsonb_array_elements(epochs)x where x='null'::jsonb) then return null;end if;
 record_epoch=case when record_id is null then epochs->0 else private.operation_structure_epoch(p_org,'record_'||p_entity,record_id) end;
 if record_epoch is null then return null;end if;
 if draft.id is not null and record_version<=2147483646 and private.ops_access(p_org,manage,p_project) then
  actions=jsonb_build_array('save_'||p_entity);
  if p_entity='project_tasks' and record_id is not null and private.ops_access(p_org,'execution.manage',p_project)
   and p_plan.status not in ('completed','cancelled','handed_over') and p_choices->'tasks'<>'null'::jsonb and p_choices->'dependencies'<>'null'::jsonb
  then actions=actions||'["dependency_add","dependency_remove"]'::jsonb;end if;
 end if;
 proof=jsonb_build_array(p_base,p_entity,epochs,record_epoch,plan,revision,p_record,kept,selection,actions);
 target=jsonb_build_object('planId',p_plan.id,'planVersion',p_plan.version,'revisionId',draft.id,'revisionVersion',coalesce(draft.version,0),
  'recordId',record_id,'recordVersion',record_version,'context',(record_epoch->>0)||':'||md5(proof::text));
 return jsonb_build_object('entity',p_entity,'target',target,'plan',plan,'draftRevision',revision,'record',p_record,'fieldPolicy',
  jsonb_build_object('blankOptionalBehavior','keep_existing','blankCreationOptionalBehavior','use_default','canClearReferences',false,'canClearDates',false),
  'keptReferences',kept,'actions',actions,'blockers',case when jsonb_array_length(actions)=0 then '["Current permission, draft revision or record version does not allow this structure change."]'::jsonb else '[]'::jsonb end);
end$$;
create function public.operation_structure_context(p_org uuid,p_project uuid,p_entity text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb;choices jsonb=private.operation_structure_empty_choices();creations jsonb='[]';sources jsonb='[]';source jsonb;record jsonb;result jsonb;
 plan public.execution_plans;problem text;used_bytes bigint=2048;amount bigint;raw_bytes bigint;columns text;execution_view boolean;
begin
 perform private.operation_structure_scope(p_org,p_project,p_entity);
 execution_view=private.ops_access(p_org,'execution.view',p_project);
 if not execution_view then
  return jsonb_build_object('organization_id',p_org,'project_id',p_project,'entity',p_entity,
   'access',jsonb_build_object('schemaVersion',1,'complete',true,'view',true,'executionView',false,'submit',false),
   'creations',creations,'sources',sources,'choices',choices,'reason','Current entity read access permits original recovery. Execution visibility is required for current authoring sources.');
 end if;
 base=private.operation_plan_base(p_org,p_project);
 if base is null then problem='Current project authority could not be confirmed.';end if;
 base=jsonb_build_array(base,auth.uid(),p_entity,private.ops_access(p_org,'milestone.view',p_project),private.ops_access(p_org,'milestone.manage',p_project),
  private.ops_access(p_org,'task.view',p_project),private.ops_access(p_org,'task.manage',p_project),private.commercial_access(p_org,'project.view','projects'),
  private.execution_access(p_org,'estimate.view'),private.commercial_access(p_org,'quotation.view','quotation'),private.finance_access(p_org,'change_order.view'));
 select count(*) into amount from(select 1 from public.execution_plans where organization_id=p_org and project_id=p_project limit 501)x;
 execute format('select count(*),coalesce(sum(%s),0) from public.%I where organization_id=$1 and project_id=$2',
  case p_entity when 'work_packages' then 'octet_length(name)+octet_length(notes)' when 'project_milestones' then 'octet_length(name)+octet_length(description)+octet_length(notes)' else 'octet_length(title)+octet_length(description)+octet_length(notes)+octet_length(block_reason)' end,p_entity)
  into raw_bytes,used_bytes using p_org,p_project;
 if amount+raw_bytes>500 or used_bytes>1048576 then problem='The complete structure inventory exceeds its review capacity.';end if;
 used_bytes=2048;
 if problem is null then
  choices=private.operation_structure_choices(p_org,p_project,p_entity);used_bytes=used_bytes+octet_length(choices::text);
  if used_bytes>1048576 then problem='The complete structure review exceeds one MiB.';end if;
 end if;
 if problem is null then
  for plan in select * from public.execution_plans where organization_id=p_org and project_id=p_project order by id loop
   source=private.operation_structure_source(p_org,p_project,p_entity,plan,null,base,choices);
   if source is null then problem='The complete current plan and draft authority could not be confirmed.';exit;end if;
   used_bytes=used_bytes+octet_length(source::text)+2;if used_bytes>1048576 then problem='The complete structure review exceeds one MiB.';exit;end if;
   creations=creations||jsonb_build_array(source);
   for record in execute format('select to_jsonb(t) from public.%I t where t.organization_id=$1 and t.project_id=$2 and t.plan_id=$3 order by t.id',p_entity) using p_org,p_project,plan.id loop
    source=private.operation_structure_source(p_org,p_project,p_entity,plan,record,base,choices);
    if source is null then problem='A complete current physical structure row could not be confirmed.';exit;end if;
    used_bytes=used_bytes+octet_length(source::text)+2;if used_bytes>1048576 then problem='The complete structure review exceeds one MiB.';exit;end if;
    sources=sources||jsonb_build_array(source);
   end loop;
   if problem is not null then exit;end if;
  end loop;
 end if;
 if problem is null then
  result=jsonb_build_object('organization_id',p_org,'project_id',p_project,'entity',p_entity,
   'access',jsonb_build_object('schemaVersion',1,'complete',true,'view',true,'executionView',true,
    'submit',exists(select 1 from jsonb_array_elements(creations||sources)x where jsonb_array_length(x->'actions')>0)),
   'creations',creations,'sources',sources,'choices',choices,'reason',null);
  if octet_length(result::text)<=1048576 then return result;end if;
  problem='The complete structure review exceeds one MiB.';
 end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'entity',p_entity,
  'access',jsonb_build_object('schemaVersion',1,'complete',false,'view',true,'executionView',true,'submit',false),
  'creations','[]'::jsonb,'sources','[]'::jsonb,'choices',private.operation_structure_empty_choices(),'reason',problem);
end$$;
create function private.operation_structure_original(p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare entity text=private.operation_structure_entity(p_operation);key text;fields text[];pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';original jsonb;
begin
 if p_project is null or p_submission is null or entity is null or jsonb_typeof(p_target) is distinct from 'object' or jsonb_typeof(p_values) is distinct from 'object'
  or not(p_target ?& array['planId','planVersion','revisionId','revisionVersion','recordId','recordVersion','context'])
  or p_target-array['planId','planVersion','revisionId','revisionVersion','recordId','recordVersion','context']<>'{}'
  or jsonb_typeof(p_target->'planId') is distinct from 'string' or p_target->>'planId'!~pattern
  or jsonb_typeof(p_target->'context') is distinct from 'string'
  or (p_target->>'context')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$'
 then raise exception 'Invalid original structure identity' using errcode='22023';end if;
 foreach key in array array['planVersion','revisionVersion','recordVersion'] loop
  if jsonb_typeof(p_target->key) is distinct from 'number' or p_target->>key!~'^(0|[1-9][0-9]{0,9})$' or (p_target->>key)::bigint>2147483647
   then raise exception 'Invalid original structure version' using errcode='22023';end if;
 end loop;
 if p_target->>'planVersion'='0' then raise exception 'The original plan version is required' using errcode='22023';end if;
 foreach key in array array['revision','record'] loop
  if p_target->(key||'Id')='null'::jsonb then
   if p_target->>(key||'Version')<>'0' then raise exception 'A missing original identity has no version' using errcode='22023';end if;
  elsif jsonb_typeof(p_target->(key||'Id')) is distinct from 'string' or p_target->>(key||'Id')!~pattern or p_target->>(key||'Version')='0'
   then raise exception 'Invalid original record or draft identity' using errcode='22023';end if;
 end loop;
 if p_operation in ('dependency_add','dependency_remove') then
  if p_target->'recordId'='null'::jsonb then raise exception 'Dependencies require their exact task' using errcode='22023';end if;
  fields=array['predecessor_id'];
 elsif entity='work_packages' then fields=array['project_id','plan_id','area_id','scope_id','name','source_type','source_id','scope_state','weight','notes'];
 elsif entity='project_milestones' then fields=array['project_id','plan_id','name','description','sequence','owner_id','planned_start','planned_end','notes'];
 else fields=array['project_id','plan_id','area_id','work_package_id','milestone_id','title','description','assigned_to','priority','weight','planned_start','planned_end','notes'];end if;
 if not(p_values ?& fields) or p_values-fields<>'{}' then raise exception 'Invalid original structure fields' using errcode='22023';end if;
 foreach key in array fields loop
  if jsonb_typeof(p_values->key) is distinct from 'string' or private.project_stage_field_utf16(p_values->>key)>
   (case when key in ('name','title','description','notes') then 16000 else 128 end) then raise exception 'Invalid raw structure text' using errcode='22023';end if;
 end loop;
 original=jsonb_build_object('operation',p_operation,'projectId',p_project,'target',p_target,'values',p_values);
 -- JSONB separators are conservative for the compact wire original budget.
 if octet_length(original::text)>131072 then raise exception 'The original structure exceeds its retention budget' using errcode='22023';end if;
 return original||jsonb_build_object('submissionId',p_submission);
end$$;
create function public.operation_structure_receipt_read(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare original jsonb;stored private.operation_structure_receipts;entity text=private.operation_structure_entity(p_operation);
begin
 original=private.operation_structure_original(p_project,p_operation,p_target,p_values,p_submission);
 perform private.operation_structure_scope(p_org,p_project,entity);
 select * into stored from private.operation_structure_receipts where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id<>p_project or stored.entity<>entity or stored.original is distinct from original then raise exception 'The original structure change changed' using errcode='40001';end if;
 if stored.receipt is null then raise exception 'The original structure change is not yet confirmed' using errcode='40001';end if;
 return stored.receipt;
end$$;
create function private.operation_structure_sequence(p_value text) returns integer language plpgsql immutable set search_path='' as $$
declare value text=private.company_settings_js_trim(p_value);number double precision;digits text;radix integer;digit integer;character text;total integer=0;
begin
 if value='' then return 0;end if;
 if value~'^0[xX][0-9a-fA-F]+$' then radix=16;elsif value~'^0[bB][01]+$' then radix=2;elsif value~'^0[oO][0-7]+$' then radix=8;end if;
 if radix is not null then
  digits=lower(substring(value from 3));
  for i in 1..length(digits) loop character=substr(digits,i,1);digit=strpos('0123456789abcdef',character)-1;total=total*radix+digit;
   if total>1000000 then raise exception 'Milestone sequence exceeds its range' using errcode='22023';end if;end loop;return total;
 end if;
 if value!~'^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$' then raise exception 'Use a whole milestone sequence' using errcode='22023';end if;
 number=value::double precision;
 if number<0 or number>1000000 or number<>floor(number) then raise exception 'Use a whole milestone sequence from zero to one million' using errcode='22023';end if;
 return number::integer;
end$$;
create function private.operation_structure_input(p_project uuid,p_operation text,p_target jsonb,p_values jsonb) returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare input jsonb='{}';entry record;value text;key text;pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
 if p_target->'revisionId'='null'::jsonb or (p_target->>'recordVersion')::integer>2147483646 then raise exception 'Review a current draft and writable record version' using errcode='22023';end if;
 if p_operation like 'save_%' and (p_values->>'project_id'<>p_project::text or p_values->>'plan_id'<>p_target->>'planId') then raise exception 'Original parents must match the exact source' using errcode='22023';end if;
 for entry in select * from jsonb_each_text(p_values) loop
  key=entry.key;value=entry.value;if value='' then continue;end if;
  if key in ('name','title','notes','description') and private.project_stage_field_utf16(value)>10000 then raise exception 'A submitted structure field exceeds 10000 characters' using errcode='22023';end if;
  if key in ('name','title') and (length(private.company_settings_js_trim(value))=0 or length(btrim(value)) not between 1 and 200) then raise exception 'Use a title from one to 200 characters' using errcode='22023';end if;
  if key in ('project_id','plan_id','area_id','scope_id','source_id','owner_id','assigned_to','work_package_id','milestone_id','predecessor_id') and value!~*pattern then raise exception 'Choose a valid structure reference' using errcode='22023';end if;
  if key in ('planned_start','planned_end') then perform private.operation_plan_date(value);end if;
  if key='sequence' then input=input||jsonb_build_object(key,private.operation_structure_sequence(value));else input=input||jsonb_build_object(key,value);end if;
 end loop;
 if p_operation like 'save_%' then
  if not(input ?& array['project_id','plan_id',case when p_operation='save_project_tasks' then 'title' else 'name' end]) then raise exception 'Complete the required structure fields' using errcode='22023';end if;
  if p_operation in ('save_work_packages','save_project_tasks') and (not(input ? 'weight') or input->>'weight'!~'^(0|[1-9][0-9]{0,17})(\.[0-9]{1,6})?$' or (input->>'weight')::numeric<=0) then raise exception 'Use a positive exact structure weight' using errcode='22023';end if;
  if p_operation='save_work_packages' and (coalesce(input->>'source_type','') not in ('manual','quotation','change_order') or coalesce(input->>'scope_state','') not in ('not_estimated','estimated','procurement_required','procurement_ready','in_execution','completed','removed_pending_confirmation','no_longer_required')) then raise exception 'Choose the source and scope state' using errcode='22023';end if;
  if p_operation='save_project_tasks' and coalesce(input->>'priority','') not in ('low','normal','high','urgent') then raise exception 'Choose a task priority' using errcode='22023';end if;
 else
  if not(input ? 'predecessor_id') or lower(input->>'predecessor_id')=p_target->>'recordId' then raise exception 'Choose another task as predecessor' using errcode='22023';end if;
 end if;
 if p_target->'recordId'<>'null'::jsonb then input=input||jsonb_build_object('id',p_target->'recordId','version',p_target->'recordVersion');end if;
 if octet_length(input::text)>(case when p_operation like 'save_%' then 60000 else 15000 end) then raise exception 'The canonical structure command exceeds its field budget' using errcode='22023';end if;
 return input;
end$$;

-- An unchanged saved reference has narrow eligibility evidence even when its
-- directory is unreadable. A newly selected reference requires the complete
-- current authorized directory. Neither path exposes an undisclosed label.
create function private.operation_structure_reference(p_field text,p_id uuid,p_prior jsonb,p_source jsonb,p_choices jsonb)
returns void language plpgsql immutable set search_path='' as $$
declare proof jsonb;category text=case p_field when 'area_id' then 'areas' when 'owner_id' then 'members' when 'assigned_to' then 'members' when 'work_package_id' then 'workPackages' when 'milestone_id' then 'milestones' end;
begin
 if p_id is null then return;end if;
 select x into proof from jsonb_array_elements(p_source->'keptReferences')x where x->>'field'=p_field and x->>'id'=p_id::text and p_prior->>p_field=p_id::text;
 if proof->'eligible'='true'::jsonb then return;end if;
 if proof->'eligible'='false'::jsonb or category is null or p_choices->category='null'::jsonb or not exists(
  select 1 from jsonb_array_elements(p_choices->category)x where x->>'id'=p_id::text
   and (p_field not in ('work_package_id','milestone_id') or x->>'planId'=p_source->'plan'->>'id'))
 then raise exception 'Review an eligible current structure reference' using errcode='42501';end if;
end$$;
create function public.operation_structure_commit(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare original jsonb;v_receipt jsonb;context jsonb;source jsonb;choices jsonb;canonical jsonb;effective jsonb;prior jsonb;actual jsonb;expected jsonb;
 plan public.execution_plans;plan_after public.execution_plans;revision_before jsonb;revision_after jsonb;scope public.execution_estimate_scope_items;
 dependency_before public.task_dependencies;dependency_after public.task_dependencies;dependency jsonb;result jsonb;
 entity text=private.operation_structure_entity(p_operation);record_id uuid=(p_target->>'recordId')::uuid;saved_id uuid;actor uuid=auth.uid();reference_id uuid;field text;allowed text[];defaults jsonb;
 contract public.contracts;predecessor uuid;proof jsonb;person uuid;project_row public.projects;
begin
 original=private.operation_structure_original(p_project,p_operation,p_target,p_values,p_submission);
 v_receipt=public.operation_structure_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);
 if v_receipt is not null then return v_receipt;end if;
 perform 1 from private.company_settings_global where id for share;
 if not found then raise exception 'Current company authority unavailable' using errcode='40001';end if;
 perform 1 from private.operation_plan_global where id for share;
 if not found then raise exception 'Current structure authority unavailable' using errcode='40001';end if;
 perform 1 from public.organizations where id=p_org for update;
 if not found then raise exception 'Structure company unavailable' using errcode='42501';end if;
 v_receipt=public.operation_structure_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);
 if v_receipt is not null then return v_receipt;end if;
 canonical=private.operation_structure_input(p_project,p_operation,p_target,p_values);
 -- Canonical writers use company-first serialization. Direct older writers
 -- may hold a row first; refusing those inversions keeps originals held and
 -- avoids waiting in a cycle while retaining our organization lock.
 begin
  select * into project_row from public.projects where organization_id=p_org and id=p_project for update nowait;
  if not found then raise exception 'Structure project unavailable' using errcode='42501';end if;
  perform 1 from public.organization_memberships where organization_id=p_org and user_id=actor for key share nowait;
  if not found then raise exception 'Structure membership unavailable' using errcode='42501';end if;
  perform 1 from public.profiles where id=actor for key share nowait;
  if not found then raise exception 'Structure actor unavailable' using errcode='42501';end if;
  select * into plan from public.execution_plans where organization_id=p_org and project_id=p_project and id=(p_target->>'planId')::uuid for update nowait;
  if not found then raise exception 'The reviewed execution plan is unavailable' using errcode='40001';end if;
  select * into contract from public.contracts where organization_id=p_org and project_id=p_project and id=plan.contract_id for share nowait;
  if not found then raise exception 'The reviewed contract is unavailable' using errcode='40001';end if;
  perform 1 from public.execution_plan_revisions where organization_id=p_org and plan_id=plan.id order by id for update nowait;
  perform 1 from public.project_areas where organization_id=p_org and project_id=p_project order by id for share nowait;
  perform 1 from public.work_packages where organization_id=p_org and plan_id=plan.id order by id for share nowait;
  perform 1 from public.project_milestones where organization_id=p_org and plan_id=plan.id order by id for share nowait;
  perform 1 from public.project_tasks where organization_id=p_org and plan_id=plan.id order by id for share nowait;
  perform 1 from public.task_dependencies d join public.project_tasks t on t.id=d.task_id where t.organization_id=p_org and t.plan_id=plan.id order by d.id for share of d nowait;
  if record_id is not null then
   execute format('select to_jsonb(t) from public.%I t where t.organization_id=$1 and t.project_id=$2 and t.plan_id=$3 and t.id=$4 for update nowait',entity)
    into prior using p_org,p_project,plan.id,record_id;
   if prior is null then raise exception 'The reviewed structure record is unavailable' using errcode='40001';end if;
  end if;
  if entity='work_packages' then
   perform 1 from public.execution_estimate_revisions where organization_id=p_org and contract_id=contract.id order by id for share nowait;
   perform 1 from public.execution_estimate_scope_items where organization_id=p_org and contract_id=contract.id order by id for share nowait;
   perform 1 from public.quotation_items where organization_id=p_org and revision_id=contract.revision_id order by id for share nowait;
   perform 1 from public.change_orders where organization_id=p_org and contract_id=contract.id order by id for share nowait;
   perform 1 from public.change_order_items i join public.change_orders c on c.id=i.change_order_id where c.organization_id=p_org and c.contract_id=contract.id order by i.id for share of i nowait;
  end if;
  effective=coalesce(prior,'{}'::jsonb)||(canonical-array['id','version']);
  foreach field in array array['owner_id','assigned_to'] loop
   person=(effective->>field)::uuid;
   if person is not null then
    perform 1 from public.organization_memberships where organization_id=p_org and user_id=person for key share nowait;
    perform 1 from public.profiles where id=person for key share nowait;
   end if;
  end loop;
  perform 1 from private.operation_plan_project_sources where organization_id=p_org and project_id=p_project for update nowait;
  if not found then raise exception 'Current project source unavailable' using errcode='40001';end if;
  perform 1 from private.operation_plan_contract_sources where organization_id=p_org and contract_id=contract.id for update nowait;
  if not found then raise exception 'Current contract source unavailable' using errcode='40001';end if;
  perform 1 from private.operation_structure_sources where organization_id=p_org and project_id=p_project order by kind,id for update nowait;
 exception when lock_not_available then
  raise exception 'The structure, reference or current authority is changing. Review the retained original after that change.' using errcode='40001';
 end;
 context=public.operation_structure_context(p_org,p_project,entity);
 if context->'access'->'complete' is distinct from 'true'::jsonb then raise exception 'Review the complete current structure source' using errcode='40001';end if;
 select x into source from jsonb_array_elements(case when record_id is null then context->'creations' else context->'sources' end)x where x->'target' is not distinct from p_target;
 if source is null then raise exception 'The structure source changed. Review the retained original.' using errcode='40001';end if;
 if not(source->'actions' ? p_operation) then raise exception 'Current permission, draft or plan status does not allow this structure change' using errcode='42501';end if;
 choices=context->'choices';
 if p_operation like 'save_%' then
  foreach field in array array['area_id','owner_id','assigned_to','work_package_id','milestone_id'] loop
   if p_values ? field then perform private.operation_structure_reference(field,(effective->>field)::uuid,prior,source,choices);end if;
  end loop;
  if entity='work_packages' then
   reference_id=(effective->>'scope_id')::uuid;
   if reference_id is not null then
    select x into proof from jsonb_array_elements(source->'keptReferences')x where x->>'field'='scope_id' and x->>'id'=reference_id::text and x->'eligible'='true'::jsonb and prior->>'scope_id'=reference_id::text;
    if proof is null and (choices->'scopes'='null'::jsonb or not exists(select 1 from jsonb_array_elements(choices->'scopes')x where x->>'id'=reference_id::text and x->>'contractId'=plan.contract_id::text))
     then raise exception 'Review the eligible current estimate scope' using errcode='42501';end if;
    select * into scope from public.execution_estimate_scope_items where organization_id=p_org and contract_id=plan.contract_id and id=reference_id;
    if not found then raise exception 'The reviewed estimate scope changed' using errcode='40001';end if;
    -- The established scope trigger supplies its canonical commercial source.
    effective=effective||jsonb_build_object('source_type',scope.source_type,'source_id',scope.source_id);
   elsif effective->>'source_type'='manual' then
    if effective->>'source_id' is not null then raise exception 'A manual work package cannot retain a commercial source' using errcode='22023';end if;
   else
    reference_id=(effective->>'source_id')::uuid;
    select x into proof from jsonb_array_elements(source->'keptReferences')x where x->>'field'='source_id' and x->>'id'=reference_id::text and x->'eligible'='true'::jsonb
     and x->>'sourceType'=effective->>'source_type' and prior->>'source_id'=reference_id::text and prior->>'source_type'=effective->>'source_type';
    if reference_id is null or (proof is null and (choices->'commercialSources'='null'::jsonb or not exists(select 1 from jsonb_array_elements(choices->'commercialSources')x
     where x->>'contractId'=plan.contract_id::text and x->>'sourceId'=reference_id::text and x->>'sourceType'=effective->>'source_type')))
     then raise exception 'Review an eligible commercial source for this plan' using errcode='42501';end if;
   end if;
  end if;
 else
  predecessor=(canonical->>'predecessor_id')::uuid;
  if choices->'tasks'='null'::jsonb or choices->'dependencies'='null'::jsonb or not exists(select 1 from jsonb_array_elements(choices->'tasks')x where x->>'id'=predecessor::text and x->>'planId'=plan.id::text)
   then raise exception 'Review the complete current predecessor inventory' using errcode='42501';end if;
  select * into dependency_before from public.task_dependencies where organization_id=p_org and task_id=record_id and predecessor_id=predecessor;
 end if;
 select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') into revision_before from public.execution_plan_revisions r where organization_id=p_org and plan_id=plan.id;
 insert into private.operation_structure_receipts(organization_id,actor_id,submission_id,project_id,entity,original) values(p_org,actor,p_submission,p_project,entity,original);
 if p_operation like 'save_%' then saved_id=public.operations_save(p_org,entity,canonical);
 else saved_id=public.operations_task(p_org,p_operation,canonical);end if;
 execute format('select to_jsonb(t) from public.%I t where t.organization_id=$1 and t.project_id=$2 and t.plan_id=$3 and t.id=$4',entity)
  into actual using p_org,p_project,plan.id,saved_id;
 select * into plan_after from public.execution_plans where organization_id=p_org and id=plan.id;
 select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') into revision_after from public.execution_plan_revisions r where organization_id=p_org and plan_id=plan.id;
 if actual is null or (record_id is not null and saved_id<>record_id) or (actual->>'version')::integer<>(p_target->>'recordVersion')::integer+1
  or to_jsonb(plan_after) is distinct from to_jsonb(plan) or revision_after is distinct from revision_before
 then raise exception 'The exact structure effect must preserve its plan and revision versions' using errcode='40001';end if;
 if p_operation like 'save_%' then
  defaults=case entity when 'work_packages' then '{"area_id":null,"scope_id":null,"source_id":null,"notes":""}'::jsonb
   when 'project_milestones' then '{"description":"","sequence":0,"owner_id":null,"status":"not_started","completion_percentage":"0","planned_start":null,"planned_end":null,"actual_start":null,"actual_end":null,"notes":""}'::jsonb
   else '{"area_id":null,"work_package_id":null,"milestone_id":null,"description":"","assigned_to":null,"status":"todo","completion_percentage":"0","block_reason":"","blocked_at":null,"blocked_by":null,"planned_start":null,"planned_end":null,"actual_start":null,"actual_end":null,"notes":""}'::jsonb end;
  expected=case when prior is null then defaults||jsonb_build_object('id',saved_id,'organization_id',p_org,'created_by',actor,'created_at',now()) else prior end
   ||effective||jsonb_build_object('id',saved_id,'version',(p_target->>'recordVersion')::integer+1,'updated_at',now());
  execute format('select to_jsonb(jsonb_populate_record(null::public.%I,$1))',entity) into expected using expected;
 else
  expected=prior||jsonb_build_object('version',(p_target->>'recordVersion')::integer+1,'updated_at',now());
  select * into dependency_after from public.task_dependencies where organization_id=p_org and task_id=record_id and predecessor_id=predecessor;
  if p_operation='dependency_add' then
   if dependency_after.id is null or dependency_after.project_id<>p_project
    or (dependency_before.id is not null and to_jsonb(dependency_after) is distinct from to_jsonb(dependency_before))
    or (dependency_before.id is null and (dependency_after.version<>1 or dependency_after.created_by is distinct from actor or dependency_after.created_at is distinct from now() or dependency_after.updated_at is distinct from now()))
   then raise exception 'The exact original dependency was not acknowledged' using errcode='40001';end if;
  elsif dependency_after.id is not null then raise exception 'The exact original dependency removal was not acknowledged' using errcode='40001';end if;
  dependency=jsonb_build_object('predecessorId',predecessor,'present',p_operation='dependency_add','record',case when dependency_after.id is null then null else to_jsonb(dependency_after) end);
 end if;
 if actual is distinct from expected or not private.operation_plan_row_valid(actual,case entity when 'project_tasks' then 'tasks' when 'project_milestones' then 'milestones' else 'work_packages' end)
 then raise exception 'The exact original structure row was not acknowledged' using errcode='40001';end if;
 result=jsonb_build_object('id',saved_id,'entity',entity,'version',(actual->>'version')::integer,'planId',plan.id,'planVersion',plan.version,
  'revisionId',p_target->'revisionId','revisionVersion',p_target->'revisionVersion','record',actual,'dependency',dependency);
 v_receipt=jsonb_build_object('organization_id',p_org,'project_id',p_project,'submission_id',p_submission,'operation',p_operation,'target',p_target,'values',p_values,'result',result);
 update private.operation_structure_receipts set receipt=v_receipt,completed_at=now() where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 return v_receipt;
end$$;

do $feed$ declare entry record;begin
 for entry in select * from (values ('private.operation_structure_sources'::regclass,'project'),('private.operation_structure_receipts'::regclass,'project')) x(tab,mode) loop
  insert into private.mobile_project_feed_dependencies(relation,mode) values(entry.tab,entry.mode);
  execute format('create trigger mobile_project_feed_changed after insert or update or delete on %s for each row execute function private.mobile_project_feed_changed(%L)',entry.tab,entry.mode);
  execute format('create trigger mobile_project_feed_truncated after truncate on %s for each statement execute function private.mobile_project_feed_truncated()',entry.tab);
 end loop;
 perform private.mobile_project_feed_enqueue('global');
end$feed$;
revoke all on function private.operation_structure_bump(uuid,uuid,text,uuid,uuid),private.operation_structure_epoch(uuid,text,uuid),
 private.operation_structure_changed(),private.operation_structure_receipt_immutable(),private.operation_structure_entity(text),
 private.operation_structure_scope(uuid,uuid,text),private.operation_structure_assignee(uuid,uuid,uuid),private.operation_structure_label(text,uuid),
 private.operation_structure_commercial(uuid,uuid,text,uuid),private.operation_structure_empty_choices(),private.operation_structure_choices(uuid,uuid,text),
 private.operation_structure_kept(uuid,uuid,public.execution_plans,jsonb),private.operation_structure_source(uuid,uuid,text,public.execution_plans,jsonb,jsonb,jsonb),
 private.operation_structure_original(uuid,text,jsonb,jsonb,uuid),private.operation_structure_sequence(text),private.operation_structure_input(uuid,text,jsonb,jsonb),
 private.operation_structure_reference(text,uuid,jsonb,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.operation_structure_context(uuid,uuid,text),public.operation_structure_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),
 public.operation_structure_commit(uuid,uuid,text,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.operation_structure_context(uuid,uuid,text),public.operation_structure_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),
 public.operation_structure_commit(uuid,uuid,text,jsonb,jsonb,uuid) to authenticated;
do $reset$ declare entries text;targets regclass[]=private.test_reset_targets()||array['private.operation_structure_sources'::regclass,'private.operation_structure_receipts'::regclass];
begin
 select string_agg(quote_literal(format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord) into entries
 from unnest(targets) with ordinality t(target,ord) join pg_class c on c.oid=t.target join pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path='' as $body$ select array[%s]::regclass[] $body$$def$,entries);
end$reset$;
commit;
