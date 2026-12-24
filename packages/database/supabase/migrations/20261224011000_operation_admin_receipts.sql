-- Retained operation administration uses the existing operations_save writer.
-- Raw preparation, reviewed source and exact original receipts are independent.
begin;
create table private.operation_admin_epochs(
 organization_id uuid not null references public.organizations(id) on delete cascade,
 action text not null check(action in ('save_project_execution_members','save_inventory_locations','save_vendor_execution_profiles','save_inspection_templates','save_handover_templates')),
 generation uuid not null default gen_random_uuid(),primary key(organization_id,action)
);
insert into private.operation_admin_epochs(organization_id,action) select id,a from public.organizations cross join unnest(array['save_project_execution_members','save_inventory_locations','save_vendor_execution_profiles','save_inspection_templates','save_handover_templates'])a;
create table private.operation_admin_receipts(
 organization_id uuid not null references public.organizations(id) on delete cascade,
 actor_id uuid not null references public.profiles(id),submission_id uuid not null,
 original jsonb not null,receipt jsonb,created_at timestamptz not null default now(),completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),
 check(jsonb_typeof(original)='object'),check((receipt is null)=(completed_at is null))
);
create function private.operation_admin_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare org uuid;affected_action text;affected_actions text[];begin
 affected_actions=case tg_table_name when 'projects' then array['save_project_execution_members','save_inventory_locations'] when 'project_execution_members' then array['save_project_execution_members','save_inventory_locations'] when 'inventory_locations' then array['save_inventory_locations'] when 'inventory_movements' then array['save_inventory_locations'] when 'vendors' then array['save_vendor_execution_profiles'] when 'vendor_execution_profiles' then array['save_vendor_execution_profiles'] when 'inspection_templates' then array['save_inspection_templates'] when 'handover_templates' then array['save_handover_templates'] else array['save_project_execution_members','save_inventory_locations','save_vendor_execution_profiles','save_inspection_templates','save_handover_templates'] end;
 -- Acquire all epoch rows in organization order. Commands take an organization
 -- lock first and use NOWAIT on source/epoch rows, so an external row update
 -- cannot produce a reverse-lock wait cycle with a retained command.
 for org in
  with rows as(select distinct v from unnest(array[case when tg_op<>'INSERT' then to_jsonb(old) end,case when tg_op<>'DELETE' then to_jsonb(new) end])v where v is not null),
  affected as(select case when tg_table_name='organizations' then (v->>'id')::uuid else (v->>'organization_id')::uuid end id from rows where tg_table_name<>'profiles'
   union select m.organization_id from public.organization_memberships m join rows on m.user_id=(v->>'id')::uuid where tg_table_name='profiles')
  select id from affected where id is not null order by id
 loop
  if exists(select 1 from public.organizations where id=org) then for affected_action in select unnest(affected_actions) order by 1 loop insert into private.operation_admin_epochs(organization_id,action) values(org,affected_action) on conflict(organization_id,action) do update set generation=gen_random_uuid();end loop;end if;
 end loop;
 if tg_op='DELETE' then return old;else return new;end if;
end$$;
do $deps$ declare tab text;begin
 foreach tab in array array['organizations','profiles','organization_memberships','membership_roles','roles','role_permissions','branches','organization_entitlements','projects','project_execution_members','inventory_locations','inventory_movements','vendors','vendor_execution_profiles','inspection_templates','handover_templates'] loop
  execute format('create trigger operation_admin_changed after insert or update or delete on public.%I for each row execute function private.operation_admin_changed()',tab);
  execute format('create trigger operation_admin_reset before truncate on public.%I for each statement execute function private.company_settings_global_changed()',tab);
 end loop;
end$deps$;
create function private.operation_admin_permissions(p_action text) returns text[] language sql immutable set search_path='' as $$
 select case p_action when 'save_project_execution_members' then array['execution.view','execution.manage','project_execution_members']
 when 'save_inventory_locations' then array['inventory.view','inventory.manage','inventory_locations']
 when 'save_vendor_execution_profiles' then array['subcontractor.view','subcontractor.manage','vendor_execution_profiles']
 when 'save_inspection_templates' then array['inspection.view','inspection.manage_templates','inspection_templates']
 when 'save_handover_templates' then array['handover.view','handover.create','handover_templates'] end;
