-- Retained work orders and measurements wrap the existing canonical writer.
-- Original raw inputs, parent version effects and receipts commit together.
begin;
create table private.operation_work_order_sources (
 organization_id uuid primary key references public.organizations(id) on delete cascade,
 generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0)
);
insert into private.operation_work_order_sources(organization_id) select id from public.organizations;
create table private.operation_work_order_record_sources (
 organization_id uuid not null,project_id uuid not null,work_order_id uuid not null,
 generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0),
 primary key(organization_id,work_order_id),
 foreign key(organization_id,project_id,work_order_id) references public.subcontractor_work_orders(organization_id,project_id,id) on delete cascade
);
insert into private.operation_work_order_record_sources(organization_id,project_id,work_order_id)
 select organization_id,project_id,id from public.subcontractor_work_orders;
create table private.operation_work_order_receipts (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 actor_id uuid not null references public.profiles(id),submission_id uuid not null,project_id uuid not null,
 original jsonb not null check(jsonb_typeof(original)='object'),receipt jsonb,created_at timestamptz not null default now(),completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 check((receipt is null and completed_at is null) or (receipt is not null and completed_at is not null and jsonb_typeof(receipt)='object'))
);
create index operation_work_order_receipts_project on private.operation_work_order_receipts(organization_id,project_id,completed_at);
do $private$
declare tab text;
begin
 foreach tab in array array['operation_work_order_sources','operation_work_order_record_sources','operation_work_order_receipts'] loop
  execute format('alter table private.%I enable row level security',tab);
  execute format('alter table private.%I force row level security',tab);
  execute format('revoke all on private.%I from public,anon,authenticated',tab);
  execute format('create policy %I on private.%I as restrictive for all to anon,authenticated using(false) with check(false)',tab||'_private',tab);
 end loop;
end$private$;
create function private.operation_work_order_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare before_org uuid;after_org uuid;org uuid;
begin
 if tg_op<>'INSERT' then before_org=(to_jsonb(old)->>tg_argv[0])::uuid;end if;
 if tg_op<>'DELETE' then after_org=(to_jsonb(new)->>tg_argv[0])::uuid;end if;
 if tg_table_name='organizations' and tg_op='INSERT' then insert into private.operation_work_order_sources(organization_id) values(after_org);
 else for org in select distinct x from unnest(array[before_org,after_org]) x where x is not null order by x loop
  update private.operation_work_order_sources set generation=case when version=2147483647 then gen_random_uuid() else generation end,
   version=case when version=2147483647 then 1 else version+1 end where organization_id=org;
 end loop;end if;
 if tg_op='DELETE' then return old;else return new;end if;
end$$;
create function private.operation_work_order_record_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare old_row jsonb;new_row jsonb;entry record;work_id uuid;
begin
 if tg_table_name='subcontractor_work_orders' and tg_op='INSERT' then
  insert into private.operation_work_order_record_sources(organization_id,project_id,work_order_id) values(new.organization_id,new.project_id,new.id);
 elsif tg_table_name<>'subcontractor_work_orders' or tg_op<>'DELETE' then
  if tg_op<>'INSERT' then old_row=to_jsonb(old);end if;if tg_op<>'DELETE' then new_row=to_jsonb(new);end if;
  for entry in select distinct (r->>'organization_id')::uuid org,
   (r->>(case when tg_table_name='subcontractor_work_orders' then 'id' when tg_table_name='work_measurement_costs' then 'measurement_id' else 'work_order_id' end))::uuid id
   from unnest(array[old_row,new_row]) r where r is not null order by org,id loop
   work_id=entry.id;
   if tg_table_name='work_measurement_costs' then select work_order_id into work_id from public.work_measurements where organization_id=entry.org and id=entry.id;end if;
   update private.operation_work_order_record_sources set generation=case when version=2147483647 then gen_random_uuid() else generation end,
    version=case when version=2147483647 then 1 else version+1 end where organization_id=entry.org and work_order_id=work_id;
  end loop;
 end if;
 if tg_op='DELETE' then return old;else return new;end if;
end$$;
create function private.operation_work_order_truncated() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update private.operation_work_order_sources set generation=gen_random_uuid(),version=1;
 update private.operation_work_order_record_sources set generation=gen_random_uuid(),version=1;return null;
