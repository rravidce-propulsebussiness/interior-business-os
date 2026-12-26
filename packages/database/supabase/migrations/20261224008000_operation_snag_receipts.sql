-- Retained snags use the existing canonical create/assign/transition writer.
-- Only creation binds the private approved-handover dependency. Assignment
-- references are individually captured; unrelated snags never invalidate it.
begin;
create table private.operation_snag_global(id boolean primary key default true check(id),marker uuid not null default gen_random_uuid());
insert into private.operation_snag_global(id) values(true);
-- Organization/team settings survive an owner business-data reset.
create table private.operation_snag_company_sources(
 organization_id uuid not null references public.organizations(id) on delete cascade,
 kind text not null check(kind in ('authority','actor','member')),id uuid not null,
 generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0),primary key(organization_id,kind,id)
);
create table private.operation_snag_sources(
 organization_id uuid not null references public.organizations(id) on delete cascade,project_id uuid not null,
 kind text not null check(kind in ('project','project_member','record','handover')),id uuid not null,
 generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0),
 nonce text not null default encode(extensions.gen_random_bytes(32),'hex') check(nonce ~ '^[0-9a-f]{64}$'),
 primary key(organization_id,kind,id),foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade
);
-- Vendors are resettable business data, not retained company authority.
create table private.operation_snag_vendor_sources(
 organization_id uuid not null references public.organizations(id) on delete cascade,id uuid not null,
 generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0),primary key(organization_id,id)
);
create table private.operation_snag_receipts(
 organization_id uuid not null references public.organizations(id) on delete cascade,actor_id uuid not null references public.profiles(id),submission_id uuid not null,project_id uuid not null,
 original jsonb not null check(jsonb_typeof(original)='object'),receipt jsonb,created_at timestamptz not null default now(),completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 check((receipt is null and completed_at is null) or (receipt is not null and completed_at is not null and jsonb_typeof(receipt)='object'))
);
create index operation_snag_sources_project on private.operation_snag_sources(organization_id,project_id,kind);
create index operation_snag_receipts_project on private.operation_snag_receipts(organization_id,project_id,completed_at);
create index operation_snag_events_target on public.project_execution_events(organization_id,project_id,entity,entity_id,action);
do $tables$ declare tab text;begin
 foreach tab in array array['operation_snag_global','operation_snag_company_sources','operation_snag_sources','operation_snag_vendor_sources','operation_snag_receipts'] loop
  execute format('alter table private.%I enable row level security',tab);execute format('alter table private.%I force row level security',tab);
  execute format('revoke all on private.%I from public,anon,authenticated',tab);
  execute format('create policy snag_private on private.%I as restrictive for all to anon,authenticated using(false) with check(false)',tab);
 end loop;
end$tables$;
create function private.operation_snag_bump(p_org uuid,p_project uuid,p_kind text,p_id uuid) returns void language plpgsql security definer set search_path='' as $$begin
 if p_id is null or not exists(select 1 from public.organizations where id=p_org) or p_project is not null and not exists(select 1 from public.projects where organization_id=p_org and id=p_project) then return;end if;
 if p_kind='vendor' then
  insert into private.operation_snag_vendor_sources(organization_id,id) values(p_org,p_id) on conflict(organization_id,id) do update set
   generation=case when operation_snag_vendor_sources.version=2147483647 then gen_random_uuid() else operation_snag_vendor_sources.generation end,
   version=case when operation_snag_vendor_sources.version=2147483647 then 1 else operation_snag_vendor_sources.version+1 end;
 elsif p_project is null then
  insert into private.operation_snag_company_sources(organization_id,kind,id) values(p_org,p_kind,p_id) on conflict(organization_id,kind,id) do update set
   generation=case when operation_snag_company_sources.version=2147483647 then gen_random_uuid() else operation_snag_company_sources.generation end,
   version=case when operation_snag_company_sources.version=2147483647 then 1 else operation_snag_company_sources.version+1 end;
 else
  insert into private.operation_snag_sources(organization_id,project_id,kind,id) values(p_org,p_project,p_kind,p_id) on conflict(organization_id,kind,id) do update set project_id=excluded.project_id,
   generation=case when operation_snag_sources.version=2147483647 then gen_random_uuid() else operation_snag_sources.generation end,
   version=case when operation_snag_sources.version=2147483647 then 1 else operation_snag_sources.version+1 end,
   -- A successful creation reveals its epoch's nonce. A later handover
   -- dependency must receive a new private nonce before its source is exposed.
   nonce=case when p_kind='handover' then encode(extensions.gen_random_bytes(32),'hex') else operation_snag_sources.nonce end;
 end if;
end$$;