$$;
create function private.operation_admin_scope(p_org uuid,p_action text,p_project uuid,p_record uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare spec text[]=private.operation_admin_permissions(p_action);r jsonb;begin
 if spec is null or auth.uid() is null or not private.is_active_user() or not coalesce(private.ops_access(p_org,spec[1],p_project),false) or p_action<>'save_project_execution_members' and p_project is not null
 or p_action='save_project_execution_members' and p_record is not null and p_project is null then raise exception 'Administration source unavailable' using errcode='42501';end if;
 if p_record is not null then
  execute format('select to_jsonb(t) from public.%I t where organization_id=$1 and id=$2',spec[3]) into r using p_org,p_record;
  if r is null or p_action='save_project_execution_members' and r->>'project_id' is distinct from p_project::text
   or p_action='save_inventory_locations' and not (private.has_permission(p_org,'inventory.view_all') or private.ops_project(p_org,(r->>'site_project_id')::uuid))
  then raise exception 'Administration record unavailable' using errcode='42501';end if;
 end if;return r;
end$$;
create function public.operation_admin_context(p_org uuid,p_action text,p_project uuid default null,p_record uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare spec text[]=private.operation_admin_permissions(p_action);r jsonb;choices jsonb;projects jsonb='[]';members jsonb='[]';vendors jsonb='[]';source text;epoch uuid;global_epoch uuid;result jsonb;can_write boolean;
begin
 r=private.operation_admin_scope(p_org,p_action,p_project,p_record);
 can_write=private.ops_access(p_org,spec[2],p_project);
 if p_action in ('save_project_execution_members','save_inventory_locations') and private.ops_access(p_org,'execution.view',p_project) then
  select coalesce(jsonb_agg(x),'[]') into projects from(select id,name label from public.projects where organization_id=p_org and private.ops_project(p_org,id) and (p_project is null or id=p_project) order by id limit 251)x;
 end if;
 if p_action='save_project_execution_members' and private.ops_access(p_org,'execution.view',p_project) then
  select coalesce(jsonb_agg(x),'[]') into members from(select m.user_id id,coalesce(nullif(p.full_name,''),'Organization member') label from public.organization_memberships m join public.profiles p on p.id=m.user_id where m.organization_id=p_org and m.status='active' and p.status='active' order by m.user_id limit 251)x;
 end if;
 if p_action='save_vendor_execution_profiles' and private.is_active_user() and private.execution_access(p_org,'vendor.view') then
  select coalesce(jsonb_agg(x),'[]') into vendors from(select id,coalesce(nullif(name,''),'Vendor') label from public.vendors where organization_id=p_org and status='active' order by id limit 251)x;
 end if;
 if greatest(jsonb_array_length(projects),jsonb_array_length(members),jsonb_array_length(vendors))>250 then raise exception 'The complete administration choices exceed the retained source capacity' using errcode='54000';end if;
 select generation into epoch from private.operation_admin_epochs where organization_id=p_org and action=p_action;
 select marker into global_epoch from private.company_settings_global where id;
 if epoch is null or global_epoch is null then raise exception 'Current administration authority unavailable' using errcode='40001';end if;
 choices=jsonb_build_object('projects',projects,'members',members,'vendors',vendors);
 source=encode(extensions.digest(convert_to(jsonb_build_array(p_org,auth.uid(),p_action,p_project,p_record,epoch,global_epoch,r,choices,can_write)::text,'UTF8'),'sha256'),'hex');
 result=jsonb_build_object('organizationId',p_org,'actorId',auth.uid(),'operation',p_action,'projectId',p_project,
 'target',jsonb_build_object('recordId',p_record,'version',coalesce((r->>'version')::integer,0),'source',source),'record',r,'choices',choices,
 'access',jsonb_build_object('schemaVersion',1,'view',true,'complete',true,'submit',can_write,'locationIdentityEditable',p_action<>'save_inventory_locations' or p_record is null or not exists(select 1 from public.inventory_movements where organization_id=p_org and location_id=p_record)));
 if octet_length(result::text)>1048576 then raise exception 'The complete administration source exceeds its retention budget' using errcode='54000';end if;return result;
end$$;
-- Recovery read authority does not depend on a complete editable choice set.
-- It exposes only readable scopes; original raw references are checked natively
-- and receipt lookups independently recheck canonical scope on the server.
create function public.operation_admin_access_context(p_org uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actions jsonb;projects jsonb='[]';result jsonb;begin
 if auth.uid() is null or not private.is_active_user() then raise exception 'Administration recovery unavailable' using errcode='42501';end if;
 select coalesce(jsonb_agg(a order by a),'[]') into actions from unnest(array['save_project_execution_members','save_inventory_locations','save_vendor_execution_profiles','save_inspection_templates','save_handover_templates'])a where private.ops_access(p_org,(private.operation_admin_permissions(a))[1],null);
 if jsonb_array_length(actions)=0 then raise exception 'Administration recovery unavailable' using errcode='42501';end if;
 if actions ? 'save_project_execution_members' or actions ? 'save_inventory_locations' then select coalesce(jsonb_agg(id order by id),'[]') into projects from(select id from public.projects where organization_id=p_org and private.ops_project(p_org,id) order by id limit 5001)x;end if;
 if jsonb_array_length(projects)>5000 then raise exception 'Administration recovery scope exceeds its complete read budget' using errcode='54000';end if;
 return jsonb_build_object('organizationId',p_org,'actorId',auth.uid(),'actions',actions,'projectIds',projects,'inventoryAll',private.has_permission(p_org,'inventory.view_all'));
end$$;
create function private.operation_admin_input(p_action text,p_project uuid,p_target jsonb,p_values jsonb) returns jsonb language plpgsql immutable set search_path='' as $$
declare fields text[];bools text[];key text;v jsonb;item jsonb;result jsonb='{}';record_id uuid;version integer;begin
 case p_action
 when 'save_project_execution_members' then fields=array['project_id','user_id','active'];bools=array['active'];
 when 'save_inventory_locations' then fields=array['name','kind','site_project_id','active','notes'];bools=array['active'];
 when 'save_vendor_execution_profiles' then fields=array['vendor_id','specialization','service_areas','active','notes'];bools=array['active'];
 when 'save_inspection_templates' then fields=array['name','kind','is_final','mandatory','active','checklist'];bools=array['is_final','mandatory','active'];
 when 'save_handover_templates' then fields=array['name','active','checklist'];bools=array['active'];
 else raise exception 'Unknown administration action' using errcode='22023';end case;
 if jsonb_typeof(p_target) is distinct from 'object' or p_target-array['recordId','version','source']<>'{}' or not(p_target ?& array['recordId','version','source']) or coalesce(p_target->>'source','')!~'^[0-9a-f]{64}$'
 or jsonb_typeof(p_target->'version') is distinct from 'number' or (p_target->>'version')!~'^(0|[1-9][0-9]*)$'
 or jsonb_typeof(p_values) is distinct from 'object' or not(p_values ?& fields) or p_values-fields<>'{}' or octet_length(p_values::text)>131072 then raise exception 'Keep the exact administration source and raw fields' using errcode='22023';end if;
 record_id=(p_target->>'recordId')::uuid;version=(p_target->>'version')::integer;
 if record_id is null and version<>0 or record_id is not null and version not between 1 and 2147483646 then raise exception 'Keep the original administration version' using errcode='22023';end if;
 foreach key in array fields loop
  v=p_values->key;
  if key=any(bools) then
   if jsonb_typeof(v) is distinct from 'boolean' then raise exception 'Use the original Boolean choice' using errcode='22023';end if;result=result||jsonb_build_object(key,v);
  elsif key='checklist' then
   if not private.ops_checklist(v) then raise exception 'Complete the original checklist' using errcode='22023';end if;result=result||jsonb_build_object(key,v);
  else
   if jsonb_typeof(v) is distinct from 'string' or length(p_values->>key)>10000 then raise exception 'Check the administration text fields' using errcode='22023';end if;
   if key='site_project_id' and p_values->>key='' then result=result||jsonb_build_object(key,null);else result=result||jsonb_build_object(key,v);end if;
  end if;
 end loop;
 if p_action='save_project_execution_members' and p_project is not null and (p_values->>'project_id')::uuid is distinct from p_project or p_action<>'save_project_execution_members' and p_project is not null then raise exception 'Keep the original administration scope' using errcode='22023';end if;
 if record_id is not null then result=result||jsonb_build_object('id',record_id,'version',version);end if;
 if octet_length(result::text)>60000 then raise exception 'The canonical administration input exceeds 60000 bytes' using errcode='22023';end if;return result;
end$$;
create function private.operation_admin_original(p_action text,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid) returns jsonb language plpgsql immutable set search_path='' as $$begin
 if private.operation_admin_permissions(p_action) is null or p_submission is null or jsonb_typeof(p_target) is distinct from 'object' or jsonb_typeof(p_values) is distinct from 'object' or octet_length(p_values::text)>131072 then raise exception 'Invalid original administration identity' using errcode='22023';end if;
 return jsonb_build_object('operation',p_action,'projectId',p_project,'target',p_target,'values',p_values,'submissionId',p_submission);
end$$;
create function public.operation_admin_receipt_read(p_org uuid,p_action text,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare expected jsonb;prior private.operation_admin_receipts;begin
 expected=private.operation_admin_original(p_action,p_project,p_target,p_values,p_submission);
 perform private.operation_admin_scope(p_org,p_action,p_project,null);
 select * into prior from private.operation_admin_receipts where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if prior.submission_id is null then return null;end if;
 if prior.original is distinct from expected then raise exception 'The original administration identity cannot be reused' using errcode='22023';end if;
 if prior.receipt is null then raise exception 'The original administration outcome remains unconfirmed' using errcode='40001';end if;
 if p_action='save_project_execution_members' and not coalesce(private.ops_project(p_org,(prior.receipt#>>'{result,record,project_id}')::uuid),false) then raise exception 'Original project scope unavailable' using errcode='42501';end if;
 -- A restricted inventory reader must still see the saved location's scope.
 if p_action='save_inventory_locations' and not(private.has_permission(p_org,'inventory.view_all') or private.ops_project(p_org,(prior.receipt#>>'{result,record,site_project_id}')::uuid)) then raise exception 'Original location scope unavailable' using errcode='42501';end if;
 return prior.receipt;
end$$;
create function public.operation_admin_commit(p_org uuid,p_action text,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare prior jsonb;original jsonb;context jsonb;input jsonb;r jsonb;ack jsonb;saved uuid;record_id uuid;spec text[]=private.operation_admin_permissions(p_action);reference_id uuid;expected jsonb;field text;begin
 original=private.operation_admin_original(p_action,p_project,p_target,p_values,p_submission);
 ack=public.operation_admin_receipt_read(p_org,p_action,p_project,p_target,p_values,p_submission);if ack is not null then return ack;end if;
 perform 1 from private.company_settings_global where id for share;
 perform 1 from public.organizations where id=p_org for update;if not found then raise exception 'Administration company unavailable' using errcode='42501';end if;
 ack=public.operation_admin_receipt_read(p_org,p_action,p_project,p_target,p_values,p_submission);if ack is not null then return ack;end if;
 input=private.operation_admin_input(p_action,p_project,p_target,p_values);record_id=(p_target->>'recordId')::uuid;
 begin
  perform 1 from private.operation_admin_epochs where organization_id=p_org and action=p_action for share nowait;
  perform 1 from public.organization_memberships where organization_id=p_org and user_id=auth.uid() for share nowait;
  perform 1 from public.profiles where id=auth.uid() for share nowait;
  if record_id is not null then execute format('select to_jsonb(t) from public.%I t where organization_id=$1 and id=$2 for update nowait',spec[3]) into prior using p_org,record_id;end if;
  if p_project is not null then perform 1 from public.projects where organization_id=p_org and id=p_project for share nowait;end if;
  if p_action='save_project_execution_members' then
   perform 1 from public.projects where organization_id=p_org and id=(input->>'project_id')::uuid for share nowait;
   reference_id=(input->>'user_id')::uuid;
   perform 1 from public.organization_memberships where organization_id=p_org and user_id=reference_id for share nowait;
   perform 1 from public.profiles where id=reference_id for share nowait;
  elsif p_action='save_inventory_locations' and input->>'site_project_id' is not null then
   perform 1 from public.projects where organization_id=p_org and id=(input->>'site_project_id')::uuid for share nowait;
  elsif p_action='save_vendor_execution_profiles' then
   perform 1 from public.vendors where organization_id=p_org and id=(input->>'vendor_id')::uuid for share nowait;
  end if;
 exception when lock_not_available then raise exception 'Administration source changed; review the saved original' using errcode='40001';end;
 context=public.operation_admin_context(p_org,p_action,p_project,record_id);
 if context->'target' is distinct from p_target or not(context#>>'{access,submit}')::boolean then raise exception 'Review the current administration source before submitting' using errcode='40001';end if;
 if p_action='save_project_execution_members' and (not exists(select 1 from jsonb_array_elements(context#>'{choices,members}')x where x->>'id'=input->>'user_id') or not exists(select 1 from jsonb_array_elements(context#>'{choices,projects}')x where x->>'id'=input->>'project_id'))
 or p_action='save_vendor_execution_profiles' and not exists(select 1 from jsonb_array_elements(context#>'{choices,vendors}')x where x->>'id'=input->>'vendor_id')
 or p_action='save_inventory_locations' and input->>'site_project_id' is not null and not exists(select 1 from jsonb_array_elements(context#>'{choices,projects}')x where x->>'id'=input->>'site_project_id') then raise exception 'Select a currently readable administration reference' using errcode='42501';end if;
 insert into private.operation_admin_receipts(organization_id,actor_id,submission_id,original) values(p_org,auth.uid(),p_submission,original);
 saved=public.operations_save(p_org,spec[3],input);
 execute format('select to_jsonb(t) from public.%I t where organization_id=$1 and id=$2',spec[3]) into r using p_org,saved;
 if r is null or r->>'organization_id'<>p_org::text or (r->>'version')::integer<>(p_target->>'version')::integer+1 or record_id is not null and saved<>record_id then raise exception 'The exact administration record was not acknowledged' using errcode='40001';end if;
 for field in select jsonb_object_keys(input-'id'-'version') loop if r->field is distinct from input->field then raise exception 'The exact administration fields were not acknowledged' using errcode='40001';end if;end loop;
 if prior is null and (r->>'created_by' is distinct from auth.uid()::text or (r->>'created_at')::timestamptz is distinct from now() or (r->>'updated_at')::timestamptz is distinct from now()) then raise exception 'The exact administration creation metadata was not acknowledged' using errcode='40001';end if;
 if prior is not null and r-(array(select jsonb_object_keys(input-'id'-'version'))||array['version','updated_at']) is distinct from prior-(array(select jsonb_object_keys(input-'id'-'version'))||array['version','updated_at']) then raise exception 'Unrelated administration fields changed' using errcode='40001';end if;
 ack=jsonb_build_object('ok',true,'organizationId',p_org,'actorId',auth.uid(),'submissionId',p_submission,'operation',p_action,'projectId',p_project,'target',p_target,'values',p_values,
 'result',jsonb_build_object('entity',spec[3],'id',saved,'version',r->'version','record',r));
 if octet_length(ack::text)>262144 then raise exception 'The complete administration receipt exceeds its retention budget' using errcode='54000';end if;
 update private.operation_admin_receipts set receipt=ack,completed_at=now() where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 return ack;
end$$;
create function private.operation_admin_receipt_immutable() returns trigger language plpgsql security definer set search_path='' as $$begin
 if tg_op='DELETE' then
  if coalesce(current_setting('business_os.test_reset_org',true),'')=old.organization_id::text and private.owner_test_reset_allowed(old.organization_id) then return old;end if;
  if exists(select 1 from public.organizations where id=old.organization_id) then raise exception 'The original administration receipt is retained' using errcode='40001';end if;return old;
 end if;
 if old.receipt is not null or new.receipt is null or new.completed_at is null or to_jsonb(new)-array['receipt','completed_at'] is distinct from to_jsonb(old)-array['receipt','completed_at'] then raise exception 'Original administration receipts are immutable' using errcode='40001';end if;return new;
end$$;
create trigger operation_admin_receipt_immutable before update or delete on private.operation_admin_receipts for each row execute function private.operation_admin_receipt_immutable();
do $private$ declare t text;f record;begin
 foreach t in array array['operation_admin_epochs','operation_admin_receipts'] loop
  execute format('alter table private.%I enable row level security',t);execute format('alter table private.%I force row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated',t);
  execute format('create policy administration_private on private.%I as restrictive for all to anon,authenticated using(false) with check(false)',t);
 end loop;
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname like 'operation_admin_%' loop execute format('revoke all on function %s from public,anon,authenticated',f.signature);end loop;
end$private$;
comment on function public.operation_admin_context(uuid,text,uuid,uuid) is E'@nullable-args: p_project, p_record';
comment on function public.operation_admin_commit(uuid,text,uuid,jsonb,jsonb,uuid) is E'@nullable-args: p_project';
comment on function public.operation_admin_receipt_read(uuid,text,uuid,jsonb,jsonb,uuid) is E'@nullable-args: p_project';
revoke all on function public.operation_admin_access_context(uuid),public.operation_admin_context(uuid,text,uuid,uuid),public.operation_admin_commit(uuid,text,uuid,jsonb,jsonb,uuid),public.operation_admin_receipt_read(uuid,text,uuid,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.operation_admin_access_context(uuid),public.operation_admin_context(uuid,text,uuid,uuid),public.operation_admin_commit(uuid,text,uuid,jsonb,jsonb,uuid),public.operation_admin_receipt_read(uuid,text,uuid,jsonb,jsonb,uuid) to authenticated;
do $reset$ declare entries text;targets regclass[]=private.test_reset_targets()||array['private.operation_admin_receipts'::regclass];begin
 select string_agg(quote_literal(format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord) into entries from unnest(targets)with ordinality t(target,ord)join pg_class c on c.oid=t.target join pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path='' as $body$ select array[%s]::regclass[] $body$$def$,entries);
end$reset$;
commit;