end$$;
do $dependencies$
declare entry record;
begin
 for entry in select * from (values ('organizations','id'),('projects','organization_id'),('project_execution_members','organization_id'),
  ('execution_plans','organization_id'),('contracts','organization_id'),('vendors','organization_id'),('vendor_execution_profiles','organization_id'),('project_areas','organization_id')) x(tab,col) loop
  execute format('create trigger operation_work_order_changed after insert or update or delete on public.%I for each row execute function private.operation_work_order_changed(%L)',entry.tab,entry.col);
  execute format('create trigger operation_work_order_truncated after truncate on public.%I for each statement execute function private.operation_work_order_truncated()',entry.tab);
 end loop;
 for entry in select unnest(array['subcontractor_work_orders','subcontractor_work_order_costs','work_measurements','work_measurement_costs']) tab loop
  execute format('create trigger operation_work_order_record_changed after insert or update or delete on public.%I for each row execute function private.operation_work_order_record_changed()',entry.tab);
  execute format('create trigger operation_work_order_truncated after truncate on public.%I for each statement execute function private.operation_work_order_truncated()',entry.tab);
 end loop;
end$dependencies$;
create function private.operation_work_order_receipt_immutable() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
  if coalesce(current_setting('business_os.test_reset_org',true),'')=old.organization_id::text and private.owner_test_reset_allowed(old.organization_id) then return old;end if;
  if exists(select 1 from public.projects where organization_id=old.organization_id and id=old.project_id)
   then raise exception 'The original work order receipt is retained' using errcode='40001';end if;return old;
 end if;
 if old.receipt is not null or new.receipt is null or new.completed_at is null
  or to_jsonb(new)-array['receipt','completed_at'] is distinct from to_jsonb(old)-array['receipt','completed_at']
 then raise exception 'The original work order receipt is immutable' using errcode='40001';end if;return new;
end$$;
create trigger operation_work_order_receipt_immutable before update or delete on private.operation_work_order_receipts for each row execute function private.operation_work_order_receipt_immutable();
create function private.operation_work_order_scope(p_org uuid,p_project uuid) returns void language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or p_project is null or not coalesce(private.ops_access(p_org,'subcontractor.view',p_project),false)
 then raise exception 'Work order project unavailable' using errcode='42501';end if;
