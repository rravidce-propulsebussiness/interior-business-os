-- Retained formal inspections call the existing canonical inspection writer.
-- Creation captures independent selected-reference proofs, never a Cartesian
-- source list or an epoch for the complete inspection inventory.
begin;

create table private.operation_inspection_global(
 id boolean primary key default true check(id),marker uuid not null default gen_random_uuid()
);
insert into private.operation_inspection_global(id) values(true);
-- Company/team/template settings survive the existing business-data reset.
-- Keep their epochs outside its project-record deletion inventory as well.
create table private.operation_inspection_company_sources(
 organization_id uuid not null references public.organizations(id) on delete cascade,
 kind text not null check(kind in ('authority','actor','document','template','inspector','profile_label')),
 id uuid not null,generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0),
 primary key(organization_id,kind,id)
);
create table private.operation_inspection_sources(
 organization_id uuid not null references public.organizations(id) on delete cascade,
 project_id uuid not null,kind text not null check(kind in ('project','project_member','record','leaf','area','package')),
 id uuid not null,generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0),
 -- Private random salt for the approval document commitment. Context never
 -- discloses this value or the hidden inputs; approval reveals both together.
 nonce text not null default encode(extensions.gen_random_bytes(32),'hex') check(nonce ~ '^[0-9a-f]{64}$'),
 primary key(organization_id,kind,id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade
);
create table private.operation_inspection_receipts(
 organization_id uuid not null references public.organizations(id) on delete cascade,
 actor_id uuid not null references public.profiles(id),submission_id uuid not null,project_id uuid not null,
 original jsonb not null check(jsonb_typeof(original)='object'),receipt jsonb,
 created_at timestamptz not null default now(),completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 check((receipt is null and completed_at is null) or (receipt is not null and completed_at is not null and jsonb_typeof(receipt)='object'))
);
create index operation_inspection_sources_project on private.operation_inspection_sources(organization_id,project_id,kind);
create index operation_inspection_receipts_project on private.operation_inspection_receipts(organization_id,project_id,completed_at);
do $tables$ declare tab text;begin
 foreach tab in array array['operation_inspection_global','operation_inspection_company_sources','operation_inspection_sources','operation_inspection_receipts'] loop
  execute format('alter table private.%I enable row level security',tab);
  execute format('alter table private.%I force row level security',tab);
  execute format('revoke all on private.%I from public,anon,authenticated',tab);
  execute format('create policy inspection_private on private.%I as restrictive for all to anon,authenticated using(false) with check(false)',tab);
 end loop;
end$tables$;

create function private.operation_inspection_bump(p_org uuid,p_project uuid,p_kind text,p_id uuid)
returns void language plpgsql security definer set search_path='' as $$begin
 if p_id is null or not exists(select 1 from public.organizations where id=p_org)
  or p_project is not null and not exists(select 1 from public.projects where organization_id=p_org and id=p_project) then return;end if;
 if p_project is null then
  insert into private.operation_inspection_company_sources(organization_id,kind,id) values(p_org,p_kind,p_id)
  on conflict(organization_id,kind,id) do update set
   generation=case when operation_inspection_company_sources.version=2147483647 then gen_random_uuid() else operation_inspection_company_sources.generation end,
   version=case when operation_inspection_company_sources.version=2147483647 then 1 else operation_inspection_company_sources.version+1 end;
  return;
 end if;
 insert into private.operation_inspection_sources(organization_id,project_id,kind,id) values(p_org,p_project,p_kind,p_id)
 on conflict(organization_id,kind,id) do update set project_id=excluded.project_id,
  generation=case when operation_inspection_sources.version=2147483647 then gen_random_uuid() else operation_inspection_sources.generation end,
  version=case when operation_inspection_sources.version=2147483647 then 1 else operation_inspection_sources.version+1 end;