create function private.operation_snag_epoch(p_org uuid,p_kind text,p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_array(generation,version) from private.operation_snag_company_sources where organization_id=p_org and kind=p_kind and id=p_id
 union all select jsonb_build_array(generation,version) from private.operation_snag_sources where organization_id=p_org and kind=p_kind and id=p_id
 union all select jsonb_build_array(generation,version) from private.operation_snag_vendor_sources where organization_id=p_org and p_kind='vendor' and id=p_id;
$$;
create function private.operation_snag_global_changed() returns trigger language plpgsql security definer set search_path='' as $$begin
 update private.operation_snag_global set marker=gen_random_uuid() where id;return null;
end$$;
create function private.operation_snag_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare prior jsonb;following jsonb;r jsonb;org uuid;project uuid;person uuid;entry record;k text;
begin
 if tg_op<>'INSERT' then prior=to_jsonb(old);end if;if tg_op<>'DELETE' then following=to_jsonb(new);end if;
 for r in select distinct x from unnest(array[prior,following])x where x is not null order by x loop
  org=(r->>'organization_id')::uuid;project=(r->>'project_id')::uuid;
  if tg_table_name='profiles' then
   person=(r->>'id')::uuid;
   for entry in select organization_id from public.organization_memberships where user_id=person order by organization_id loop
    if tg_op<>'UPDATE' or prior->'status' is distinct from following->'status' then perform private.operation_snag_bump(entry.organization_id,null,'actor',person);end if;
    if tg_op<>'UPDATE' or prior->'status' is distinct from following->'status' or prior->'full_name' is distinct from following->'full_name' then perform private.operation_snag_bump(entry.organization_id,null,'member',person);end if;
   end loop;
  elsif tg_table_name='organizations' then org=(r->>'id')::uuid;perform private.operation_snag_bump(org,null,'authority',org);
  elsif tg_table_name='projects' then
   project=(r->>'id')::uuid;
   if tg_op<>'UPDATE' or prior->'assigned_user_id' is distinct from following->'assigned_user_id' or prior->'organization_id' is distinct from following->'organization_id' then perform private.operation_snag_bump(org,project,'project',project);end if;
   if tg_op='INSERT' then perform private.operation_snag_bump(org,project,'handover',project);end if;
  elsif tg_table_name='project_execution_members' then
   perform private.operation_snag_bump(org,project,'project_member',(r->>'id')::uuid);perform private.operation_snag_bump(org,null,'member',(r->>'user_id')::uuid);
  elsif tg_table_name='project_snags' then perform private.operation_snag_bump(org,project,'record',(r->>'id')::uuid);
  elsif tg_table_name='handover_records' then
   if r->>'status'='approved' and (tg_op<>'UPDATE' or prior->'status' is distinct from following->'status' or prior->'project_id' is distinct from following->'project_id' or prior->'organization_id' is distinct from following->'organization_id') then perform private.operation_snag_bump(org,project,'handover',project);end if;
  elsif tg_table_name='vendors' then perform private.operation_snag_bump(org,null,'vendor',(r->>'id')::uuid);
  elsif tg_table_name='organization_memberships' then
   foreach k in array array['actor','member'] loop perform private.operation_snag_bump(org,null,k,(r->>'user_id')::uuid);end loop;
  elsif tg_table_name='membership_roles' then
   select user_id into person from public.organization_memberships where organization_id=org and id=(r->>'membership_id')::uuid;
   foreach k in array array['actor','member'] loop perform private.operation_snag_bump(org,null,k,person);end loop;
  else perform private.operation_snag_bump(org,null,'authority',org);
  end if;
 end loop;
 if tg_op='DELETE' then return old;else return new;end if;
end$$;
insert into private.operation_snag_company_sources(organization_id,kind,id) select id,'authority',id from public.organizations;
insert into private.operation_snag_company_sources(organization_id,kind,id) select organization_id,k,user_id from public.organization_memberships cross join unnest(array['actor','member'])k;
insert into private.operation_snag_sources(organization_id,project_id,kind,id) select organization_id,id,k,id from public.projects cross join unnest(array['project','handover'])k;
insert into private.operation_snag_sources(organization_id,project_id,kind,id) select organization_id,project_id,'project_member',id from public.project_execution_members;
insert into private.operation_snag_sources(organization_id,project_id,kind,id) select organization_id,project_id,'record',id from public.project_snags;
insert into private.operation_snag_vendor_sources(organization_id,id) select organization_id,id from public.vendors;
do $dependencies$ declare tab text;begin
 foreach tab in array array['organizations','projects','profiles','project_execution_members','project_snags','handover_records','vendors','organization_memberships','membership_roles','roles','role_permissions','branches','organization_entitlements'] loop
  execute format('create trigger operation_snag_changed after insert or update or delete on public.%I for each row execute function private.operation_snag_changed()',tab);
  execute format('create trigger operation_snag_truncated before truncate on public.%I for each statement execute function private.operation_snag_global_changed()',tab);
 end loop;
 foreach tab in array array['permissions','modules','plans','plan_modules'] loop
  execute format('create trigger operation_snag_catalog before insert or update or delete or truncate on public.%I for each statement execute function private.operation_snag_global_changed()',tab);
 end loop;
 foreach tab in array array['operation_snag_sources','operation_snag_company_sources','operation_snag_vendor_sources','operation_snag_receipts'] loop
  execute format('create trigger operation_snag_reset before truncate on private.%I for each statement execute function private.operation_snag_global_changed()',tab);
 end loop;
end$dependencies$;
create function private.operation_snag_receipt_immutable() returns trigger language plpgsql security definer set search_path='' as $$begin
 if tg_op='DELETE' then
  if coalesce(current_setting('business_os.test_reset_org',true),'')=old.organization_id::text and private.owner_test_reset_allowed(old.organization_id) then return old;end if;
  if exists(select 1 from public.projects where organization_id=old.organization_id and id=old.project_id) then raise exception 'The original snag receipt is retained' using errcode='40001';end if;return old;
 end if;
 if old.receipt is not null or new.receipt is null or new.completed_at is null or to_jsonb(new)-array['receipt','completed_at'] is distinct from to_jsonb(old)-array['receipt','completed_at'] then raise exception 'The original snag receipt is immutable' using errcode='40001';end if;return new;
end$$;
create trigger operation_snag_receipt_immutable before update or delete on private.operation_snag_receipts for each row execute function private.operation_snag_receipt_immutable();
create function private.operation_snag_scope(p_org uuid,p_project uuid) returns void language plpgsql stable security definer set search_path='' as $$begin
 if auth.uid() is null or p_project is null or not coalesce(private.ops_access(p_org,'snag.view',p_project),false) then raise exception 'Snag project unavailable' using errcode='42501';end if;
end$$;
create function private.operation_snag_policy() returns jsonb language sql immutable set search_path='' as $$
 select '{"creationTitle":"javascript_trim","blankResolution":"keep_existing","blankVerification":"keep_existing","blankAssignment":"clear","canClearEvidence":false,"canEditCreationReferences":false}'::jsonb;
$$;
create function private.operation_snag_permission(p_operation text) returns text language sql immutable set search_path='' as $$
 select case when p_operation='snag_assign' then 'snag.assign' when p_operation in ('snag_verified','snag_closed','snag_reopened') then 'snag.verify' else 'snag.create' end;
$$;
create function private.operation_snag_allowed(p_status text,p_operation text) returns boolean language sql immutable set search_path='' as $$
 select case p_operation when 'snag_assign' then p_status not in ('verified','closed')
 when 'snag_in_progress' then p_status in ('open','assigned','reopened') when 'snag_ready_for_review' then p_status='in_progress'
 when 'snag_verified' then p_status='ready_for_review' when 'snag_closed' then p_status='verified'
 when 'snag_reopened' then p_status in ('ready_for_review','verified','closed') else false end;
$$;
create function private.operation_snag_base(p_org uuid,p_project uuid,p_operation text) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_array(p_org,p_project,auth.uid(),p_operation,g.marker,private.operation_snag_epoch(p_org,'authority',p_org),private.operation_snag_epoch(p_org,'actor',auth.uid()),private.operation_snag_epoch(p_org,'project',p_project),
  (select coalesce(jsonb_agg(jsonb_build_array(m.id,m.active,private.operation_snag_epoch(p_org,'project_member',m.id)) order by m.id),'[]') from public.project_execution_members m where m.organization_id=p_org and m.project_id=p_project and m.user_id=auth.uid()),
  private.ops_access(p_org,'snag.view',p_project),private.ops_access(p_org,private.operation_snag_permission(p_operation),p_project),
  case when p_operation='snag_assign' then jsonb_build_array(private.is_active_user(),private.execution_access(p_org,'vendor.view')) else null end)
 from private.operation_snag_global g where g.id and private.operation_snag_epoch(p_org,'authority',p_org) is not null and private.operation_snag_epoch(p_org,'actor',auth.uid()) is not null and private.operation_snag_epoch(p_org,'project',p_project) is not null;
$$;
create function private.operation_snag_commitment(p_nonce text,p_inputs text) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('version',1,'sha256',encode(extensions.digest(convert_to(E'operation-snag-post-handover-v1\n'||p_nonce||E'\n'||p_inputs,'UTF8'),'sha256'),'hex'));
$$;
create function private.operation_snag_creation(p_org uuid,p_project uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb=private.operation_snag_base(p_org,p_project,'snag_create');epoch jsonb=private.operation_snag_epoch(p_org,'handover',p_project);inputs jsonb;nonce text;commitment jsonb;allowed boolean;begin
 if base is null or epoch is null then return null;end if;
 inputs=jsonb_build_object('post_handover',exists(select 1 from public.handover_records where organization_id=p_org and project_id=p_project and status='approved'));
 select e.nonce into nonce from private.operation_snag_sources e where organization_id=p_org and kind='handover' and id=p_project;
 commitment=private.operation_snag_commitment(nonce,inputs::text);allowed=private.ops_access(p_org,'snag.create',p_project);
 return jsonb_build_object('context',(epoch->>0)||':'||md5(jsonb_build_array(base,epoch,commitment)::text),'canCreate',allowed,'blockers',case when allowed then '[]'::jsonb else '["Current snag creation permission is required."]'::jsonb end,'postHandoverCommitment',commitment);
end$$;
create function private.operation_snag_assignment_context(p_org uuid,p_project uuid) returns text language plpgsql stable security definer set search_path='' as $$
declare base jsonb=private.operation_snag_base(p_org,p_project,'snag_assign');begin
 if base is null or not private.ops_access(p_org,'snag.assign',p_project) then return null;end if;
 return (private.operation_snag_epoch(p_org,'project',p_project)->>0)||':'||md5(base::text);
end$$;
create function private.operation_snag_fragment(p_org uuid,p_project uuid,p_base text,p_kind text,p_id uuid,p_record jsonb default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare epoch jsonb;body jsonb;proof jsonb;v_version integer;v_label text;prior_id uuid;begin
 if p_id is null or p_base is null or p_kind not in ('member','vendor') then return null;end if;
 if p_record is not null then
  prior_id=(p_record->>case p_kind when 'member' then 'assigned_to' else 'vendor_id' end)::uuid;
  if p_id is distinct from prior_id or p_record->>'organization_id' is distinct from p_org::text or p_record->>'project_id' is distinct from p_project::text then return null;end if;
 end if;
 if p_kind='member' then
  if p_record is null and (p_id<>auth.uid() or not private.is_active_user()) then return null;end if;
  if not private.operation_inspection_assignee(p_org,p_project,p_id) then return null;end if;
  if p_record is null then select coalesce(nullif(full_name,''),'Organization member') into v_label from public.profiles where id=p_id;end if;
 else
  if p_record is null and not private.execution_access(p_org,'vendor.view') then return null;end if;
  select v.version,case when p_record is null then v.name else null end into v_version,v_label from public.vendors v where organization_id=p_org and id=p_id and status='active';
  if not found then return null;end if;
 end if;
 epoch=private.operation_snag_epoch(p_org,p_kind,p_id);if epoch is null then return null;end if;
 body=jsonb_build_object('label',v_label);
 proof=jsonb_build_object('kind',p_kind,'id',p_id,'version',v_version,'origin',case when p_record is null then 'directory' else 'kept' end,'recordId',p_record->'id','recordVersion',p_record->'version');
 proof=proof||jsonb_build_object('context',(epoch->>0)||':'||md5(jsonb_build_array(p_base,proof,epoch,body)::text));
 return jsonb_build_object('baseContext',p_base,'proof',proof,'eligible',true,'body',body);
end$$;
create function private.operation_snag_record_valid(p_value jsonb) returns boolean language plpgsql immutable security definer set search_path='' as $$
declare keys text[]=array['id','organization_id','project_id','area_id','task_id','inspection_id','number','title','description','priority','assigned_to','vendor_id','due_date','status','resolution','verification','post_handover','version','created_by','created_at','updated_at'];k text;
 pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';begin
 if jsonb_typeof(p_value) is distinct from 'object' or not(p_value ?& keys) or p_value-keys<>'{}' or octet_length(p_value::text)>1048576
  or jsonb_typeof(p_value->'version') is distinct from 'number' or p_value->>'version'!~'^[1-9][0-9]{0,9}$' or (p_value->>'version')::bigint>2147483647
  or jsonb_typeof(p_value->'post_handover') is distinct from 'boolean' or p_value->>'priority' not in ('low','medium','high','critical') or p_value->>'status' not in ('open','assigned','in_progress','ready_for_review','verified','reopened','closed') then return false;end if;
 foreach k in array array['id','organization_id','project_id'] loop if jsonb_typeof(p_value->k) is distinct from 'string' or p_value->>k!~pattern then return false;end if;end loop;
 foreach k in array array['area_id','task_id','inspection_id','assigned_to','vendor_id','created_by'] loop if p_value->k<>'null'::jsonb and (jsonb_typeof(p_value->k) is distinct from 'string' or p_value->>k!~pattern) then return false;end if;end loop;
 foreach k in array array['number','title','description','priority','status','resolution','verification'] loop if jsonb_typeof(p_value->k) is distinct from 'string' then return false;end if;end loop;
 if p_value->>'number'='' then return false;end if;
 if p_value->'due_date'<>'null'::jsonb then perform private.operation_plan_date(p_value->>'due_date');end if;
 return private.operation_inspection_timestamp(p_value->'created_at') and private.operation_inspection_timestamp(p_value->'updated_at');
 exception when data_exception then return false;
end$$;
create function private.operation_snag_authority(p_org uuid,p_project uuid,p_operation text,p_record jsonb) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb=private.operation_snag_base(p_org,p_project,p_operation);epoch jsonb;target jsonb;assignment text;begin
 if base is null or p_record is null or not private.operation_snag_record_valid(p_record) or not private.operation_snag_allowed(p_record->>'status',p_operation)
  or p_record->>'organization_id' is distinct from p_org::text or p_record->>'project_id' is distinct from p_project::text
  or (p_record->>'version')::integer>2147483646 or not private.ops_access(p_org,private.operation_snag_permission(p_operation),p_project) then return null;end if;
 epoch=private.operation_snag_epoch(p_org,'record',(p_record->>'id')::uuid);if epoch is null then return null;end if;
 target=jsonb_build_object('snagId',p_record->'id','version',p_record->'version','context',(epoch->>0)||':'||md5(jsonb_build_array(base,epoch,p_record)::text),'selection',null);
 if p_operation<>'snag_assign' then return jsonb_build_object('operation',p_operation,'target',target);end if;
 assignment=private.operation_snag_assignment_context(p_org,p_project);if assignment is null then return null;end if;
 return jsonb_build_object('operation',p_operation,'target',target,'baseContext',assignment,'keptReferences',jsonb_build_object(
  'member',private.operation_snag_fragment(p_org,p_project,assignment,'member',(p_record->>'assigned_to')::uuid,p_record),
  'vendor',private.operation_snag_fragment(p_org,p_project,assignment,'vendor',(p_record->>'vendor_id')::uuid,p_record)));
end$$;

create function public.operation_snag_context(p_org uuid,p_project uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare creation jsonb;assignment text;choices jsonb='{"members":null,"vendors":null}';records jsonb='[]';actions jsonb;row_value jsonb;authority jsonb;fragment jsonb;result jsonb;operation text;problem text;entry record;can_submit boolean=false;
begin
 perform private.operation_snag_scope(p_org,p_project);
 creation=private.operation_snag_creation(p_org,p_project);assignment=private.operation_snag_assignment_context(p_org,p_project);
 if creation is null then problem='The complete current snag authority is unavailable.';
 elsif (select count(*) from(select 1 from public.project_snags where organization_id=p_org and project_id=p_project limit 501)x)>500 then problem='The complete current snag inventory exceeds its bounded workspace.';
 end if;
 if problem is null and assignment is not null then
  fragment=private.operation_snag_fragment(p_org,p_project,assignment,'member',auth.uid());
  choices=jsonb_set(choices,'{members}',case when fragment is null then '[]'::jsonb else jsonb_build_array(fragment) end);
  if private.execution_access(p_org,'vendor.view') then
   choices=jsonb_set(choices,'{vendors}','[]');
   if(select count(*) from(select 1 from public.vendors where organization_id=p_org and status='active' limit 501)x)>500 then problem='The complete current vendor inventory exceeds its bounded workspace.';
   else
    for entry in select id from public.vendors where organization_id=p_org and status='active' order by id loop
     fragment=private.operation_snag_fragment(p_org,p_project,assignment,'vendor',entry.id);
     if fragment is null then problem='The complete current vendor authority is unavailable.';exit;end if;
     choices=jsonb_set(choices,'{vendors}',(choices->'vendors')||jsonb_build_array(fragment));
     if octet_length(choices::text)>1048576 then problem='The complete current snag choices exceed their byte budget.';exit;end if;
    end loop;
   end if;
  end if;
 end if;
 if problem is null then
  for row_value in select to_jsonb(s) from public.project_snags s where organization_id=p_org and project_id=p_project order by id loop
   if not private.operation_snag_record_valid(row_value) then problem='A current snag cannot be represented exactly.';exit;end if;
   actions='[]';
   foreach operation in array array['snag_assign','snag_in_progress','snag_ready_for_review','snag_verified','snag_closed','snag_reopened'] loop
    authority=private.operation_snag_authority(p_org,p_project,operation,row_value);if authority is not null then actions=actions||jsonb_build_array(authority);can_submit=true;end if;
   end loop;
   records=records||jsonb_build_array(jsonb_build_object('record',row_value,'actions',actions,'blockers',case when jsonb_array_length(actions)=0 then '["The current snag state or permission has no available action."]'::jsonb else '[]'::jsonb end));
   if octet_length(records::text)>1048576 then problem='The complete current snag inventory exceeds its byte budget.';exit;end if;
  end loop;
 end if;
 if problem is null then
  result=jsonb_build_object('organization_id',p_org,'project_id',p_project,'actor_id',auth.uid(),'access',jsonb_build_object('schemaVersion',1,'complete',true,'view',true,'submit',can_submit or creation->'canCreate'='true'::jsonb),
   'fieldPolicy',private.operation_snag_policy(),'creation',creation,'assignmentContext',assignment,'records',records,'choices',choices,'reason',null);
  if octet_length(result::text)<=1048576 then return result;end if;problem='The complete current snag workspace exceeds its byte budget.';
 end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'actor_id',auth.uid(),'access',jsonb_build_object('schemaVersion',1,'complete',false,'view',true,'submit',false),
  'fieldPolicy',private.operation_snag_policy(),'creation',null,'assignmentContext',null,'records','[]'::jsonb,'choices','{"members":null,"vendors":null}'::jsonb,'reason',problem);
end$$;

create function private.operation_snag_proof_valid(p_value jsonb,p_kind text,p_record uuid,p_version integer) returns boolean language plpgsql immutable set search_path='' as $$
declare pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';begin
 if jsonb_typeof(p_value) is distinct from 'object' or not(p_value ?& array['kind','id','version','context','origin','recordId','recordVersion']) or p_value-array['kind','id','version','context','origin','recordId','recordVersion']<>'{}'
  or p_value->>'kind' is distinct from p_kind or jsonb_typeof(p_value->'id') is distinct from 'string' or p_value->>'id'!~pattern
  or jsonb_typeof(p_value->'context') is distinct from 'string' or p_value->>'context'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$'
  or jsonb_typeof(p_value->'origin') is distinct from 'string' or p_value->>'origin' not in ('directory','kept') then return false;end if;
 if p_kind='member' then if p_value->'version' is distinct from 'null'::jsonb then return false;end if;
 elsif jsonb_typeof(p_value->'version') is distinct from 'number' or p_value->>'version'!~'^[1-9][0-9]{0,9}$' or (p_value->>'version')::bigint>2147483647 then return false;end if;
 if p_value->>'origin'='directory' then return p_value->'recordId'='null'::jsonb and p_value->'recordVersion'='null'::jsonb;end if;
 return p_value->'recordId'=to_jsonb(p_record) and p_value->'recordVersion'=to_jsonb(p_version);
 exception when data_exception then return false;
end$$;
create function private.operation_snag_original(p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid) returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare original jsonb;selection jsonb=p_target->'selection';fields text[];k text;record_id uuid;v_version integer;
 pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';begin
 if p_project is null or p_project::text!~pattern or p_submission is null or p_submission::text!~pattern
  or p_operation is null or p_operation not in ('snag_create','snag_assign','snag_in_progress','snag_ready_for_review','snag_verified','snag_closed','snag_reopened')
  or jsonb_typeof(p_target) is distinct from 'object' or not(p_target ?& array['snagId','version','context','selection']) or p_target-array['snagId','version','context','selection']<>'{}'
  or jsonb_typeof(p_target->'version') is distinct from 'number' or p_target->>'version'!~'^(0|[1-9][0-9]{0,9})$' or (p_target->>'version')::bigint>2147483647
  or jsonb_typeof(p_target->'context') is distinct from 'string' or p_target->>'context'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$'
  or jsonb_typeof(p_values) is distinct from 'object' then raise exception 'Invalid original snag identity' using errcode='22023';end if;
 v_version=(p_target->>'version')::integer;
 if p_operation='snag_create' then
  if p_target->'snagId' is distinct from 'null'::jsonb or v_version<>0 or selection is distinct from 'null'::jsonb then raise exception 'Invalid original snag creation target' using errcode='22023';end if;
  fields=array['project_id','title','description','priority'];
 else
  if jsonb_typeof(p_target->'snagId') is distinct from 'string' or p_target->>'snagId'!~pattern or v_version=0 then raise exception 'Invalid original snag record target' using errcode='22023';end if;
  record_id=(p_target->>'snagId')::uuid;
  if p_operation='snag_assign' then
   if jsonb_typeof(selection) is distinct from 'object' or not(selection ?& array['member','vendor']) or selection-array['member','vendor']<>'{}' or selection='{"member":null,"vendor":null}'::jsonb then raise exception 'Invalid original snag assignment selection' using errcode='22023';end if;
   foreach k in array array['member','vendor'] loop if selection->k<>'null'::jsonb and not private.operation_snag_proof_valid(selection->k,k,record_id,v_version) then raise exception 'Invalid original snag reference proof' using errcode='22023';end if;end loop;
   fields=array['assigned_to','vendor_id'];
  else
   if selection is distinct from 'null'::jsonb then raise exception 'Snag transitions have no reference selection' using errcode='22023';end if;
   fields=array['status','resolution','verification'];
  end if;
 end if;
 if not(p_values ?& fields) or p_values-fields<>'{}' then raise exception 'Invalid original snag fields' using errcode='22023';end if;
 foreach k in array fields loop if jsonb_typeof(p_values->k) is distinct from 'string' or private.project_stage_field_utf16(p_values->>k)>(case when k in ('title','description','resolution','verification') then 32768 else 128 end) then raise exception 'Invalid original raw snag text' using errcode='22023';end if;end loop;
 original=jsonb_build_object('operation',p_operation,'projectId',p_project,'target',p_target,'values',p_values);
 if octet_length(original::text)-private.operation_inspection_json_spaces(original)>131072 then raise exception 'The original snag exceeds its retention budget' using errcode='22023';end if;
 return original||jsonb_build_object('submissionId',p_submission);
end$$;
create function public.operation_snag_receipt_read(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare original jsonb;stored private.operation_snag_receipts;begin
 original=private.operation_snag_original(p_project,p_operation,p_target,p_values,p_submission);perform private.operation_snag_scope(p_org,p_project);
 select * into stored from private.operation_snag_receipts where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id<>p_project or stored.original is distinct from original then raise exception 'The original snag change changed' using errcode='40001';end if;
 if stored.receipt is null then raise exception 'The original snag change is not yet confirmed' using errcode='40001';end if;return stored.receipt;
end$$;
create function private.operation_snag_input(p_project uuid,p_operation text,p_target jsonb,p_values jsonb) returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare result jsonb='{}';raw text;k text;kind text;required text;title text;selection jsonb;
 pattern text='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$';begin
 if p_operation='snag_create' then
  if p_values->>'project_id'!~pattern or lower(p_values->>'project_id') is distinct from p_project::text then raise exception 'Use the original snag project' using errcode='22023';end if;
  title=private.company_settings_js_trim(p_values->>'title');
  if private.project_stage_field_utf16(title) not between 1 and 200 or private.project_stage_field_utf16(p_values->>'description')>3000 or p_values->>'priority' not in ('low','medium','high','critical') then raise exception 'Review the title, description and priority' using errcode='22023';end if;
  result=jsonb_build_object('project_id',p_values->'project_id','title',title,'description',p_values->'description','priority',p_values->'priority');
 else
  if (p_target->>'version')::integer>2147483646 then raise exception 'The current snag version cannot advance' using errcode='22023';end if;
  result=jsonb_build_object('id',p_target->'snagId','version',p_target->'version');
  if p_operation='snag_assign' then
   foreach k in array array['assigned_to','vendor_id'] loop
    kind=case k when 'assigned_to' then 'member' else 'vendor' end;raw=p_values->>k;selection=p_target->'selection'->kind;
    if raw='' then if selection is distinct from 'null'::jsonb then raise exception 'Review the exact selected snag references' using errcode='22023';end if;
    else
     if raw!~pattern or selection='null'::jsonb or selection->>'id' is distinct from lower(raw) then raise exception 'Review the exact selected snag references' using errcode='22023';end if;
     result=result||jsonb_build_object(k,p_values->k);
    end if;
   end loop;
   if result->>'assigned_to' is null and result->>'vendor_id' is null then raise exception 'Choose a member or vendor, or both' using errcode='22023';end if;
  else
   if p_values->>'status' is distinct from substring(p_operation from 6) then raise exception 'Keep the original snag action status' using errcode='22023';end if;
   result=result||jsonb_build_object('status',p_values->'status');
   foreach k in array array['resolution','verification'] loop
    raw=p_values->>k;if length(raw)>10000 then raise exception 'Keep each new evidence field within 10000 characters' using errcode='22023';end if;
    if raw<>'' then result=result||jsonb_build_object(k,raw);end if;
   end loop;
   required=case when p_operation='snag_ready_for_review' then 'resolution' when p_operation in ('snag_verified','snag_closed','snag_reopened') then 'verification' else null end;
   if required is not null and (length(private.company_settings_js_trim(p_values->>required))=0 or length(btrim(p_values->>required))<3) then raise exception 'Resolution or verification evidence required' using errcode='22023';end if;
  end if;
 end if;
 if octet_length(result::text)>20000 then raise exception 'Keep the canonical snag input within 20000 bytes' using errcode='22023';end if;return result;
end$$;

create function public.operation_snag_commit(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare original jsonb;v_receipt jsonb;canonical jsonb;prior jsonb;actual jsonb;expected jsonb;creation jsonb;authority jsonb;fragment jsonb;proof jsonb;inputs jsonb;commitment jsonb;witness jsonb;nonce text;
 actor uuid=auth.uid();record_id uuid;reference_id uuid;saved_id uuid;v_kind text;writer text;event_action text;event_note text;event_from text;event_to text;
 events_before bigint=0;matching_before bigint=0;yr integer;next_number bigint;expected_number text;
begin
 original=private.operation_snag_original(p_project,p_operation,p_target,p_values,p_submission);
 v_receipt=public.operation_snag_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);if v_receipt is not null then return v_receipt;end if;
 perform 1 from private.company_settings_global where id for share;if not found then raise exception 'Current company authority unavailable' using errcode='40001';end if;
 perform 1 from private.operation_snag_global where id for share;if not found then raise exception 'Current snag authority unavailable' using errcode='40001';end if;
 perform 1 from public.organizations where id=p_org for update;if not found then raise exception 'Snag company unavailable' using errcode='42501';end if;
 -- Waiting on another original may have completed its receipt. Recovery comes
 -- before any current write, selected reference, input or source validation.
 v_receipt=public.operation_snag_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);if v_receipt is not null then return v_receipt;end if;
 canonical=private.operation_snag_input(p_project,p_operation,p_target,p_values);record_id=(p_target->>'snagId')::uuid;
 begin
  perform 1 from public.projects where organization_id=p_org and id=p_project for share nowait;if not found then raise exception 'Snag project unavailable' using errcode='42501';end if;
  perform 1 from public.organization_memberships where organization_id=p_org and user_id=actor for share nowait;if not found then raise exception 'Snag membership unavailable' using errcode='42501';end if;
  perform 1 from public.profiles where id=actor for share nowait;if not found then raise exception 'Snag actor unavailable' using errcode='42501';end if;
  perform 1 from public.project_execution_members where organization_id=p_org and project_id=p_project and user_id=actor order by id for share nowait;
  perform 1 from private.operation_snag_company_sources where organization_id=p_org and (kind='authority' and id=p_org or kind='actor' and id=actor) order by kind,id for share nowait;
  perform 1 from private.operation_snag_sources where organization_id=p_org and (kind='project' and id=p_project or kind='project_member' and id in(select id from public.project_execution_members where organization_id=p_org and project_id=p_project and user_id=actor)) order by kind,id for share nowait;
  if p_operation='snag_create' then
   perform 1 from private.operation_snag_sources where organization_id=p_org and kind='handover' and id=p_project for share nowait;
   -- Canonical handover writers take the same organization lock before their
   -- row. Lock existing rows NOWAIT as well to fail safely on a row-first writer.
   perform 1 from public.handover_records where organization_id=p_org and project_id=p_project order by id for share nowait;
   select extract(year from now() at time zone default_timezone)::integer into yr from public.organizations where id=p_org;
   select last_number+1 into next_number from private.finance_sequences where organization_id=p_org and kind='snag' and year=yr for update nowait;
   next_number=coalesce(next_number,1);expected_number='SNAG-'||yr||'-'||lpad(next_number::text,greatest(6,length(next_number::text)),'0');
   if exists(select 1 from public.project_snags where organization_id=p_org and number=expected_number) then raise exception 'The next canonical snag number is unavailable' using errcode='40001';end if;
  else
   select to_jsonb(s) into prior from public.project_snags s where organization_id=p_org and project_id=p_project and id=record_id for update nowait;
   if prior is null then raise exception 'The reviewed snag is unavailable' using errcode='40001';end if;
   perform 1 from private.operation_snag_sources where organization_id=p_org and kind='record' and id=record_id for share nowait;
   if p_operation='snag_assign' then
    foreach v_kind in array array['member','vendor'] loop
     reference_id=(p_target->'selection'->v_kind->>'id')::uuid;if reference_id is null then continue;end if;
     if v_kind='member' then
      perform 1 from public.organization_memberships where organization_id=p_org and user_id=reference_id for share nowait;
      perform 1 from public.profiles where id=reference_id for share nowait;
      perform 1 from public.project_execution_members where organization_id=p_org and project_id=p_project and user_id=reference_id order by id for share nowait;
      perform 1 from private.operation_snag_company_sources s where s.organization_id=p_org and s.kind='member' and s.id=reference_id for share nowait;
     else
      perform 1 from public.vendors where organization_id=p_org and id=reference_id for share nowait;
      perform 1 from private.operation_snag_vendor_sources where organization_id=p_org and id=reference_id for share nowait;
     end if;
    end loop;
   end if;
  end if;
 exception when lock_not_available then raise exception 'The snag, selected reference or current authority is changing. Review the retained original after that change.' using errcode='40001';
 end;
 if p_operation='snag_create' then
  creation=private.operation_snag_creation(p_org,p_project);
  if creation is null or creation->>'context' is distinct from p_target->>'context' then raise exception 'The snag creation authority changed. Review the retained original.' using errcode='40001';end if;
  if creation->'canCreate' is distinct from 'true'::jsonb then raise exception 'Current snag creation permission is required' using errcode='42501';end if;
  inputs=jsonb_build_object('post_handover',exists(select 1 from public.handover_records where organization_id=p_org and project_id=p_project and status='approved'));
  select e.nonce into nonce from private.operation_snag_sources e where organization_id=p_org and kind='handover' and id=p_project;
  commitment=private.operation_snag_commitment(nonce,inputs::text);
  if commitment is distinct from creation->'postHandoverCommitment' then raise exception 'The original snag handover dependency changed' using errcode='40001';end if;
  witness=jsonb_build_object('nonce',nonce,'inputsText',inputs::text);writer='create';event_action='snag.created';event_from=null;event_to='open';event_note='';
 else
  authority=private.operation_snag_authority(p_org,p_project,p_operation,prior);
  if authority is null or authority->'target' is distinct from p_target||jsonb_build_object('selection',null) then raise exception 'The snag action authority changed. Review the retained original.' using errcode='40001';end if;
  if p_operation='snag_assign' then
   foreach v_kind in array array['member','vendor'] loop
    proof=p_target->'selection'->v_kind;if proof='null'::jsonb then continue;end if;
    fragment=private.operation_snag_fragment(p_org,p_project,authority->>'baseContext',v_kind,(proof->>'id')::uuid,case when proof->>'origin'='kept' then prior else null end);
    if fragment is null or fragment->'proof' is distinct from proof then raise exception 'A selected snag reference changed. Review the retained original.' using errcode='40001';end if;
   end loop;writer='assign';event_to='assigned';
  else writer='transition';event_to=canonical->>'status';end if;
  event_action='snag.'||writer;event_from=prior->>'status';event_note=coalesce(canonical->>'resolution',canonical->>'verification','');
  select count(*) into events_before from public.project_execution_events where organization_id=p_org and project_id=p_project and entity='project_snags' and entity_id=record_id;
  select count(*) into matching_before from public.project_execution_events where organization_id=p_org and project_id=p_project and entity='project_snags' and entity_id=record_id and action=event_action and from_status is not distinct from event_from and to_status=event_to and note=event_note and version=1 and created_by=actor and created_at=now() and updated_at=now();
 end if;
 insert into private.operation_snag_receipts(organization_id,actor_id,submission_id,project_id,original) values(p_org,actor,p_submission,p_project,original);
 saved_id=public.operations_snag(p_org,writer,canonical);
 select to_jsonb(s) into actual from public.project_snags s where organization_id=p_org and project_id=p_project and id=saved_id;
 if p_operation='snag_create' then
  expected=jsonb_build_object('id',saved_id,'organization_id',p_org,'project_id',p_project,'area_id',null,'task_id',null,'inspection_id',null,'number',expected_number,
   'title',canonical->'title','description',canonical->'description','priority',canonical->'priority','assigned_to',null,'vendor_id',null,'due_date',null,'status','open','resolution','','verification','','post_handover',inputs->'post_handover','version',1,'created_by',actor,'created_at',now(),'updated_at',now());
  if not exists(select 1 from private.finance_sequences where organization_id=p_org and kind='snag' and year=yr and last_number=next_number) then raise exception 'The exact canonical snag number was not acknowledged' using errcode='40001';end if;
 else
  if saved_id is distinct from record_id then raise exception 'The exact original snag was not acknowledged' using errcode='40001';end if;
  expected=prior||jsonb_build_object('version',(p_target->>'version')::integer+1,'updated_at',now(),'status',event_to);
  if p_operation='snag_assign' then expected=expected||jsonb_build_object('assigned_to',canonical->'assigned_to','vendor_id',canonical->'vendor_id');
  else expected=expected||jsonb_build_object('resolution',coalesce(canonical->>'resolution',prior->>'resolution'),'verification',coalesce(canonical->>'verification',prior->>'verification'));end if;
 end if;
 expected=to_jsonb(jsonb_populate_record(null::public.project_snags,expected));
 if actual is distinct from expected or not private.operation_snag_record_valid(actual) then raise exception 'The exact original snag row was not acknowledged' using errcode='40001';end if;
 if(select count(*) from public.project_execution_events where organization_id=p_org and project_id=p_project and entity='project_snags' and entity_id=saved_id)<>events_before+1
  or (select count(*) from public.project_execution_events where organization_id=p_org and project_id=p_project and entity='project_snags' and entity_id=saved_id and action=event_action and from_status is not distinct from event_from and to_status=event_to and note=event_note and version=1 and created_by=actor and created_at=now() and updated_at=now())<>matching_before+1 then raise exception 'The exact canonical snag event was not acknowledged' using errcode='40001';end if;
 v_receipt=jsonb_build_object('organization_id',p_org,'actor_id',actor,'project_id',p_project,'submission_id',p_submission,'operation',p_operation,'target',p_target,'values',p_values,'result',
  jsonb_build_object('entity','project_snags','id',saved_id,'version',actual->'version','status',actual->'status','record',actual,'postHandoverCommitment',commitment,'postHandoverWitness',witness));
 if octet_length(v_receipt::text)>2097152 then raise exception 'The exact snag acknowledgment exceeds its retention budget' using errcode='40001';end if;
 update private.operation_snag_receipts set receipt=v_receipt,completed_at=now() where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 return v_receipt;
end$$;
do $feed$ declare entry record;begin
 for entry in select * from(values('private.operation_snag_global'::regclass,'global'),('private.operation_snag_company_sources'::regclass,'tenant'),('private.operation_snag_vendor_sources'::regclass,'tenant'),('private.operation_snag_sources'::regclass,'project'),('private.operation_snag_receipts'::regclass,'project'))x(tab,mode) loop
  insert into private.mobile_project_feed_dependencies(relation,mode) values(entry.tab,entry.mode);
  execute format('create trigger mobile_project_feed_changed after insert or update or delete on %s for each row execute function private.mobile_project_feed_changed(%L)',entry.tab,entry.mode);
  execute format('create trigger mobile_project_feed_truncated after truncate on %s for each statement execute function private.mobile_project_feed_truncated()',entry.tab);
 end loop;perform private.mobile_project_feed_enqueue('global');
end$feed$;
do $private$ declare f record;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname like 'operation_snag_%' loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
 end loop;
end$private$;
revoke all on function public.operation_snag_context(uuid,uuid),public.operation_snag_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),public.operation_snag_commit(uuid,uuid,text,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.operation_snag_context(uuid,uuid),public.operation_snag_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),public.operation_snag_commit(uuid,uuid,text,jsonb,jsonb,uuid) to authenticated;
do $reset$ declare entries text;targets regclass[]=private.test_reset_targets()||array['private.operation_snag_sources'::regclass,'private.operation_snag_vendor_sources'::regclass,'private.operation_snag_receipts'::regclass];begin
 select string_agg(quote_literal(format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord) into entries from unnest(targets)with ordinality t(target,ord)join pg_class c on c.oid=t.target join pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path='' as $body$ select array[%s]::regclass[] $body$$def$,entries);
end$reset$;
commit;