end$$;
create function private.operation_work_order_base(p_org uuid,p_project uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_array(e.generation,e.version,s.source,s.version,g.marker,auth.uid(),p.id,p.name,p.code,p.status,p.assigned_user_id,current_date,
  private.ops_access(p_org,'work_order.create',p_project),private.ops_access(p_org,'work_order.issue',p_project),private.ops_access(p_org,'work_order.measure',p_project),
  private.ops_access(p_org,'work_order.approve',p_project),private.ops_access(p_org,'cost.execution.view',p_project),private.ops_access(p_org,'execution.view',p_project),private.execution_access(p_org,'vendor.view'))
 from private.operation_work_order_sources e join private.company_settings_sources s on s.organization_id=e.organization_id and s.section='company'
 cross join private.company_settings_global g join public.projects p on p.organization_id=e.organization_id and p.id=p_project
 where e.organization_id=p_org and g.id;
$$;
create function private.operation_work_order_source(p_org uuid,p_project uuid,p_id uuid,p_measurement boolean,p_base jsonb) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare w public.subcontractor_work_orders;m public.work_measurements;epoch private.operation_work_order_record_sources;body jsonb;cost jsonb;
 private_state jsonb;actions jsonb='[]';blockers jsonb='[]';target jsonb;status text;version integer;label text;entity text;cost_access boolean=private.ops_access(p_org,'cost.execution.view',p_project);
begin
 if p_measurement then
  select * into m from public.work_measurements where organization_id=p_org and project_id=p_project and id=p_id;
  if not found then return null;end if;
  select * into w from public.subcontractor_work_orders where organization_id=p_org and project_id=p_project and id=m.work_order_id;
  body=to_jsonb(m);status=m.status;version=m.version;label=w.number||' · '||m.measurement_date::text;entity='work_measurements';
 else
  select * into w from public.subcontractor_work_orders where organization_id=p_org and project_id=p_project and id=p_id;
  body=to_jsonb(w);status=w.status;version=w.version;label=w.number;entity='subcontractor_work_orders';
 end if;
 if w.id is null then return null;end if;
 select * into epoch from private.operation_work_order_record_sources where organization_id=p_org and project_id=p_project and work_order_id=w.id;
 if not found then return null;end if;
 -- Private cost and aggregate state bind the reviewed source, but are never
 -- serialized into a cost-denied workspace or inferred as a public grant.
 select jsonb_build_array(to_jsonb(c),(select jsonb_agg(jsonb_build_array(to_jsonb(mx),to_jsonb(mc)) order by mx.id)
  from public.work_measurements mx left join public.work_measurement_costs mc on mc.organization_id=mx.organization_id and mc.measurement_id=mx.id where mx.organization_id=p_org and mx.work_order_id=w.id))
 into private_state from public.subcontractor_work_order_costs c where c.organization_id=p_org and c.work_order_id=w.id;
 if private_state is null then return null;end if;
 if cost_access then
  if p_measurement then select to_jsonb(c) into cost from public.work_measurement_costs c where organization_id=p_org and measurement_id=m.id;
  else select to_jsonb(c) into cost from public.subcontractor_work_order_costs c where organization_id=p_org and work_order_id=w.id;end if;
 end if;
 if version<=2147483646 and w.version<=2147483646 then
  if p_measurement and w.status<>'cancelled' and private.ops_access(p_org,'work_order.approve',p_project) then
   if status='measured' then actions=actions||'["measurement_verify","measurement_reject"]'::jsonb;
   elsif status='verified' then actions=actions||'["measurement_reject","measurement_certify"]'::jsonb;end if;
  elsif not p_measurement then
   if private.ops_access(p_org,'work_order.issue',p_project) then
    if status='draft' and cost_access then actions=actions||'"work_order_issue"'::jsonb;end if;
    if status not in ('completed','cancelled') and not exists(select 1 from public.work_measurements certified where certified.organization_id=p_org and certified.work_order_id=w.id and certified.status='certified') then actions=actions||'"work_order_cancel"'::jsonb;end if;
   end if;
   if private.ops_access(p_org,'work_order.measure',p_project) then
    if status in ('issued','in_progress','partially_completed') then actions=actions||'"work_order_progress"'::jsonb;end if;
    if status in ('issued','in_progress','partially_completed','completed') then actions=actions||'"work_order_measure"'::jsonb;end if;
   end if;
  end if;
 end if;
 if jsonb_array_length(actions)=0 then blockers='["The current record or permission does not allow another transition."]';end if;
 target=jsonb_build_object('targetId',p_id,'version',version,'context',epoch.generation::text||':'||md5(jsonb_build_array(p_base,epoch.version,body,to_jsonb(w),private_state,actions)::text));
 return jsonb_build_object('target',target,'entity',entity,'label',label,'status',status,'record',body,'workOrder',to_jsonb(w),'cost',cost,'actions',actions,'blockers',blockers);
end$$;
create function public.operation_work_order_context(p_org uuid,p_project uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb;creation jsonb;sources jsonb='[]';source jsonb;plans jsonb='[]';vendors jsonb='[]';areas jsonb='[]';choices jsonb;actions jsonb='[]';blockers jsonb='[]';entry record;problem text;n integer;can_create boolean;
begin
 perform private.operation_work_order_scope(p_org,p_project);base=private.operation_work_order_base(p_org,p_project);
 if base is null then raise exception 'Current work order generation unavailable' using errcode='40001';end if;
 if (select count(*) from (select id from public.subcontractor_work_orders where organization_id=p_org and project_id=p_project union all select id from public.work_measurements where organization_id=p_org and project_id=p_project limit 501) x)>500
 then problem='The complete project work order and measurement inventory exceeds 500 records.';end if;
 if problem is null then for entry in select id,false measurement from public.subcontractor_work_orders where organization_id=p_org and project_id=p_project union all select id,true from public.work_measurements where organization_id=p_org and project_id=p_project order by id loop
  source=private.operation_work_order_source(p_org,p_project,entry.id,entry.measurement,base);
  if source is null then problem='The complete physical work order source could not be confirmed.';exit;end if;
  sources=sources||jsonb_build_array(source);
 end loop;end if;
 can_create=private.ops_access(p_org,'work_order.create',p_project) and private.ops_access(p_org,'cost.execution.view',p_project)
  and private.ops_access(p_org,'execution.view',p_project) and private.execution_access(p_org,'vendor.view');
 if problem is null and can_create then
  select count(*),coalesce(jsonb_agg(jsonb_build_object('id',id,'label',label,'version',version,'currency',currency,'precision',precision) order by id),'[]') into n,plans
   from (select p.id,p.plan_number label,p.version,c.currency,c.precision from public.execution_plans p join public.contracts c on c.organization_id=p.organization_id and c.id=p.contract_id where p.organization_id=p_org and p.project_id=p_project and p.status not in ('completed','cancelled','handed_over') order by p.id limit 501) x;
  if n>500 then problem='The complete execution plan choices exceed 500 records.';end if;
  select count(*),coalesce(jsonb_agg(jsonb_build_object('id',id,'label',label,'version',version) order by id),'[]') into n,vendors
   from (select v.id,v.name label,v.version from public.vendors v join public.vendor_execution_profiles e on e.organization_id=v.organization_id and e.vendor_id=v.id where v.organization_id=p_org and v.status='active' and e.active order by v.id limit 501) x;
  if n>500 then problem='The complete subcontractor choices exceed 500 records.';end if;
 end if;
 if problem is null and private.ops_access(p_org,'execution.view',p_project) then
  select count(*),coalesce(jsonb_agg(jsonb_build_object('id',id,'label',name,'version',version) order by id),'[]') into n,areas
   from (select * from public.project_areas where organization_id=p_org and project_id=p_project and status='active' order by id limit 501) x;
  if n>500 then problem='The complete project area choices exceed 500 records.';end if;
 end if;
 if problem is null then
  choices=jsonb_build_object('plans',plans,'vendors',vendors,'areas',areas);
  if can_create and jsonb_array_length(plans)>0 and jsonb_array_length(vendors)>0 then actions='["work_order_create"]';
  else blockers='["Current work order, cost, execution and vendor access with eligible plans and subcontractors is required."]';end if;
  creation=jsonb_build_object('target',jsonb_build_object('targetId',null,'version',0,'context',(base->>0)||':'||md5(jsonb_build_array(base,choices,actions)::text)),
   'entity','subcontractor_work_orders','label','New work order','status','new','record',null,'workOrder',null,'cost',null,'actions',actions,'blockers',blockers);
  if octet_length(jsonb_build_array(creation,sources,choices)::text)>1048576 then problem='The complete work order source exceeds the retained workspace capacity.';end if;
 end if;
 if problem is not null then return jsonb_build_object('organization_id',p_org,'project_id',p_project,'actor_id',auth.uid(),'complete',false,'can_submit',false,'creation',null,'sources','[]'::jsonb,'choices',jsonb_build_object('plans','[]'::jsonb,'vendors','[]'::jsonb,'areas','[]'::jsonb),'reason',problem);end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'actor_id',auth.uid(),'complete',true,'can_submit',jsonb_array_length(actions)>0 or exists(select 1 from jsonb_array_elements(sources) x where jsonb_array_length(x->'actions')>0),'creation',creation,'sources',sources,'choices',choices,'reason',null);
end$$;
create function private.operation_work_order_fields(p_operation text) returns text[] language sql immutable set search_path='' as $$
 select case p_operation when 'work_order_create' then array['plan_id','vendor_id','area_id','title','scope','unit','quantity','agreed_amount','planned_start','planned_end','notes']
 when 'work_order_issue' then array[]::text[] when 'work_order_progress' then array['completed_percentage','accepted_percentage']
 when 'work_order_measure' then array['quantity','area_id','measurement_date','note']
 when 'work_order_cancel' then array['reason'] when 'measurement_verify' then array['reason'] when 'measurement_reject' then array['reason'] when 'measurement_certify' then array['reason'] end;
$$;
create function private.operation_work_order_original(p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid) returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare fields text[]=private.operation_work_order_fields(p_operation);key text;pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
 if p_project is null or p_submission is null or fields is null or jsonb_typeof(p_target) is distinct from 'object' or jsonb_typeof(p_values) is distinct from 'object'
  or not(p_target ?& array['targetId','version','context']) or p_target-array['targetId','version','context']<>'{}'
  or jsonb_typeof(p_target->'version') is distinct from 'number' or (p_target->>'version')!~'^(0|[1-9][0-9]{0,9})$' or (p_target->>'version')::bigint>2147483647
  or jsonb_typeof(p_target->'context') is distinct from 'string' or (p_target->>'context')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$'
  or not(p_values ?& fields) or p_values-fields<>'{}' or octet_length(p_values::text)>131072
 then raise exception 'Invalid original work order command' using errcode='22023';end if;
 if p_operation='work_order_create' then
  if p_target->'targetId'<>'null'::jsonb or p_target->>'version'<>'0' then raise exception 'Creation requires its reviewed project source' using errcode='22023';end if;
 elsif jsonb_typeof(p_target->'targetId') is distinct from 'string' or (p_target->>'targetId')!~pattern or (p_target->>'version')::bigint=0
 then raise exception 'Transition requires its physical record' using errcode='22023';end if;
 foreach key in array fields loop
  if jsonb_typeof(p_values->key) is distinct from 'string' or private.project_stage_field_utf16(p_values->>key)>(case when key in ('title','scope','unit','notes','note','reason') then 32768 else 128 end)
  then raise exception 'Invalid retained work order text' using errcode='22023';end if;
 end loop;
 return jsonb_build_object('operation',p_operation,'projectId',p_project,'target',p_target,'values',p_values,'submissionId',p_submission);
end$$;
create function public.operation_work_order_receipt_read(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare original jsonb;stored private.operation_work_order_receipts;
begin
 original=private.operation_work_order_original(p_project,p_operation,p_target,p_values,p_submission);perform private.operation_work_order_scope(p_org,p_project);
 select * into stored from private.operation_work_order_receipts where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id<>p_project or stored.original is distinct from original then raise exception 'The original work order command changed' using errcode='22023';end if;
 if stored.receipt is null then raise exception 'The original work order is not yet confirmed' using errcode='40001';end if;
 return stored.receipt;
end$$;
create function public.operation_work_order_commit(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare original jsonb;v_receipt jsonb;context jsonb;source jsonb;canonical jsonb='{}';field text;value text;operation text;target_id uuid=(p_target->>'targetId')::uuid;order_id uuid;saved_id uuid;body jsonb;parent jsonb;expected text;actor uuid=auth.uid();w public.subcontractor_work_orders;m public.work_measurements;before_order public.subcontractor_work_orders;cost public.subcontractor_work_order_costs;mc public.work_measurement_costs;c public.contracts;plan public.execution_plans;used numeric;used_amount numeric;expected_amount numeric;n numeric;pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
 original=private.operation_work_order_original(p_project,p_operation,p_target,p_values,p_submission);
 v_receipt=public.operation_work_order_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);if v_receipt is not null then return v_receipt;end if;
 perform 1 from private.company_settings_global where id for share;
 perform 1 from public.organizations where id=p_org for update;if not found then raise exception 'Work order company unavailable' using errcode='42501';end if;
 v_receipt=public.operation_work_order_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);if v_receipt is not null then return v_receipt;end if;
 begin
  perform 1 from public.projects where organization_id=p_org and id=p_project for key share nowait;
  perform 1 from public.organization_memberships where organization_id=p_org and user_id=actor for key share nowait;
  perform 1 from public.profiles where id=actor for key share nowait;
  if p_operation='work_order_create' then
   if (p_values->>'plan_id')!~*pattern or (p_values->>'vendor_id')!~*pattern then raise exception 'Choose valid work order references' using errcode='22023';end if;
   perform 1 from public.execution_plans where organization_id=p_org and project_id=p_project and id=(p_values->>'plan_id')::uuid for update nowait;
   perform 1 from public.vendors where organization_id=p_org and id=(p_values->>'vendor_id')::uuid for update nowait;
   perform 1 from public.vendor_execution_profiles where organization_id=p_org and vendor_id=(p_values->>'vendor_id')::uuid for update nowait;
  else
   if p_operation like 'measurement_%' then select work_order_id into order_id from public.work_measurements where organization_id=p_org and project_id=p_project and id=target_id;else order_id=target_id;end if;
   select * into before_order from public.subcontractor_work_orders where organization_id=p_org and project_id=p_project and id=order_id for update nowait;
   if before_order.id is null then raise exception 'The work order source is unavailable' using errcode='40001';end if;
   perform 1 from public.work_measurements where organization_id=p_org and work_order_id=order_id order by id for update nowait;
   perform 1 from public.work_measurement_costs where organization_id=p_org and measurement_id in (select id from public.work_measurements where organization_id=p_org and work_order_id=order_id) order by id for update nowait;
   select * into cost from public.subcontractor_work_order_costs where organization_id=p_org and work_order_id=order_id for update nowait;
   perform 1 from public.execution_plans where organization_id=p_org and id=before_order.plan_id for update nowait;
   perform 1 from public.vendors where organization_id=p_org and id=before_order.vendor_id for update nowait;
   perform 1 from public.vendor_execution_profiles where organization_id=p_org and vendor_id=before_order.vendor_id for update nowait;
  end if;
  perform 1 from public.contracts where organization_id=p_org and id in (select contract_id from public.execution_plans where organization_id=p_org and id=case when p_operation='work_order_create' then (p_values->>'plan_id')::uuid else before_order.plan_id end) for update nowait;
  if p_values ? 'area_id' and p_values->>'area_id'<>'' then
   if (p_values->>'area_id')!~*pattern then raise exception 'Choose a valid project area' using errcode='22023';end if;
   perform 1 from public.project_areas where organization_id=p_org and project_id=p_project and id=(p_values->>'area_id')::uuid for update nowait;
   if not found then raise exception 'Choose an area from this project' using errcode='42501';end if;
  end if;
 exception when lock_not_available then raise exception 'The work order or its authority is changing. Review the retained original.' using errcode='40001';end;
 perform 1 from private.operation_work_order_sources where organization_id=p_org for update;
 if p_operation<>'work_order_create' then perform 1 from private.operation_work_order_record_sources where organization_id=p_org and work_order_id=order_id for update;end if;
 context=public.operation_work_order_context(p_org,p_project);
 if context->'complete' is distinct from 'true'::jsonb then raise exception 'Review the complete current work order inventory' using errcode='40001';end if;
 if p_operation='work_order_create' then source=context->'creation';else select x into source from jsonb_array_elements(context->'sources') x where x->'target'->>'targetId'=target_id::text;end if;
 if source is null or source->'target' is distinct from p_target then raise exception 'The original work order source changed' using errcode='40001';end if;
 if not(source->'actions' ? p_operation) then raise exception 'Current permission or record state does not allow this action' using errcode='42501';end if;
 if (p_target->>'version')::integer>2147483646 then raise exception 'The record version cannot accept another command' using errcode='40001';end if;
 foreach field in array private.operation_work_order_fields(p_operation) loop
  value=p_values->>field;
  if value<>'' then
   if field in ('plan_id','vendor_id','area_id') then
    if value!~*pattern then raise exception 'Invalid selected reference' using errcode='22023';end if;
    canonical=canonical||jsonb_build_object(field,value::uuid);
   elsif field in ('planned_start','planned_end','measurement_date') then
    if value!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or value<'0001-01-01' then raise exception 'Invalid calendar date' using errcode='22023';end if;
    perform value::date;canonical=canonical||jsonb_build_object(field,value);
   else
    if length(value)>10000 then raise exception 'Canonical work order text exceeds its limit' using errcode='22023';end if;
    canonical=canonical||jsonb_build_object(field,value);
   end if;
  end if;
 end loop;
 if p_operation='work_order_create' then
  if not exists(select 1 from jsonb_array_elements(context->'choices'->'plans') x where x->>'id'=canonical->>'plan_id')
   or not exists(select 1 from jsonb_array_elements(context->'choices'->'vendors') x where x->>'id'=canonical->>'vendor_id')
   or length(private.company_settings_js_trim(coalesce(canonical->>'title','')))=0 or length(private.company_settings_js_trim(coalesce(canonical->>'unit','')))=0
   or length(btrim(coalesce(canonical->>'scope',''))) not between 3 and 10000
  then raise exception 'Complete the current plan, subcontractor, title, scope and unit' using errcode='22023';end if;
  select p.* into plan from public.execution_plans p where p.organization_id=p_org and p.id=(canonical->>'plan_id')::uuid;
 else select p.* into plan from public.execution_plans p where p.organization_id=p_org and p.id=before_order.plan_id;
  canonical=canonical||jsonb_build_object('id',target_id,'version',p_target->'version');end if;
 select * into c from public.contracts where organization_id=p_org and id=plan.contract_id;
 if canonical ? 'area_id' and not exists(select 1 from jsonb_array_elements(context->'choices'->'areas') x where x->>'id'=canonical->>'area_id')
 then raise exception 'Review the selected project area' using errcode='42501';end if;
 if p_operation='work_order_measure' and length(btrim(coalesce(canonical->>'note',''))) not between 3 and 3000 then raise exception 'A complete measurement note is required' using errcode='22023';end if;
 if p_operation in ('work_order_cancel','measurement_verify','measurement_reject','measurement_certify') and length(btrim(coalesce(canonical->>'reason','')))<3 then raise exception 'A complete decision reason is required' using errcode='22023';end if;
 foreach field in array array['title','scope','unit','note','reason'] loop
  if canonical ? field and length(private.company_settings_js_trim(canonical->>field))=0 then raise exception 'A complete nonblank field is required' using errcode='22023';end if;
 end loop;
 foreach field in array array['quantity','agreed_amount','completed_percentage','accepted_percentage'] loop
  if field=any(private.operation_work_order_fields(p_operation)) then
   value=canonical->>field;
   if value is null or value!~'^-?[0-9]+(\.[0-9]{1,6})?$' or length(value)>26 then raise exception 'Enter a complete decimal value' using errcode='22023';end if;
   n=private.execution_decimal(value);
  end if;
 end loop;
 if octet_length(canonical::text)>30000 then raise exception 'The canonical work order command is too large' using errcode='22023';end if;
 if p_operation='work_order_measure' then
  select coalesce(sum(mx.quantity::numeric),0),coalesce(sum(cx.amount::numeric),0) into used,used_amount from public.work_measurements mx join public.work_measurement_costs cx on cx.measurement_id=mx.id where mx.work_order_id=order_id and mx.status<>'rejected';
  expected_amount=greatest(0,round(cost.agreed_amount::numeric*(used+(canonical->>'quantity')::numeric)/before_order.quantity::numeric,c.precision)-used_amount);
 end if;
 insert into private.operation_work_order_receipts(organization_id,actor_id,submission_id,project_id,original) values(p_org,actor,p_submission,p_project,original);
 operation=case when p_operation like 'work_order_%' then substring(p_operation from 12) else substring(p_operation from 13) end;
 saved_id=public.operations_work_order(p_org,operation,canonical);
 if p_operation like 'measurement_%' or p_operation='work_order_measure' then
  select * into m from public.work_measurements where organization_id=p_org and project_id=p_project and id=saved_id;
  select * into w from public.subcontractor_work_orders where organization_id=p_org and project_id=p_project and id=m.work_order_id;
  expected=case p_operation when 'work_order_measure' then 'measured' when 'measurement_verify' then 'verified' when 'measurement_reject' then 'rejected' else 'certified' end;
  if m.id is null or w.id is distinct from before_order.id or m.status is distinct from expected
   or m.version<>(case when p_operation='work_order_measure' then 1 else (p_target->>'version')::integer+1 end)
   or w.version<>before_order.version+(case when p_operation='work_order_measure' then 1 else 0 end)
  then raise exception 'The canonical measurement and parent version were not confirmed' using errcode='40001';end if;
  if p_operation='work_order_measure' then
   select * into mc from public.work_measurement_costs where organization_id=p_org and project_id=p_project and measurement_id=m.id;
   if exists(select 1 from jsonb_array_elements(context->'sources') x where x->'target'->>'targetId'=m.id::text)
    or m.quantity::numeric<>(canonical->>'quantity')::numeric or m.unit<>w.unit or m.area_id is distinct from (canonical->>'area_id')::uuid
    or m.measurement_date<>coalesce((canonical->>'measurement_date')::date,current_date) or m.note is distinct from canonical->>'note' or m.created_by is distinct from actor
    or mc.id is null or mc.amount::numeric<>expected_amount or mc.currency<>cost.currency or mc.unit_rate<>cost.unit_rate
    or to_jsonb(w)-array['version','updated_at'] is distinct from to_jsonb(before_order)-array['version','updated_at']
   then raise exception 'The exact new measurement was not confirmed' using errcode='40001';end if;
  else
   if m.id<>target_id or m.decision_reason is distinct from canonical->>'reason'
    or to_jsonb(m)-array['status','version','decision_reason','certified_by','certified_at','updated_at'] is distinct from (source->'record')-array['status','version','decision_reason','certified_by','certified_at','updated_at']
    or to_jsonb(w) is distinct from to_jsonb(before_order)
    or (p_operation='measurement_certify' and (m.certified_by is distinct from actor or m.certified_at is null))
    or (p_operation<>'measurement_certify' and (m.certified_by is not null or m.certified_at is not null))
   then raise exception 'The exact measurement decision was not confirmed' using errcode='40001';end if;
  end if;body=to_jsonb(m);
 else
  select * into w from public.subcontractor_work_orders where organization_id=p_org and project_id=p_project and id=saved_id;
  expected=case p_operation when 'work_order_create' then 'draft' when 'work_order_issue' then 'issued' when 'work_order_cancel' then 'cancelled'
   else case when (canonical->>'completed_percentage')::numeric=100 and (canonical->>'accepted_percentage')::numeric=100 then 'completed' when (canonical->>'completed_percentage')::numeric>0 then 'partially_completed' else 'in_progress' end end;
  if w.id is null or w.status<>expected or w.version<>(p_target->>'version')::integer+1 or (p_operation<>'work_order_create' and w.id<>target_id)
  then raise exception 'The canonical work order was not confirmed' using errcode='40001';end if;
  if p_operation='work_order_create' then
   select * into cost from public.subcontractor_work_order_costs where organization_id=p_org and work_order_id=w.id;
   if exists(select 1 from jsonb_array_elements(context->'sources') x where x->'target'->>'targetId'=w.id::text)
    or w.plan_id<>(canonical->>'plan_id')::uuid or w.vendor_id<>(canonical->>'vendor_id')::uuid or w.area_id is distinct from (canonical->>'area_id')::uuid
    or w.title is distinct from canonical->>'title' or w.scope is distinct from canonical->>'scope' or w.unit is distinct from canonical->>'unit' or w.quantity::numeric<>(canonical->>'quantity')::numeric
    or w.notes<>coalesce(canonical->>'notes','') or w.planned_start is distinct from (canonical->>'planned_start')::date or w.planned_end is distinct from (canonical->>'planned_end')::date or w.created_by is distinct from actor
    or w.document_snapshot is not null or w.actual_start is not null or w.actual_end is not null or w.completed_percentage<>'0' or w.accepted_percentage<>'0'
    or cost.id is null or cost.agreed_amount::numeric<>(canonical->>'agreed_amount')::numeric or cost.currency<>c.currency or cost.unit_rate::numeric<>round((canonical->>'agreed_amount')::numeric/w.quantity::numeric,6)
   then raise exception 'The exact new work order and cost were not confirmed' using errcode='40001';end if;
  elsif p_operation='work_order_progress' then
   if w.completed_percentage::numeric<>(canonical->>'completed_percentage')::numeric or w.accepted_percentage::numeric<>(canonical->>'accepted_percentage')::numeric
    or w.actual_start is distinct from coalesce(before_order.actual_start,current_date) or w.actual_end is distinct from (case when expected='completed' then current_date else null end)
    or to_jsonb(w)-array['status','version','completed_percentage','accepted_percentage','actual_start','actual_end','updated_at'] is distinct from to_jsonb(before_order)-array['status','version','completed_percentage','accepted_percentage','actual_start','actual_end','updated_at']
   then raise exception 'The exact work order progress was not confirmed' using errcode='40001';end if;
  elsif p_operation='work_order_issue' then
   if w.document_snapshot is distinct from private.execution_document_header(p_org,p_project)||jsonb_build_object('number',w.number,'kind','work_order','date',current_date,'title',w.title,'scope',w.scope,'unit',w.unit,'quantity',w.quantity,'vendor',(select jsonb_build_object('name',name,'legal_name',legal_name,'billing_address',billing_address) from public.vendors where id=w.vendor_id))
    or to_jsonb(w)-array['status','version','document_snapshot','updated_at'] is distinct from to_jsonb(before_order)-array['status','version','document_snapshot','updated_at']
   then raise exception 'The exact issued document was not confirmed' using errcode='40001';end if;
  elsif to_jsonb(w)-array['status','version','updated_at'] is distinct from to_jsonb(before_order)-array['status','version','updated_at']
   then raise exception 'The exact work order cancellation was not confirmed' using errcode='40001';end if;
  body=to_jsonb(w);
 end if;
 -- Costs are verified in this transaction; receipts expose only the public
 -- physical result and its exact parent effect, never newly disclosed costs.
 parent=to_jsonb(w);
 v_receipt=jsonb_build_object('organization_id',p_org,'actor_id',actor,'project_id',p_project,'submission_id',p_submission,'operation',p_operation,'target',p_target,'values',p_values,
  'result',jsonb_build_object('id',saved_id,'entity',case when p_operation like 'measurement_%' or p_operation='work_order_measure' then 'work_measurements' else 'subcontractor_work_orders' end,'version',body->'version','status',body->'status','record',body,'workOrder',parent));
 if octet_length(v_receipt::text)>2097152 then raise exception 'The complete original receipt exceeds retained capacity' using errcode='22023';end if;
 update private.operation_work_order_receipts set receipt=v_receipt,completed_at=now() where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 return v_receipt;
end$$;
-- Resolve PL/pgSQL names explicitly when assigning the original receipt.
do $feed$
declare entry record;
begin
 for entry in select * from (values ('private.operation_work_order_sources'::regclass,'tenant'),('private.operation_work_order_record_sources'::regclass,'project'),('private.operation_work_order_receipts'::regclass,'project')) x(tab,mode) loop
  insert into private.mobile_project_feed_dependencies(relation,mode) values(entry.tab,entry.mode);
  execute format('create trigger mobile_project_feed_changed after insert or update or delete on %s for each row execute function private.mobile_project_feed_changed(%L)',entry.tab,entry.mode);
  execute format('create trigger mobile_project_feed_truncated after truncate on %s for each statement execute function private.mobile_project_feed_truncated()',entry.tab);
 end loop;
 perform private.mobile_project_feed_enqueue('global');
end$feed$;
create trigger operation_work_order_receipts_reset before truncate on private.operation_work_order_receipts for each statement execute function private.company_settings_global_changed();
revoke all on function private.operation_work_order_changed(),private.operation_work_order_record_changed(),private.operation_work_order_truncated(),private.operation_work_order_receipt_immutable(),private.operation_work_order_scope(uuid,uuid),private.operation_work_order_base(uuid,uuid),private.operation_work_order_source(uuid,uuid,uuid,boolean,jsonb),private.operation_work_order_fields(text),private.operation_work_order_original(uuid,text,jsonb,jsonb,uuid) from public,anon,authenticated;
revoke all on function public.operation_work_order_context(uuid,uuid),public.operation_work_order_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),public.operation_work_order_commit(uuid,uuid,text,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.operation_work_order_context(uuid,uuid),public.operation_work_order_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),public.operation_work_order_commit(uuid,uuid,text,jsonb,jsonb,uuid) to authenticated;
do $reset$
declare entries text;targets regclass[]=private.test_reset_targets()||array['private.operation_work_order_record_sources'::regclass,'private.operation_work_order_receipts'::regclass];
begin
 select string_agg(quote_literal(format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord) into entries from unnest(targets) with ordinality t(target,ord) join pg_class c on c.oid=t.target join pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path='' as $body$ select array[%s]::regclass[] $body$$def$,entries);
end$reset$;
commit;