end$$;
create function private.operation_inspection_epoch(p_org uuid,p_kind text,p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_array(generation,version) from private.operation_inspection_company_sources where organization_id=p_org and kind=p_kind and id=p_id
 union all
 select jsonb_build_array(generation,version) from private.operation_inspection_sources where organization_id=p_org and kind=p_kind and id=p_id;
$$;
create function private.operation_inspection_global_changed() returns trigger language plpgsql security definer set search_path='' as $$begin
 update private.operation_inspection_global set marker=gen_random_uuid() where id;return null;
end$$;

-- Distinct actor and label epochs prevent current template activity or a peer
-- inspector's eligibility from becoming a saved-inspection editing condition.
create function private.operation_inspection_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare prior jsonb;following jsonb;r jsonb;org uuid;project uuid;person uuid;entry record;kind text;
begin
 if tg_op<>'INSERT' then prior=to_jsonb(old);end if;
 if tg_op<>'DELETE' then following=to_jsonb(new);end if;
 for r in select distinct x from unnest(array[prior,following]) x where x is not null order by x loop
  org=(r->>'organization_id')::uuid;project=(r->>'project_id')::uuid;person=null;
  if tg_table_name='profiles' then
   person=(r->>'id')::uuid;
   for entry in select organization_id from public.organization_memberships where user_id=person order by organization_id loop
    perform private.operation_inspection_bump(entry.organization_id,null,'inspector',person);
    if tg_op<>'UPDATE' or prior->'status' is distinct from following->'status' then
     perform private.operation_inspection_bump(entry.organization_id,null,'actor',person);
    end if;
    if tg_op<>'UPDATE' or prior->'full_name' is distinct from following->'full_name' then
     perform private.operation_inspection_bump(entry.organization_id,null,'profile_label',person);
    end if;
   end loop;
  elsif tg_table_name='organizations' then
   org=(r->>'id')::uuid;
   perform private.operation_inspection_bump(org,null,'authority',org);
   perform private.operation_inspection_bump(org,null,'document',org);
  elsif tg_table_name='projects' then
   perform private.operation_inspection_bump(org,(r->>'id')::uuid,'project',(r->>'id')::uuid);
  elsif tg_table_name='project_execution_members' then
   perform private.operation_inspection_bump(org,project,'project_member',(r->>'id')::uuid);
   perform private.operation_inspection_bump(org,null,'inspector',(r->>'user_id')::uuid);
  elsif tg_table_name='inspection_templates' then
   perform private.operation_inspection_bump(org,null,'template',(r->>'id')::uuid);
  elsif tg_table_name='project_inspections' then
   perform private.operation_inspection_bump(org,project,'record',(r->>'id')::uuid);
   if tg_op='INSERT' then perform private.operation_inspection_bump(org,project,'leaf',(r->>'id')::uuid);end if;
   if r->>'predecessor_id' is not null then
    perform private.operation_inspection_bump(org,project,'leaf',(r->>'predecessor_id')::uuid);
   end if;
  elsif tg_table_name='project_areas' then
   perform private.operation_inspection_bump(org,project,'area',(r->>'id')::uuid);
  elsif tg_table_name='work_packages' then
   perform private.operation_inspection_bump(org,project,'package',(r->>'id')::uuid);
  elsif tg_table_name='organization_memberships' then
   person=(r->>'user_id')::uuid;
   foreach kind in array array['actor','inspector'] loop perform private.operation_inspection_bump(org,null,kind,person);end loop;
   if tg_op='INSERT' then perform private.operation_inspection_bump(org,null,'profile_label',person);end if;
  elsif tg_table_name='membership_roles' then
   select user_id into person from public.organization_memberships where organization_id=org and id=(r->>'membership_id')::uuid;
   foreach kind in array array['actor','inspector'] loop perform private.operation_inspection_bump(org,null,kind,person);end loop;
  elsif tg_table_name='organization_quotation_settings' then
   perform private.operation_inspection_bump(org,null,'document',org);
  else
   perform private.operation_inspection_bump(org,null,'authority',org);
  end if;
 end loop;
 if tg_op='DELETE' then return old;else return new;end if;
end$$;

insert into private.operation_inspection_company_sources(organization_id,kind,id)
 select o.id,k,o.id from public.organizations o cross join unnest(array['authority','document'])k;
insert into private.operation_inspection_company_sources(organization_id,kind,id)
 select m.organization_id,k,m.user_id from public.organization_memberships m cross join unnest(array['actor','inspector','profile_label'])k;
insert into private.operation_inspection_sources(organization_id,project_id,kind,id)
 select organization_id,id,'project',id from public.projects;
insert into private.operation_inspection_sources(organization_id,project_id,kind,id)
 select organization_id,project_id,'project_member',id from public.project_execution_members;
insert into private.operation_inspection_company_sources(organization_id,kind,id)
 select organization_id,'template',id from public.inspection_templates;
insert into private.operation_inspection_sources(organization_id,project_id,kind,id)
 select i.organization_id,i.project_id,k,i.id from public.project_inspections i cross join unnest(array['record','leaf'])k;
insert into private.operation_inspection_sources(organization_id,project_id,kind,id)
 select organization_id,project_id,'area',id from public.project_areas;
insert into private.operation_inspection_sources(organization_id,project_id,kind,id)
 select organization_id,project_id,'package',id from public.work_packages;
do $dependencies$ declare tab text;begin
 foreach tab in array array['organizations','projects','profiles','project_execution_members','inspection_templates','project_inspections','project_areas','work_packages',
  'organization_memberships','membership_roles','roles','role_permissions','branches','organization_entitlements','organization_quotation_settings'] loop
  execute format('create trigger operation_inspection_changed after insert or update or delete on public.%I for each row execute function private.operation_inspection_changed()',tab);
  execute format('create trigger operation_inspection_truncated before truncate on public.%I for each statement execute function private.operation_inspection_global_changed()',tab);
 end loop;
 -- Existing physical/project inserts already take the organization lock. A
 -- newly introduced template must use that same order before FK/epoch work.
 execute 'create trigger operation_inspection_insert_lock before insert on public.inspection_templates for each row execute function private.operation_plan_insert_lock()';
 foreach tab in array array['permissions','modules','plans','plan_modules'] loop
  execute format('create trigger operation_inspection_catalog before insert or update or delete or truncate on public.%I for each statement execute function private.operation_inspection_global_changed()',tab);
 end loop;
end$dependencies$;
create trigger operation_inspection_sources_reset before truncate on private.operation_inspection_sources
 for each statement execute function private.operation_inspection_global_changed();
create trigger operation_inspection_company_sources_reset before truncate on private.operation_inspection_company_sources
 for each statement execute function private.operation_inspection_global_changed();
create trigger operation_inspection_receipts_reset before truncate on private.operation_inspection_receipts
 for each statement execute function private.operation_inspection_global_changed();
create function private.operation_inspection_receipt_immutable() returns trigger language plpgsql security definer set search_path='' as $$begin
 if tg_op='DELETE' then
  if coalesce(current_setting('business_os.test_reset_org',true),'')=old.organization_id::text
   and private.owner_test_reset_allowed(old.organization_id) then return old;end if;
  if exists(select 1 from public.projects where organization_id=old.organization_id and id=old.project_id)
   then raise exception 'The original inspection receipt is retained' using errcode='40001';end if;return old;
 end if;
 if old.receipt is not null or new.receipt is null or new.completed_at is null
  or to_jsonb(new)-array['receipt','completed_at'] is distinct from to_jsonb(old)-array['receipt','completed_at']
 then raise exception 'The original inspection receipt is immutable' using errcode='40001';end if;return new;
end$$;
create trigger operation_inspection_receipt_immutable before update or delete on private.operation_inspection_receipts
 for each row execute function private.operation_inspection_receipt_immutable();

create function private.operation_inspection_scope(p_org uuid,p_project uuid) returns void language plpgsql stable security definer set search_path='' as $$begin
 if auth.uid() is null or p_project is null or not coalesce(private.ops_access(p_org,'inspection.view',p_project),false)
 then raise exception 'Inspection project unavailable' using errcode='42501';end if;
end$$;
create function private.operation_inspection_policy() returns jsonb language sql immutable set search_path='' as $$
 select '{"blankCreateNotes":"empty","blankSavedNotes":"keep_existing","blankCreateDate":"server_current_date","blankChecklistNote":"empty","canClearSavedNotes":false,"canEditSavedDate":false,"canEditSavedReferences":false}'::jsonb;
$$;
create function private.operation_inspection_empty_choices() returns jsonb language sql immutable set search_path='' as $$
 select '{"templates":null,"predecessors":null,"areas":null,"packages":null,"inspectors":null}'::jsonb;
$$;
create function private.operation_inspection_assignee(p_org uuid,p_project uuid,p_person uuid) returns boolean language plpgsql stable security definer set search_path='' as $$begin
 if p_person is null then return false;end if;perform private.ops_assignee(p_org,p_project,p_person);return true;
 exception when insufficient_privilege then return false;
end$$;
create function private.operation_inspection_base(p_org uuid,p_project uuid,p_operation text) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_array(p_org,p_project,auth.uid(),p_operation,g.marker,
  private.operation_inspection_epoch(p_org,'authority',p_org),private.operation_inspection_epoch(p_org,'actor',auth.uid()),
  private.operation_inspection_epoch(p_org,'project',p_project),
  (select coalesce(jsonb_agg(jsonb_build_array(m.id,m.active,private.operation_inspection_epoch(p_org,'project_member',m.id)) order by m.id),'[]')
   from public.project_execution_members m where m.organization_id=p_org and m.project_id=p_project and m.user_id=auth.uid()),
  private.ops_access(p_org,'inspection.view',p_project),
  private.ops_access(p_org,case when p_operation='inspection_approve' then 'inspection.approve' else 'inspection.create' end,p_project),
  case when p_operation='inspection_create' then jsonb_build_array(private.commercial_access(p_org,'project.view','projects'),private.ops_access(p_org,'execution.view',p_project)) else null end)
 from private.operation_inspection_global g
 where g.id and exists(select 1 from public.projects where organization_id=p_org and id=p_project)
  and private.operation_inspection_epoch(p_org,'authority',p_org) is not null
  and private.operation_inspection_epoch(p_org,'actor',auth.uid()) is not null
  and private.operation_inspection_epoch(p_org,'project',p_project) is not null;
$$;
create function private.operation_inspection_creation(p_org uuid,p_project uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb=private.operation_inspection_base(p_org,p_project,'inspection_create');allowed boolean;
begin
 if base is null then return null;end if;
 allowed=private.ops_access(p_org,'inspection.create',p_project);
 return jsonb_build_object('context',(private.operation_inspection_epoch(p_org,'project',p_project)->>0)||':'||md5(base::text),'canCreate',allowed,
  'blockers',case when allowed then '[]'::jsonb else '["Current inspection creation permission is required."]'::jsonb end);
end$$;

create function private.operation_inspection_timestamp(p_value jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare stamp timestamptz;v text=p_value#>>'{}';begin
 if jsonb_typeof(p_value) is distinct from 'string' or v!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$' or left(v,4)='0000' then return false;end if;
 perform private.operation_plan_date(left(v,10));stamp=v::timestamptz;return isfinite(stamp);
 exception when data_exception then return false;
end$$;
create function private.operation_inspection_template_valid(p_value jsonb) returns boolean language plpgsql immutable security definer set search_path='' as $$
declare x jsonb;key text;keys text[]=array['id','name','kind','is_final','mandatory','active','checklist','version','created_at','updated_at'];begin
 if jsonb_typeof(p_value) is distinct from 'object' or not(p_value ?& keys) or p_value-keys<>'{}'
  or jsonb_typeof(p_value->'id') is distinct from 'string' or p_value->>'id'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  or jsonb_typeof(p_value->'name') is distinct from 'string' or length(btrim(p_value->>'name')) not between 1 and 200
  or jsonb_typeof(p_value->'kind') is distinct from 'string' or not private.ops_checklist(p_value->'checklist')
  or jsonb_typeof(p_value->'version') is distinct from 'number' or p_value->>'version'!~'^[1-9][0-9]{0,9}$' or (p_value->>'version')::bigint>2147483647
 then return false;end if;
 foreach key in array array['is_final','mandatory','active'] loop if jsonb_typeof(p_value->key) is distinct from 'boolean' then return false;end if;end loop;
 foreach key in array array['created_at','updated_at'] loop if not private.operation_inspection_timestamp(p_value->key) then return false;end if;end loop;
 for x in select jsonb_array_elements(p_value->'checklist') loop
  if not(x ?& array['key','label','required']) or jsonb_typeof(x->'key') is distinct from 'string' or jsonb_typeof(x->'label') is distinct from 'string' then return false;end if;
 end loop;return true;
 exception when data_exception then return false;
end$$;
create function private.operation_inspection_inputs_valid(p_value jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare h jsonb=p_value->'header';b jsonb=h->'business';p jsonb=h->'project';key text;begin
 if jsonb_typeof(p_value) is distinct from 'object' or not(p_value ?& array['header','area','inspector']) or p_value-array['header','area','inspector']<>'{}'
  or jsonb_typeof(h) is distinct from 'object' or not(h ?& array['business','project']) or h-array['business','project']<>'{}'
  or jsonb_typeof(b) is distinct from 'object' or not(b ?& array['name','legal_name','address','phone','email','tax_identifier','logo_data_uri']) or b-array['name','legal_name','address','phone','email','tax_identifier','logo_data_uri']<>'{}'
  or jsonb_typeof(p) is distinct from 'object' or not(p ?& array['name','code','site_address']) or p-array['name','code','site_address']<>'{}' then return false;end if;
 foreach key in array array['name','legal_name','phone','email','tax_identifier'] loop if jsonb_typeof(b->key) is distinct from 'string' then return false;end if;end loop;
 foreach key in array array['name','code'] loop if jsonb_typeof(p->key) is distinct from 'string' then return false;end if;end loop;
 if b->'logo_data_uri'<>'null'::jsonb and jsonb_typeof(b->'logo_data_uri') is distinct from 'string' then return false;end if;
 foreach key in array array['area','inspector'] loop if p_value->key<>'null'::jsonb and jsonb_typeof(p_value->key) is distinct from 'string' then return false;end if;end loop;
 return octet_length(p_value::text)<=1048576;
end$$;
create function private.operation_inspection_record_valid(p_value jsonb) returns boolean language plpgsql immutable security definer set search_path='' as $$
declare keys text[]=array['id','organization_id','project_id','template_id','area_id','work_package_id','predecessor_id','number','inspector_id','status','inspection_date','is_final','mandatory','template_snapshot','checklist','notes','approved_at','approved_by','document_snapshot','version','created_by','created_at','updated_at'];
 key text;x jsonb;definition jsonb;definitions jsonb='[]';doc jsonb=p_value->'document_snapshot';final boolean;pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
 if jsonb_typeof(p_value) is distinct from 'object' or not(p_value ?& keys) or p_value-keys<>'{}'
  or jsonb_typeof(p_value->'version') is distinct from 'number' or p_value->>'version'!~'^[1-9][0-9]{0,9}$' or (p_value->>'version')::bigint>2147483647
  or jsonb_typeof(p_value->'number') is distinct from 'string' or p_value->>'number'=''
  or jsonb_typeof(p_value->'notes') is distinct from 'string' or length(p_value->>'notes')>10000
  or not private.operation_inspection_template_valid(p_value->'template_snapshot')
  or jsonb_typeof(p_value->'checklist') is distinct from 'array' or jsonb_array_length(p_value->'checklist') not between 1 and 100
  or jsonb_typeof(p_value->'status') is distinct from 'string' or p_value->>'status' not in ('draft','in_progress','passed','failed','requires_rework')
  or jsonb_typeof(p_value->'inspection_date') is distinct from 'string' or p_value->>'inspection_date'=''
 then return false;end if;
 perform private.operation_plan_date(p_value->>'inspection_date');
 foreach key in array array['id','organization_id','project_id','template_id','inspector_id'] loop
  if jsonb_typeof(p_value->key) is distinct from 'string' or p_value->>key!~pattern then return false;end if;
 end loop;
 foreach key in array array['area_id','work_package_id','predecessor_id','approved_by','created_by'] loop
  if p_value->key<>'null'::jsonb and (jsonb_typeof(p_value->key) is distinct from 'string' or p_value->>key!~pattern) then return false;end if;
 end loop;
 foreach key in array array['created_at','updated_at','approved_at'] loop
  if key='approved_at' and p_value->key='null'::jsonb then continue;end if;
  if not private.operation_inspection_timestamp(p_value->key) then return false;end if;
 end loop;
 if p_value->'template_id' is distinct from p_value->'template_snapshot'->'id'
  or p_value->'is_final' is distinct from p_value->'template_snapshot'->'is_final'
  or p_value->'mandatory' is distinct from p_value->'template_snapshot'->'mandatory' then return false;end if;
 for x in select jsonb_array_elements(p_value->'checklist') loop
  if jsonb_typeof(x) is distinct from 'object' or not(x ?& array['key','label','required','result','note']) or x-array['key','label','required','result','note']<>'{}'
   or jsonb_typeof(x->'result') is distinct from 'string' or x->>'result' not in ('not_checked','pass','fail','na')
   or jsonb_typeof(x->'note') is distinct from 'string' or length(x->>'note')>3000 then return false;end if;
  definition=x-array['result','note'];definitions=definitions||jsonb_build_array(definition);
 end loop;
 if definitions is distinct from p_value->'template_snapshot'->'checklist' then return false;end if;
 final=p_value->>'status' not in ('draft','in_progress');
 if final then
  if p_value->'approved_at'='null'::jsonb or p_value->'approved_by'='null'::jsonb or jsonb_typeof(doc) is distinct from 'object'
   or not(doc ?& array['business','project','kind','number','date','type','area','inspector','checklist','result','notes'])
   or doc-array['business','project','kind','number','date','type','area','inspector','checklist','result','notes']<>'{}'
   or doc->>'kind' is distinct from 'inspection'
   or not private.operation_inspection_inputs_valid(jsonb_build_object('header',doc-array['kind','number','date','type','area','inspector','checklist','result','notes'],'area',doc->'area','inspector',doc->'inspector'))
   or doc->'number' is distinct from p_value->'number' or doc->'date' is distinct from p_value->'inspection_date'
   or doc->'type' is distinct from p_value->'template_snapshot'->'name' or doc->'checklist' is distinct from p_value->'checklist'
   or doc->'result' is distinct from p_value->'status' or doc->'notes' is distinct from p_value->'notes' then return false;end if;
 elsif p_value->'approved_at'<>'null'::jsonb or p_value->'approved_by'<>'null'::jsonb or doc<>'null'::jsonb then return false;
 end if;return true;
 exception when data_exception then return false;
end$$;

-- Directory fragments obey the actual SELECT policies. In particular,
-- profiles_self does not permit this RPC to invent a directory of peer names.
create function private.operation_inspection_fragment(p_org uuid,p_project uuid,p_base text,p_kind text,p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare row_value jsonb;body jsonb;epoch jsonb;leaf_epoch jsonb;proof jsonb;version integer;person public.profiles;
begin
 if p_id is null or p_base is null then return null;end if;
 if p_kind='template' then
  if not private.ops_access(p_org,'inspection.view') then return null;end if;
  select to_jsonb(t) into row_value from public.inspection_templates t where organization_id=p_org and id=p_id and active;
  if row_value is null or not private.operation_inspection_template_valid(row_value-array['organization_id','created_by']) then return null;end if;
  body=jsonb_build_object('snapshot',row_value-array['organization_id','created_by']);
 elsif p_kind='predecessor' then
  if not private.ops_access(p_org,'inspection.view',p_project) then return null;end if;
  select to_jsonb(i) into row_value from public.project_inspections i where organization_id=p_org and project_id=p_project and id=p_id and status in ('failed','requires_rework');
  if row_value is null or not private.operation_inspection_record_valid(row_value)
   or exists(select 1 from public.project_inspections where predecessor_id=p_id) then return null;end if;
  leaf_epoch=private.operation_inspection_epoch(p_org,'leaf',p_id);if leaf_epoch is null then return null;end if;
  body=jsonb_build_object('number',row_value->'number','status',row_value->'status','templateId',row_value->'template_id',
   'templateSnapshot',row_value->'template_snapshot','isFinal',row_value->'is_final','mandatory',row_value->'mandatory','leaf',true);
 elsif p_kind='area' then
  if not private.commercial_access(p_org,'project.view','projects') then return null;end if;
  select to_jsonb(a) into row_value from public.project_areas a where organization_id=p_org and project_id=p_project and id=p_id;
  if row_value is null then return null;end if;body=jsonb_build_object('name',row_value->'name');
 elsif p_kind='package' then
  if not private.ops_access(p_org,'execution.view',p_project) then return null;end if;
  select to_jsonb(w) into row_value from public.work_packages w where organization_id=p_org and project_id=p_project and id=p_id;
  if row_value is null then return null;end if;body=jsonb_build_object('name',row_value->'name');
 elsif p_kind='inspector' then
  if p_id<>auth.uid() or not private.is_active_user() or not private.operation_inspection_assignee(p_org,p_project,p_id) then return null;end if;
  select * into person from public.profiles where id=p_id;
  if person.id is null then return null;end if;
  body=jsonb_build_object('label',coalesce(nullif(person.full_name,''),'Organization member'));
  row_value=body;
 else return null;end if;
 epoch=private.operation_inspection_epoch(p_org,case when p_kind='predecessor' then 'record' else p_kind end,p_id);
 if epoch is null then return null;end if;
 if p_kind<>'inspector' then version=(row_value->>'version')::integer;end if;
 proof=jsonb_build_object('kind',p_kind,'id',p_id,'version',version,'context',(epoch->>0)||':'||
  md5(jsonb_build_array(p_org,p_project,auth.uid(),p_base,p_kind,p_id,version,epoch,leaf_epoch,row_value,body)::text));
 return jsonb_build_object('baseContext',p_base,'proof',proof,'eligible',true,'body',body);
end$$;

create function private.operation_inspection_document_inputs(p_org uuid,p_project uuid,p_record jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('header',private.execution_document_header(p_org,p_project),
  'area',(select name from public.project_areas where id=(p_record->>'area_id')::uuid),
  'inspector',(select full_name from public.profiles where id=(p_record->>'inspector_id')::uuid));
$$;
create function private.operation_inspection_document_commitment(p_nonce text,p_inputs_text text)
returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('version',1,'sha256',encode(extensions.digest(
  convert_to(E'operation-inspection-document-v1\n'||p_nonce||E'\n'||p_inputs_text,'UTF8'),'sha256'),'hex'));
$$;
create function private.operation_inspection_authority(p_org uuid,p_project uuid,p_operation text,p_record jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb;epoch jsonb;inputs jsonb;commitment jsonb;document_proof jsonb;nonce text;target jsonb;record_id uuid=(p_record->>'id')::uuid;
begin
 if p_operation not in ('inspection_save','inspection_approve') or p_record->>'organization_id' is distinct from p_org::text
  or p_record->>'project_id' is distinct from p_project::text or not private.operation_inspection_record_valid(p_record)
  or p_record->>'status' not in ('draft','in_progress') or (p_record->>'version')::integer>2147483646
  or not private.ops_access(p_org,case when p_operation='inspection_approve' then 'inspection.approve' else 'inspection.create' end,p_project)
 then return null;end if;
 base=private.operation_inspection_base(p_org,p_project,p_operation);epoch=private.operation_inspection_epoch(p_org,'record',record_id);
 if base is null or epoch is null then return null;end if;
 if p_operation='inspection_approve' then
  inputs=private.operation_inspection_document_inputs(p_org,p_project,p_record);
  if not private.operation_inspection_inputs_valid(inputs) then return null;end if;
  select e.nonce into nonce from private.operation_inspection_sources e where organization_id=p_org and kind='record' and id=record_id;
  if nonce is null or private.operation_inspection_epoch(p_org,'document',p_org) is null
   or private.operation_inspection_epoch(p_org,'profile_label',(p_record->>'inspector_id')::uuid) is null
   or (p_record->>'area_id' is not null and private.operation_inspection_epoch(p_org,'area',(p_record->>'area_id')::uuid) is null) then return null;end if;
  commitment=private.operation_inspection_document_commitment(nonce,inputs::text);
  document_proof=jsonb_build_array(private.operation_inspection_epoch(p_org,'document',p_org),
   private.operation_inspection_epoch(p_org,'profile_label',(p_record->>'inspector_id')::uuid),
   private.operation_inspection_epoch(p_org,'area',(p_record->>'area_id')::uuid),commitment);
 end if;
 target=jsonb_build_object('inspectionId',record_id,'version',p_record->'version','selection',null,
  'context',(epoch->>0)||':'||md5(jsonb_build_array(base,epoch,p_record,document_proof)::text));
 return jsonb_build_object('operation',p_operation,'target',target)
  ||case when p_operation='inspection_approve' then jsonb_build_object('documentCommitment',commitment) else '{}'::jsonb end;
end$$;

create function public.operation_inspection_context(p_org uuid,p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare creation jsonb;choices jsonb=private.operation_inspection_empty_choices();records jsonb='[]';entry jsonb;row_value jsonb;fragment jsonb;
 save_authority jsonb;approve_authority jsonb;result jsonb;kind text;key text;tab text;ids uuid[];record_id uuid;count_rows bigint;
 problem text;used_bytes bigint=2048;can_save boolean;can_approve boolean;area_view boolean;package_view boolean;
begin
 perform private.operation_inspection_scope(p_org,p_project);
 creation=private.operation_inspection_creation(p_org,p_project);
 if creation is null then problem='Current inspection project authority could not be confirmed.';end if;
 can_save=private.ops_access(p_org,'inspection.create',p_project);can_approve=private.ops_access(p_org,'inspection.approve',p_project);
 area_view=private.commercial_access(p_org,'project.view','projects');package_view=private.ops_access(p_org,'execution.view',p_project);
 select count(*) into count_rows from(select 1 from public.project_inspections where organization_id=p_org and project_id=p_project limit 501)x;
 if count_rows>500 then problem='The complete inspection inventory exceeds its review capacity.';end if;
 if problem is null then
  for row_value in select to_jsonb(i) from public.project_inspections i where organization_id=p_org and project_id=p_project order by id loop
   if octet_length(row_value::text)>1048576 or not private.operation_inspection_record_valid(row_value) then problem='A complete current physical inspection could not be confirmed.';exit;end if;
   save_authority=private.operation_inspection_authority(p_org,p_project,'inspection_save',row_value);
   approve_authority=private.operation_inspection_authority(p_org,p_project,'inspection_approve',row_value);
   if row_value->>'status' in ('draft','in_progress') and (row_value->>'version')::integer<=2147483646
    and (can_save and save_authority is null or can_approve and approve_authority is null) then
    problem='Complete current inspection action authority could not be confirmed.';exit;
   end if;
   entry=jsonb_build_object('record',row_value,'save',save_authority,'approve',approve_authority,'blockers',
    case when save_authority is null and approve_authority is null then '["The current inspection is final, cannot advance, or lacks current write permission."]'::jsonb else '[]'::jsonb end);
   used_bytes=used_bytes+octet_length(entry::text)+2;if used_bytes>1048576 then problem='The complete inspection review exceeds one MiB.';exit;end if;
   records=records||jsonb_build_array(entry);
  end loop;
 end if;
 if problem is null then
  foreach kind in array array['template','predecessor','area','package','inspector'] loop
   key=case kind when 'template' then 'templates' when 'predecessor' then 'predecessors' when 'area' then 'areas' when 'package' then 'packages' else 'inspectors' end;
   if kind='area' and not area_view or kind='package' and not package_view then continue;end if;
   if kind='template' then
    select array_agg(id order by id) into ids from(select id from public.inspection_templates where organization_id=p_org and active order by id limit 501)x;
   elsif kind='predecessor' then
    select array_agg(i.id order by i.id) into ids from public.project_inspections i where organization_id=p_org and project_id=p_project and status in ('failed','requires_rework')
     and not exists(select 1 from public.project_inspections child where child.predecessor_id=i.id);
   elsif kind in ('area','package') then
    tab=case kind when 'area' then 'project_areas' else 'work_packages' end;
    execute format('select array_agg(id order by id) from(select id from public.%I where organization_id=$1 and project_id=$2 order by id limit 501)x',tab) into ids using p_org,p_project;
   else ids=case when private.operation_inspection_assignee(p_org,p_project,auth.uid()) then array[auth.uid()] else '{}'::uuid[] end;
   end if;
   if cardinality(ids)>500 then problem='The complete inspection reference inventory exceeds its review capacity.';exit;end if;
   choices=jsonb_set(choices,array[key],'[]'::jsonb);
   foreach record_id in array coalesce(ids,'{}'::uuid[]) loop
    fragment=private.operation_inspection_fragment(p_org,p_project,creation->>'context',kind,record_id);
    if fragment is null then problem='Complete current inspection reference authority could not be confirmed.';exit;end if;
    used_bytes=used_bytes+octet_length(fragment::text)+2;if used_bytes>1048576 then problem='The complete inspection review exceeds one MiB.';exit;end if;
    choices=jsonb_set(choices,array[key],choices->key||jsonb_build_array(fragment));
   end loop;
   if problem is not null then exit;end if;
  end loop;
 end if;
 if problem is null then
  result=jsonb_build_object('organization_id',p_org,'project_id',p_project,'actor_id',auth.uid(),
   'access',jsonb_build_object('schemaVersion',1,'complete',true,'view',true,'submit',
    (creation->'canCreate'='true'::jsonb and jsonb_array_length(choices->'templates')>0 and jsonb_array_length(choices->'inspectors')>0)
     or exists(select 1 from jsonb_array_elements(records)x where x->'save'<>'null'::jsonb or x->'approve'<>'null'::jsonb)),
   'fieldPolicy',private.operation_inspection_policy(),'creation',creation,'records',records,'choices',choices,'reason',null);
  if octet_length(result::text)<=1048576 then return result;end if;problem='The complete inspection review exceeds one MiB.';
 end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'actor_id',auth.uid(),
  'access',jsonb_build_object('schemaVersion',1,'complete',false,'view',true,'submit',false),
  'fieldPolicy',private.operation_inspection_policy(),'creation',null,'records','[]'::jsonb,'choices',private.operation_inspection_empty_choices(),'reason',problem);
end$$;

create function private.operation_inspection_proof_valid(p_value jsonb,p_kind text)
returns boolean language plpgsql immutable set search_path='' as $$begin
 if jsonb_typeof(p_value) is distinct from 'object' or not(p_value ?& array['kind','id','version','context'])
  or p_value-array['kind','id','version','context']<>'{}' or p_value->>'kind' is distinct from p_kind
  or jsonb_typeof(p_value->'id') is distinct from 'string' or p_value->>'id'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  or jsonb_typeof(p_value->'context') is distinct from 'string' or p_value->>'context'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$'
 then return false;end if;
 if p_kind='inspector' then return p_value->'version'='null'::jsonb;end if;
 return jsonb_typeof(p_value->'version')='number' and p_value->>'version'~'^[1-9][0-9]{0,9}$' and (p_value->>'version')::bigint<=2147483647;
 exception when data_exception then return false;
end$$;
-- For these originals all non-string numbers are int32 versions. Subtract
-- JSONB's documented container separator spaces to measure the compact wire
-- budget without changing string whitespace or reconstructing JSON text.
create function private.operation_inspection_json_spaces(p_value jsonb) returns bigint language plpgsql immutable set search_path='' as $$
declare count_rows bigint;total bigint;x jsonb;begin
 if jsonb_typeof(p_value)='object' then
  select count(*) into count_rows from jsonb_each(p_value);total=count_rows+greatest(count_rows-1,0);
  for x in select value from jsonb_each(p_value) loop total=total+private.operation_inspection_json_spaces(x);end loop;
 elsif jsonb_typeof(p_value)='array' then
  total=greatest(jsonb_array_length(p_value)-1,0);
  for x in select jsonb_array_elements(p_value) loop total=total+private.operation_inspection_json_spaces(x);end loop;
 else total=0;end if;return total;
end$$;
create function private.operation_inspection_original(p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare original jsonb;selection jsonb=p_target->'selection';key text;fields text[];x jsonb;
 pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';begin
 if p_project is null or p_project::text!~pattern or p_submission is null or p_submission::text!~pattern
  or p_operation is null or p_operation not in ('inspection_create','inspection_save','inspection_approve')
  or jsonb_typeof(p_target) is distinct from 'object' or not(p_target ?& array['inspectionId','version','context','selection']) or p_target-array['inspectionId','version','context','selection']<>'{}'
  or jsonb_typeof(p_target->'version') is distinct from 'number' or p_target->>'version'!~'^(0|[1-9][0-9]{0,9})$' or (p_target->>'version')::bigint>2147483647
  or jsonb_typeof(p_target->'context') is distinct from 'string' or p_target->>'context'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$'
  or jsonb_typeof(p_values) is distinct from 'object'
 then raise exception 'Invalid original inspection identity' using errcode='22023';end if;
 if p_operation='inspection_create' then
  if p_target->'inspectionId' is distinct from 'null'::jsonb or p_target->>'version'<>'0'
   or jsonb_typeof(selection) is distinct from 'object' or not(selection ?& array['template','predecessor','area','package','inspector']) or selection-array['template','predecessor','area','package','inspector']<>'{}'
  then raise exception 'Invalid original inspection selection' using errcode='22023';end if;
  foreach key in array array['template','predecessor','area','package','inspector'] loop
   if key in ('predecessor','area','package') and selection->key='null'::jsonb then continue;end if;
   if not private.operation_inspection_proof_valid(selection->key,key) then raise exception 'Invalid original inspection reference proof' using errcode='22023';end if;
  end loop;
  fields=array['project_id','template_id','predecessor_id','area_id','work_package_id','inspector_id','inspection_date','notes'];
 else
  if jsonb_typeof(p_target->'inspectionId') is distinct from 'string' or p_target->>'inspectionId'!~pattern or p_target->>'version'='0' or selection is distinct from 'null'::jsonb
  then raise exception 'Invalid original saved inspection target' using errcode='22023';end if;
  fields=array['results','notes'];if p_operation='inspection_approve' then fields=array_append(fields,'status');end if;
 end if;
 if not(p_values ?& fields) or p_values-fields<>'{}' then raise exception 'Invalid original inspection fields' using errcode='22023';end if;
 foreach key in array fields loop
  if key='results' then
   if jsonb_typeof(p_values->key) is distinct from 'array' or jsonb_array_length(p_values->key)>100 then raise exception 'Invalid original inspection results' using errcode='22023';end if;
   for x in select jsonb_array_elements(p_values->key) loop
    if jsonb_typeof(x) is distinct from 'object' or not(x ?& array['key','result','note']) or x-array['key','result','note']<>'{}'
     or jsonb_typeof(x->'key') is distinct from 'string' or private.project_stage_field_utf16(x->>'key')>128
     or jsonb_typeof(x->'result') is distinct from 'string' or private.project_stage_field_utf16(x->>'result')>128
     or jsonb_typeof(x->'note') is distinct from 'string' or private.project_stage_field_utf16(x->>'note')>32768
    then raise exception 'Invalid original raw inspection checklist text' using errcode='22023';end if;
   end loop;
  elsif jsonb_typeof(p_values->key) is distinct from 'string' or private.project_stage_field_utf16(p_values->>key)>(case when key='notes' then 32768 else 128 end)
   then raise exception 'Invalid original raw inspection text' using errcode='22023';
  end if;
 end loop;
 original=jsonb_build_object('operation',p_operation,'projectId',p_project,'target',p_target,'values',p_values);
 if octet_length(original::text)-private.operation_inspection_json_spaces(original)>131072 then raise exception 'The original inspection exceeds its retention budget' using errcode='22023';end if;
 return original||jsonb_build_object('submissionId',p_submission);
end$$;
create function public.operation_inspection_receipt_read(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare original jsonb;stored private.operation_inspection_receipts;begin
 original=private.operation_inspection_original(p_project,p_operation,p_target,p_values,p_submission);
 perform private.operation_inspection_scope(p_org,p_project);
 select * into stored from private.operation_inspection_receipts where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id<>p_project or stored.original is distinct from original then raise exception 'The original inspection change changed' using errcode='40001';end if;
 if stored.receipt is null then raise exception 'The original inspection change is not yet confirmed' using errcode='40001';end if;
 return stored.receipt;
end$$;
create function private.operation_inspection_input(p_project uuid,p_operation text,p_target jsonb,p_values jsonb)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare result jsonb='{}';answers jsonb='[]';answer jsonb;row_value jsonb;key text;kind text;raw text;selection jsonb;
 pattern text='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$';begin
 if length(p_values->>'notes')>10000 then raise exception 'Keep inspection notes within 10000 characters' using errcode='22023';end if;
 if p_values->>'notes'<>'' then result=jsonb_build_object('notes',p_values->'notes');end if;
 if p_operation='inspection_create' then
  if p_values->>'project_id'!~pattern or lower(p_values->>'project_id') is distinct from p_project::text then raise exception 'Use the original inspection project' using errcode='22023';end if;
  result=result||jsonb_build_object('project_id',p_values->'project_id');
  foreach key in array array['template_id','predecessor_id','area_id','work_package_id','inspector_id'] loop
   kind=case key when 'work_package_id' then 'package' else replace(key,'_id','') end;
   raw=p_values->>key;selection=p_target->'selection'->kind;
   if raw='' then
    if selection<>'null'::jsonb then raise exception 'Review every selected inspection reference' using errcode='22023';end if;
   else
    if raw!~pattern or selection='null'::jsonb or selection->>'id' is distinct from lower(raw) then raise exception 'Review every selected inspection reference' using errcode='22023';end if;
    result=result||jsonb_build_object(key,p_values->key);
   end if;
  end loop;
  if p_values->>'inspection_date'<>'' then
   perform private.operation_plan_date(p_values->>'inspection_date');
   result=result||jsonb_build_object('inspection_date',p_values->'inspection_date');
  end if;
 else
  if (p_target->>'version')::integer>2147483646 then raise exception 'The current inspection version cannot advance' using errcode='22023';end if;
  if jsonb_array_length(p_values->'results') not between 1 and 100
   or (select count(distinct x->>'key') from jsonb_array_elements(p_values->'results')x)<>jsonb_array_length(p_values->'results')
  then raise exception 'Keep every original inspection checklist item exactly once' using errcode='22023';end if;
  for row_value in select jsonb_array_elements(p_values->'results') loop
   if row_value->>'key'!~'^[a-z][a-z0-9_]{0,63}$' or row_value->>'result' not in ('not_checked','pass','fail','na') or length(row_value->>'note')>3000
   then raise exception 'Review each inspection result and keep its note within 3000 characters' using errcode='22023';end if;
   answer=row_value;if row_value->>'note'='' then answer=answer-'note';end if;answers=answers||jsonb_build_array(answer);
  end loop;
  result=result||jsonb_build_object('id',p_target->'inspectionId','version',p_target->'version','results',answers);
  if p_operation='inspection_approve' then
   if p_values->>'status' not in ('passed','failed','requires_rework') then raise exception 'Choose the inspection decision' using errcode='22023';end if;
   result=result||jsonb_build_object('status',p_values->'status');
  end if;
 end if;
 if octet_length(result::text)>100000 then raise exception 'Keep the canonical inspection input within 100000 bytes' using errcode='22023';end if;
 return result;
end$$;

create function public.operation_inspection_commit(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare original jsonb;v_receipt jsonb;canonical jsonb;creation jsonb;authority jsonb;fragment jsonb;fragments jsonb='{}';prior jsonb;actual jsonb;expected jsonb;
 predecessor jsonb;snapshot jsonb;checklist jsonb;inputs jsonb;commitment jsonb;witness jsonb;nonce text;result jsonb;
 project_row public.projects;v_kind text;reference_id uuid;record_id uuid;saved_id uuid;actor uuid=auth.uid();yr integer;next_number bigint;expected_number text;
begin
 original=private.operation_inspection_original(p_project,p_operation,p_target,p_values,p_submission);
 v_receipt=public.operation_inspection_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);
 if v_receipt is not null then return v_receipt;end if;
 -- Shared catalogs use this order before organization and physical row locks.
 perform 1 from private.company_settings_global where id for share;
 if not found then raise exception 'Current company authority unavailable' using errcode='40001';end if;
 perform 1 from private.operation_inspection_global where id for share;
 if not found then raise exception 'Current inspection authority unavailable' using errcode='40001';end if;
 perform 1 from public.organizations where id=p_org for update;
 if not found then raise exception 'Inspection company unavailable' using errcode='42501';end if;
 v_receipt=public.operation_inspection_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);
 if v_receipt is not null then return v_receipt;end if;
 canonical=private.operation_inspection_input(p_project,p_operation,p_target,p_values);
 record_id=(p_target->>'inspectionId')::uuid;
 begin
  select * into project_row from public.projects where organization_id=p_org and id=p_project for share nowait;
  if not found then raise exception 'Inspection project unavailable' using errcode='42501';end if;
  perform 1 from public.organization_memberships where organization_id=p_org and user_id=actor for share nowait;
  if not found then raise exception 'Inspection membership unavailable' using errcode='42501';end if;
  perform 1 from public.profiles where id=actor for share nowait;
  if not found then raise exception 'Inspection actor unavailable' using errcode='42501';end if;
  perform 1 from public.project_execution_members where organization_id=p_org and project_id=p_project and user_id=actor order by id for share nowait;
  perform 1 from private.operation_inspection_company_sources where organization_id=p_org and
   (kind='authority' and id=p_org or kind='actor' and id=actor) order by kind,id for share nowait;
  perform 1 from private.operation_inspection_sources where organization_id=p_org and
   (kind='project' and id=p_project
    or kind='project_member' and id in(select id from public.project_execution_members where organization_id=p_org and project_id=p_project and user_id=actor))
   order by kind,id for share nowait;
  if p_operation='inspection_create' then
   foreach v_kind in array array['template','predecessor','area','package','inspector'] loop
    reference_id=(p_target->'selection'->v_kind->>'id')::uuid;if reference_id is null then continue;end if;
    if v_kind='template' then
     perform 1 from public.inspection_templates where organization_id=p_org and id=reference_id for share nowait;
    elsif v_kind='predecessor' then
     select to_jsonb(i) into predecessor from public.project_inspections i where organization_id=p_org and project_id=p_project and id=reference_id for update nowait;
    elsif v_kind='area' then
     perform 1 from public.project_areas where organization_id=p_org and project_id=p_project and id=reference_id for share nowait;
    elsif v_kind='package' then
     perform 1 from public.work_packages where organization_id=p_org and project_id=p_project and id=reference_id for share nowait;
    else
     perform 1 from public.organization_memberships where organization_id=p_org and user_id=reference_id for share nowait;
     perform 1 from public.profiles where id=reference_id for share nowait;
     perform 1 from public.project_execution_members where organization_id=p_org and project_id=p_project and user_id=reference_id order by id for share nowait;
    end if;
    perform 1 from private.operation_inspection_sources s where s.organization_id=p_org and s.id=reference_id
     and (s.kind=case when v_kind='predecessor' then 'record' else v_kind end or v_kind='predecessor' and s.kind='leaf')
     order by s.kind,s.id for share nowait;
    perform 1 from private.operation_inspection_company_sources s where s.organization_id=p_org and s.id=reference_id and s.kind=v_kind for share nowait;
   end loop;
   select extract(year from now() at time zone default_timezone)::integer into yr from public.organizations where id=p_org;
   select last_number+1 into next_number from private.finance_sequences where organization_id=p_org and kind='inspection' and year=yr for update nowait;
   next_number=coalesce(next_number,1);expected_number='INSP-'||yr||'-'||lpad(next_number::text,greatest(6,length(next_number::text)),'0');
   if exists(select 1 from public.project_inspections where organization_id=p_org and number=expected_number) then raise exception 'The next canonical inspection number is unavailable' using errcode='40001';end if;
  else
   select to_jsonb(i) into prior from public.project_inspections i where organization_id=p_org and project_id=p_project and id=record_id for update nowait;
   if prior is null then raise exception 'The reviewed inspection is unavailable' using errcode='40001';end if;
   perform 1 from private.operation_inspection_sources where organization_id=p_org and kind='record' and id=record_id for share nowait;
   if p_operation='inspection_approve' then
    perform 1 from public.organization_quotation_settings where organization_id=p_org for share nowait;
    perform 1 from public.project_areas where id=(prior->>'area_id')::uuid for share nowait;
    perform 1 from public.profiles where id=(prior->>'inspector_id')::uuid for share nowait;
    perform 1 from private.operation_inspection_sources where organization_id=p_org and kind='area' and id=(prior->>'area_id')::uuid for share nowait;
    perform 1 from private.operation_inspection_company_sources where organization_id=p_org and
     (kind='document' and id=p_org or kind='profile_label' and id=(prior->>'inspector_id')::uuid)
     order by kind,id for share nowait;
   end if;
  end if;
 exception when lock_not_available then
  raise exception 'The inspection, selected reference or current authority is changing. Review the retained original after that change.' using errcode='40001';
 end;
 -- Only the captured base and selected fragments are revalidated. Unrelated
 -- inserts, changed choices, or a larger later inventory cannot rebind them.
 if p_operation='inspection_create' then
  creation=private.operation_inspection_creation(p_org,p_project);
  if creation is null or creation->>'context' is distinct from p_target->>'context' then raise exception 'The inspection creation authority changed. Review the retained original.' using errcode='40001';end if;
  if creation->'canCreate' is distinct from 'true'::jsonb then raise exception 'Current inspection creation permission is required' using errcode='42501';end if;
  foreach v_kind in array array['template','predecessor','area','package','inspector'] loop
   reference_id=(p_target->'selection'->v_kind->>'id')::uuid;fragment=null;
   if reference_id is not null then
    fragment=private.operation_inspection_fragment(p_org,p_project,creation->>'context',v_kind,reference_id);
    if fragment is null or fragment->'proof' is distinct from p_target->'selection'->v_kind then raise exception 'A selected inspection reference changed. Review the retained original.' using errcode='40001';end if;
   end if;fragments=fragments||jsonb_build_object(v_kind,fragment);
  end loop;
  if predecessor is not null and predecessor->'template_id' is distinct from fragments->'template'->'proof'->'id' then raise exception 'Reinspect the latest failed inspection of this template' using errcode='40001';end if;
  snapshot=coalesce(predecessor->'template_snapshot',fragments->'template'->'body'->'snapshot');
  select jsonb_agg(x||jsonb_build_object('result','not_checked','note','') order by n) into checklist from jsonb_array_elements(snapshot->'checklist') with ordinality a(x,n);
 else
  authority=private.operation_inspection_authority(p_org,p_project,p_operation,prior);
  if authority is null or authority->'target' is distinct from p_target then raise exception 'The inspection action authority changed. Review the retained original.' using errcode='40001';end if;
  checklist=private.ops_results(prior->'template_snapshot'->'checklist',canonical->'results',p_operation='inspection_approve');
  if p_operation='inspection_approve' then
   if canonical->>'status'='passed' and exists(select 1 from jsonb_array_elements(checklist)x where x->>'result'='fail' or (x->>'required')::boolean and x->>'result'<>'pass')
    then raise exception 'Failed or unchecked inspection requirements cannot pass' using errcode='23514';end if;
   inputs=private.operation_inspection_document_inputs(p_org,p_project,prior);
   select e.nonce into nonce from private.operation_inspection_sources e where organization_id=p_org and kind='record' and id=record_id;
   commitment=private.operation_inspection_document_commitment(nonce,inputs::text);
   if commitment is distinct from authority->'documentCommitment' then raise exception 'The reviewed inspection document inputs changed' using errcode='40001';end if;
   witness=jsonb_build_object('nonce',nonce,'inputsText',inputs::text);
  end if;
 end if;
 insert into private.operation_inspection_receipts(organization_id,actor_id,submission_id,project_id,original) values(p_org,actor,p_submission,p_project,original);
 saved_id=public.operations_inspection(p_org,replace(p_operation,'inspection_',''),canonical);
 select to_jsonb(i) into actual from public.project_inspections i where organization_id=p_org and project_id=p_project and id=saved_id;
 if p_operation='inspection_create' then
  expected=jsonb_build_object('id',saved_id,'organization_id',p_org,'project_id',p_project,'template_id',canonical->'template_id',
   'area_id',canonical->'area_id','work_package_id',canonical->'work_package_id','predecessor_id',canonical->'predecessor_id',
   'number',expected_number,'inspector_id',canonical->'inspector_id','status','draft',
   'inspection_date',coalesce((canonical->>'inspection_date')::date,current_date),'is_final',snapshot->'is_final','mandatory',snapshot->'mandatory',
   'template_snapshot',snapshot,'checklist',checklist,'notes',coalesce(canonical->>'notes',''),'approved_at',null,'approved_by',null,'document_snapshot',null,
   'version',1,'created_by',actor,'created_at',now(),'updated_at',now());
  if predecessor is not null and predecessor is distinct from (select to_jsonb(i) from public.project_inspections i where id=(predecessor->>'id')::uuid)
   then raise exception 'Creating a reinspection must preserve its predecessor' using errcode='40001';end if;
 else
  if saved_id is distinct from record_id then raise exception 'The exact original inspection was not acknowledged' using errcode='40001';end if;
  expected=prior||jsonb_build_object('version',(p_target->>'version')::integer+1,'updated_at',now(),'checklist',checklist,
   'notes',coalesce(canonical->>'notes',prior->>'notes'),'status',case when p_operation='inspection_save' then 'in_progress' else canonical->>'status' end);
  if p_operation='inspection_approve' then
   expected=expected||jsonb_build_object('approved_at',now(),'approved_by',actor,'document_snapshot',inputs->'header'||jsonb_build_object(
    'kind','inspection','number',prior->'number','date',prior->'inspection_date','type',prior->'template_snapshot'->'name','area',inputs->'area',
    'inspector',inputs->'inspector','checklist',checklist,'result',canonical->'status','notes',coalesce(canonical->>'notes',prior->>'notes')));
  end if;
 end if;
 -- Populate the existing physical composite to normalize canonical UUID/date
 -- spellings without changing the immutable raw original or frozen JSON text.
 expected=to_jsonb(jsonb_populate_record(null::public.project_inspections,expected));
 if actual is distinct from expected or not private.operation_inspection_record_valid(actual) then raise exception 'The exact original inspection row was not acknowledged' using errcode='40001';end if;
 result=jsonb_build_object('entity','project_inspections','id',saved_id,'version',actual->'version','status',actual->'status','record',actual,
  'documentCommitment',commitment,'documentWitness',witness);
 v_receipt=jsonb_build_object('organization_id',p_org,'actor_id',actor,'project_id',p_project,'submission_id',p_submission,
  'operation',p_operation,'target',p_target,'values',p_values,'result',result);
 if octet_length(v_receipt::text)>2097152 then raise exception 'The exact inspection acknowledgment exceeds its retention budget' using errcode='40001';end if;
 update private.operation_inspection_receipts set receipt=v_receipt,completed_at=now() where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 return v_receipt;
end$$;

do $feed$ declare entry record;begin
 for entry in select * from (values ('private.operation_inspection_global'::regclass,'global'),('private.operation_inspection_company_sources'::regclass,'tenant'),('private.operation_inspection_sources'::regclass,'project'),('private.operation_inspection_receipts'::regclass,'project')) x(tab,mode) loop
  insert into private.mobile_project_feed_dependencies(relation,mode) values(entry.tab,entry.mode);
  execute format('create trigger mobile_project_feed_changed after insert or update or delete on %s for each row execute function private.mobile_project_feed_changed(%L)',entry.tab,entry.mode);
  execute format('create trigger mobile_project_feed_truncated after truncate on %s for each statement execute function private.mobile_project_feed_truncated()',entry.tab);
 end loop;perform private.mobile_project_feed_enqueue('global');
end$feed$;
do $private$ declare f record;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and p.proname like 'operation_inspection_%' loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
 end loop;
end$private$;
revoke all on function public.operation_inspection_context(uuid,uuid),public.operation_inspection_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),
 public.operation_inspection_commit(uuid,uuid,text,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.operation_inspection_context(uuid,uuid),public.operation_inspection_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),
 public.operation_inspection_commit(uuid,uuid,text,jsonb,jsonb,uuid) to authenticated;
do $reset$ declare entries text;targets regclass[]=private.test_reset_targets()||array['private.operation_inspection_sources'::regclass,'private.operation_inspection_receipts'::regclass];begin
 select string_agg(quote_literal(format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord) into entries
 from unnest(targets) with ordinality t(target,ord) join pg_class c on c.oid=t.target join pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path='' as $body$ select array[%s]::regclass[] $body$$def$,entries);
end$reset$;
commit;
