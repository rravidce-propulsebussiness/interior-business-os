-- Retained material issue requests call the existing demand writer. No stock
-- movement, expense, payment, or supplier order is inferred by this boundary.
begin;
create table private.operation_request_sources (
 organization_id uuid primary key references public.organizations(id) on delete cascade,
 generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0)
);
insert into private.operation_request_sources(organization_id) select id from public.organizations;
-- Catalog/authority changes invalidate creation review. Request writes have a
-- separate generation so independently queued creations keep their source.
create table private.operation_request_record_sources (
 organization_id uuid not null,project_id uuid not null,request_id uuid not null,
 generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0),
 primary key(organization_id,request_id),
 foreign key(organization_id,project_id,request_id) references public.material_issue_requests(organization_id,project_id,id) on delete cascade
);
insert into private.operation_request_record_sources(organization_id,project_id,request_id)
 select organization_id,project_id,id from public.material_issue_requests;
create table private.operation_request_receipts (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 actor_id uuid not null references public.profiles(id),submission_id uuid not null,project_id uuid not null,
 original jsonb not null check(jsonb_typeof(original)='object'),receipt jsonb,created_at timestamptz not null default now(),completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 check((receipt is null and completed_at is null) or (receipt is not null and completed_at is not null and jsonb_typeof(receipt)='object'))
);
create index operation_request_receipts_project on private.operation_request_receipts(organization_id,project_id,completed_at);
alter table private.operation_request_sources enable row level security;
alter table private.operation_request_sources force row level security;
alter table private.operation_request_record_sources enable row level security;
alter table private.operation_request_record_sources force row level security;
alter table private.operation_request_receipts enable row level security;
alter table private.operation_request_receipts force row level security;
revoke all on private.operation_request_sources,private.operation_request_record_sources,private.operation_request_receipts from public,anon,authenticated;
create policy operation_request_sources_private on private.operation_request_sources as restrictive for all to anon,authenticated using(false) with check(false);
create policy operation_request_record_sources_private on private.operation_request_record_sources as restrictive for all to anon,authenticated using(false) with check(false);
create policy operation_request_receipts_private on private.operation_request_receipts as restrictive for all to anon,authenticated using(false) with check(false);

create function private.operation_request_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare before_org uuid;after_org uuid;org uuid;
begin
 if tg_op<>'INSERT' then before_org=(to_jsonb(old)->>tg_argv[0])::uuid;end if;
 if tg_op<>'DELETE' then after_org=(to_jsonb(new)->>tg_argv[0])::uuid;end if;
 if tg_table_name='organizations' and tg_op='INSERT' then
  insert into private.operation_request_sources(organization_id) values(after_org);
 else
  for org in select distinct x from unnest(array[before_org,after_org]) x where x is not null order by x loop
   -- Legacy canonical writers already own the organization before child rows.
   -- A source bump takes no project/request lock and never calls a writer.
   update private.operation_request_sources set
    generation=case when version=2147483647 then gen_random_uuid() else generation end,
    version=case when version=2147483647 then 1 else version+1 end where organization_id=org;
  end loop;
 end if;
 if tg_op='DELETE' then return old;else return new;end if;
end$$;
create function private.operation_request_truncated() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name in ('material_issue_requests','material_issue_request_items') then
  update private.operation_request_record_sources set generation=gen_random_uuid(),version=1;
 else update private.operation_request_sources set generation=gen_random_uuid(),version=1;end if;
 return null;
end$$;
create function private.operation_request_record_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare old_row jsonb;new_row jsonb;entry record;
begin
 if tg_table_name='material_issue_requests' and tg_op='INSERT' then
  insert into private.operation_request_record_sources(organization_id,project_id,request_id) values(new.organization_id,new.project_id,new.id);
 elsif tg_table_name<>'material_issue_requests' or tg_op<>'DELETE' then
  if tg_op<>'INSERT' then old_row=to_jsonb(old);end if;
  if tg_op<>'DELETE' then new_row=to_jsonb(new);end if;
  for entry in select distinct (r->>'organization_id')::uuid org,
   (r->>(case when tg_table_name='material_issue_requests' then 'id' else 'request_id' end))::uuid id
   from unnest(array[old_row,new_row]) r where r is not null order by org,id loop
   update private.operation_request_record_sources set
    generation=case when version=2147483647 then gen_random_uuid() else generation end,
    version=case when version=2147483647 then 1 else version+1 end where organization_id=entry.org and request_id=entry.id;
  end loop;
 end if;
 if tg_op='DELETE' then return old;else return new;end if;
end$$;
do $dependencies$
declare entry record;
begin
 for entry in select * from (values
  ('organizations','id'),('projects','organization_id'),('project_execution_members','organization_id'),
  ('inventory_locations','organization_id'),('materials','organization_id'),('material_variants','organization_id'),
  ('material_unit_conversions','organization_id')
 ) x(tab,col) loop
  execute format('create trigger operation_request_source_changed after insert or update or delete on public.%I for each row execute function private.operation_request_changed(%L)',entry.tab,entry.col);
  execute format('create trigger operation_request_source_truncated after truncate on public.%I for each statement execute function private.operation_request_truncated()',entry.tab);
 end loop;
 for entry in select unnest(array['material_issue_requests','material_issue_request_items']) tab loop
  execute format('create trigger operation_request_record_changed after insert or update or delete on public.%I for each row execute function private.operation_request_record_changed()',entry.tab);
  execute format('create trigger operation_request_record_truncated after truncate on public.%I for each statement execute function private.operation_request_truncated()',entry.tab);
 end loop;
end$dependencies$;
create function private.operation_request_receipt_immutable() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
  if exists(select 1 from public.projects where organization_id=old.organization_id and id=old.project_id)
   then raise exception 'The original material request receipt is retained' using errcode='40001';end if;
  return old;
 end if;
 if old.receipt is not null or new.receipt is null or new.completed_at is null
  or to_jsonb(new)-array['receipt','completed_at'] is distinct from to_jsonb(old)-array['receipt','completed_at']
 then raise exception 'The original material request receipt is immutable' using errcode='40001';end if;
 return new;
end$$;
create trigger operation_request_receipt_immutable before update or delete on private.operation_request_receipts
 for each row execute function private.operation_request_receipt_immutable();

create function private.operation_request_scope(p_org uuid,p_project uuid) returns void language plpgsql stable security definer set search_path='' as $$
begin
 if (select auth.uid()) is null or not coalesce(private.ops_access(p_org,'material_issue.view',p_project),false)
  or p_project is null then raise exception 'Material request project unavailable' using errcode='42501';end if;
end$$;
create function private.operation_request_base(p_org uuid,p_project uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_array(e.generation,e.version,s.source,s.version,g.marker,auth.uid(),p.id,p.name,p.code,p.status,p.assigned_user_id,
  private.ops_access(p_org,'material_issue.request',p_project),private.ops_access(p_org,'material_issue.approve',p_project),
  private.ops_access(p_org,'inventory.view',p_project),private.ops_access(p_org,'execution.view',p_project),private.execution_access(p_org,'material.view'))
 from private.operation_request_sources e join private.company_settings_sources s on s.organization_id=e.organization_id and s.section='company'
 cross join private.company_settings_global g join public.projects p on p.organization_id=e.organization_id and p.id=p_project
 where e.organization_id=p_org and g.id;
$$;
create function private.operation_request_source(p_org uuid,p_project uuid,p_id uuid,p_base jsonb) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r public.material_issue_requests;epoch private.operation_request_record_sources;items jsonb;actions jsonb='[]';blockers jsonb='[]';n integer;target jsonb;
begin
 select * into r from public.material_issue_requests where organization_id=p_org and project_id=p_project and id=p_id;
 if not found then return null;end if;
 select * into epoch from private.operation_request_record_sources where organization_id=p_org and project_id=p_project and request_id=p_id;
 if not found then return null;end if;
 select count(*),coalesce(jsonb_agg(jsonb_build_object('id',id,'variantId',variant_id,'unit',unit,'quantity',quantity,'approvedQuantity',approved_quantity) order by id),'[]')
 into n,items from (select * from public.material_issue_request_items where organization_id=p_org and project_id=p_project and request_id=p_id order by id limit 101) x;
 if n not between 1 and 100 or private.project_stage_field_utf16(r.reason)>16000 or length(r.request_number)>200
  or exists(select 1 from jsonb_array_elements(items) i where private.project_stage_field_utf16(i->>'unit')>128)
 then return null;end if;
 if r.version<=2147483646 then
  if private.ops_access(p_org,'material_issue.request',p_project) then
   if r.status='draft' then actions=actions||'"request_submit"'::jsonb;end if;
   if r.status in ('draft','submitted','approved') then actions=actions||'"request_cancel"'::jsonb;end if;
  end if;
  if private.ops_access(p_org,'material_issue.approve',p_project) then
   if r.status in ('submitted','approved','partially_issued') then actions=actions||'"request_approve"'::jsonb;end if;
   if r.status in ('draft','submitted','approved') then actions=actions||'"request_reject"'::jsonb;end if;
  end if;
 end if;
 if jsonb_array_length(actions)=0 then blockers='["The current request status or permission does not allow another transition."]';end if;
 target=jsonb_build_object('requestId',r.id,'version',r.version,'context',epoch.generation::text||':'||md5(jsonb_build_array(p_base,epoch.version,to_jsonb(r),items,actions)::text));
 return jsonb_build_object('target',target,'requestNumber',r.request_number,'status',r.status,
  'sourceLocationId',r.source_location_id,'destinationLocationId',r.destination_location_id,'reason',r.reason,
  'items',items,'actions',actions,'blockers',blockers);
end$$;

create function public.operation_request_context(p_org uuid,p_project uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sources jsonb='[]';source jsonb;creation jsonb;stores jsonb='[]';sites jsonb='[]';materials jsonb='[]';choices jsonb;
 base jsonb;entry record;n integer;problem text;can_create boolean;actions jsonb='[]';blockers jsonb='[]';
begin
 perform private.operation_request_scope(p_org,p_project);
 base=private.operation_request_base(p_org,p_project);
 if base is null then raise exception 'Current request source generation unavailable' using errcode='40001';end if;
 if (select count(*) from (select 1 from public.material_issue_requests where organization_id=p_org and project_id=p_project limit 251) x)>250
 then problem='The complete project request inventory exceeds 250 records.';end if;
 if problem is null then
  for entry in select id from public.material_issue_requests where organization_id=p_org and project_id=p_project order by id loop
   source=private.operation_request_source(p_org,p_project,entry.id,base);
   if source is null then problem='The complete request item inventory could not be confirmed.';exit;end if;
   sources=sources||jsonb_build_array(source);
  end loop;
 end if;
 can_create=private.ops_access(p_org,'material_issue.request',p_project)
  and private.ops_access(p_org,'inventory.view',p_project) and private.ops_access(p_org,'execution.view',p_project)
  and private.execution_access(p_org,'material.view');
 if problem is null and can_create then
  select count(*),coalesce(jsonb_agg(jsonb_build_object('id',id,'label',name,'version',version,'kind',kind,'projectId',site_project_id) order by id),'[]')
   into n,stores from (select * from public.inventory_locations where organization_id=p_org and active and kind<>'project_site' order by id limit 251) x;
  if n>250 then problem='The complete active store inventory exceeds 250 choices.';end if;
  select count(*),coalesce(jsonb_agg(jsonb_build_object('id',id,'label',name,'version',version,'kind',kind,'projectId',site_project_id) order by id),'[]')
   into n,sites from (select * from public.inventory_locations where organization_id=p_org and active and kind='project_site' and site_project_id=p_project order by id limit 251) x;
  if n>250 then problem='The complete active project site inventory exceeds 250 choices.';end if;
  select count(*),coalesce(jsonb_agg(jsonb_build_object('id',id,'label',label,'version',version,'conversionId',conversion_id,'unit',unit) order by id),'[]')
   into n,materials from (select v.id,v.name||' · '||v.code label,v.version,c.id conversion_id,c.purchase_unit unit
    from public.material_variants v join public.material_unit_conversions c on c.organization_id=v.organization_id and c.variant_id=v.id and c.id=v.active_conversion_id
    where v.organization_id=p_org and v.status='active' order by v.id limit 251) x;
  if n>250 or exists(select 1 from jsonb_array_elements(materials) m where private.project_stage_field_utf16(m->>'unit')>128)
   then problem='The complete active material and purchase unit inventory could not be confirmed.';end if;
 end if;
 if problem is not null then return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,
  'creation',null,'sources','[]'::jsonb,'choices',jsonb_build_object('stores','[]'::jsonb,'sites','[]'::jsonb,'materials','[]'::jsonb),'reason',problem);end if;
 choices=jsonb_build_object('stores',stores,'sites',sites,'materials',materials);
 if can_create and jsonb_array_length(stores)>0 and jsonb_array_length(sites)>0 and jsonb_array_length(materials)>0 then actions='["request_create"]';
 else blockers='["Current request, material and inventory access and complete active store, site and material choices are required."]';end if;
 creation=jsonb_build_object('target',jsonb_build_object('requestId',null,'version',0,'context',base->>0||':'||md5(jsonb_build_array(base,choices,actions)::text)),
  'requestNumber',null,'status','new','sourceLocationId',null,'destinationLocationId',null,'reason','','items','[]'::jsonb,'actions',actions,'blockers',blockers);
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',true,
  'can_submit',jsonb_array_length(actions)>0 or exists(select 1 from jsonb_array_elements(sources) x where jsonb_array_length(x->'actions')>0),
  'creation',creation,'sources',sources,'choices',choices,'reason',null);
end$$;

-- Shape-only parsing permits receipt lookup independently of current semantic
-- validity or choices. Values are never normalized inside the stored original.
create function private.operation_request_original(p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare row jsonb;key text;fields text[];pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
 if p_project is null or p_submission is null or p_operation is null or p_operation not in ('request_create','request_submit','request_approve','request_reject','request_cancel')
  or jsonb_typeof(p_target) is distinct from 'object' or jsonb_typeof(p_values) is distinct from 'object'
  or not(p_target ?& array['requestId','version','context']) or p_target-array['requestId','version','context']<>'{}'
  or jsonb_typeof(p_target->'version') is distinct from 'number' or (p_target->>'version')!~'^(0|[1-9][0-9]{0,9})$'
  or (p_target->>'version')::bigint>2147483647 or jsonb_typeof(p_target->'context') is distinct from 'string'
  or (p_target->>'context')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$'
  or octet_length(p_values::text)>131072
 then raise exception 'Invalid original material request' using errcode='22023';end if;
 if p_operation='request_create' then
  if p_target->'requestId'<>'null'::jsonb or p_target->>'version'<>'0' then raise exception 'Creation requires its exact project source' using errcode='22023';end if;
  fields=array['source_location_id','destination_location_id','reason','items'];
 elsif jsonb_typeof(p_target->'requestId') is distinct from 'string' or (p_target->>'requestId')!~pattern or (p_target->>'version')::bigint=0
  then raise exception 'Transition requires its exact request source' using errcode='22023';
 elsif p_operation='request_submit' then fields=array[]::text[];
 elsif p_operation='request_approve' then fields=array['items'];else fields=array['reason'];end if;
 if not(p_values ?& fields) or p_values-fields<>'{}' then raise exception 'Invalid original request fields' using errcode='22023';end if;
 foreach key in array fields loop
  if key='items' then
   if jsonb_typeof(p_values->key) is distinct from 'array' or jsonb_array_length(p_values->key)>100 then raise exception 'Invalid raw request items' using errcode='22023';end if;
  elsif jsonb_typeof(p_values->key) is distinct from 'string' or private.project_stage_field_utf16(p_values->>key)>(case when key='reason' then 16000 else 128 end)
   then raise exception 'Invalid raw request text' using errcode='22023';end if;
 end loop;
 if p_values ? 'items' then
  fields=case when p_operation='request_create' then array['variant_id','unit','quantity'] else array['id','approved_quantity'] end;
  for row in select jsonb_array_elements(p_values->'items') loop
   if jsonb_typeof(row) is distinct from 'object' or not(row ?& fields) or row-fields<>'{}' then raise exception 'Invalid raw request item fields' using errcode='22023';end if;
   foreach key in array fields loop
    if jsonb_typeof(row->key) is distinct from 'string' or private.project_stage_field_utf16(row->>key)>128 then raise exception 'Invalid raw request item text' using errcode='22023';end if;
   end loop;
  end loop;
 end if;
 return jsonb_build_object('operation',p_operation,'projectId',p_project,'target',p_target,'values',p_values,'submissionId',p_submission);
end$$;

create function public.operation_request_receipt_read(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare original jsonb;stored private.operation_request_receipts;
begin
 original=private.operation_request_original(p_project,p_operation,p_target,p_values,p_submission);
 perform private.operation_request_scope(p_org,p_project);
 select * into stored from private.operation_request_receipts where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id<>p_project or stored.original is distinct from original then raise exception 'The original material request changed' using errcode='40001';end if;
 if stored.receipt is null then raise exception 'The original material request is not yet confirmed' using errcode='40001';end if;
 return stored.receipt;
end$$;

create function public.operation_request_commit(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare original jsonb;v_receipt jsonb;context jsonb;source jsonb;canonical jsonb;item jsonb;current_item jsonb;items jsonb='[]';n numeric;total numeric=0;
 saved_id uuid;r public.material_issue_requests;expected text;actor uuid=auth.uid();pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
 original=private.operation_request_original(p_project,p_operation,p_target,p_values,p_submission);
 v_receipt=public.operation_request_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);
 if v_receipt is not null then return v_receipt;end if;
 -- The shared catalog guard precedes the canonical organization, request/item,
 -- then generation order. No target is locked before ops_require's company.
 perform 1 from private.company_settings_global where id for share;
 perform 1 from public.organizations where id=p_org for update;
 if not found then raise exception 'Material request company unavailable' using errcode='42501';end if;
 v_receipt=public.operation_request_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);
 if v_receipt is not null then return v_receipt;end if;
 -- Some existing site writers deliberately own the project before their
 -- organization check. Never wait on that inverse FK order while owning this
 -- canonical organization lock: keep the original held for a fresh review.
 begin
  perform 1 from public.projects where organization_id=p_org and id=p_project for key share nowait;
  if not found then raise exception 'Material request project unavailable' using errcode='42501';end if;
  perform 1 from public.organization_memberships where organization_id=p_org and user_id=actor for key share nowait;
  if not found then raise exception 'Material request membership unavailable' using errcode='42501';end if;
  perform 1 from public.profiles where id=actor for key share nowait;
  if not found then raise exception 'Material request actor unavailable' using errcode='42501';end if;
  if p_operation='request_create' then
   if (p_values->>'source_location_id')!~*pattern or (p_values->>'destination_location_id')!~*pattern
    or exists(select 1 from jsonb_array_elements(p_values->'items') i where (i->>'variant_id')!~*pattern)
   then raise exception 'Choose valid current material request references' using errcode='22023';end if;
   perform 1 from public.inventory_locations where organization_id=p_org
    and id in ((p_values->>'source_location_id')::uuid,(p_values->>'destination_location_id')::uuid) order by id for key share nowait;
   perform 1 from public.material_variants where organization_id=p_org
    and id in (select (i->>'variant_id')::uuid from jsonb_array_elements(p_values->'items') i) order by id for key share nowait;
  else
   -- Match the canonical request -> item order before its generation. Direct
   -- maintenance cannot hold an item and wait on a generation we already own.
   perform 1 from public.material_issue_requests where organization_id=p_org and project_id=p_project
    and id=(p_target->>'requestId')::uuid for update nowait;
   if not found then raise exception 'The original request source is unavailable' using errcode='40001';end if;
   perform 1 from public.material_issue_request_items where organization_id=p_org and project_id=p_project
    and request_id=(p_target->>'requestId')::uuid order by id limit 101 for update nowait;
  end if;
 exception when lock_not_available then
  raise exception 'The request or its current authority is changing. Review the retained original after that change.' using errcode='40001';
 end;
 perform 1 from private.operation_request_sources where organization_id=p_org for update;
 if not found then raise exception 'Current request source generation unavailable' using errcode='40001';end if;
 if p_operation<>'request_create' then
  perform 1 from private.operation_request_record_sources where organization_id=p_org and project_id=p_project
   and request_id=(p_target->>'requestId')::uuid for update;
  if not found then raise exception 'Current request record generation unavailable' using errcode='40001';end if;
 end if;
 context=public.operation_request_context(p_org,p_project);
 if context->'complete' is distinct from 'true'::jsonb then raise exception 'Review the complete current material request inventory' using errcode='40001';end if;
 if p_operation='request_create' then source=context->'creation';else
  select x into source from jsonb_array_elements(context->'sources') x where x->'target'->>'requestId'=p_target->>'requestId';end if;
 if source is null or source->'target' is distinct from p_target then raise exception 'The material request source changed. Review the retained original.' using errcode='40001';end if;
 if not(source->'actions' ? p_operation) then raise exception 'Current permission or request status does not allow this action' using errcode='42501';end if;
 if (p_target->>'version')::bigint>2147483646 then raise exception 'Request version cannot accept another command' using errcode='40001';end if;
 if p_values ? 'reason' and (private.project_stage_field_utf16(p_values->>'reason')>10000 or length(btrim(p_values->>'reason'))<3)
  then raise exception 'A complete request reason is required' using errcode='22023';end if;
 if p_operation='request_create' then
  if (p_values->>'source_location_id')!~*pattern or (p_values->>'destination_location_id')!~*pattern
   or length(btrim(p_values->>'reason'))>3000 or jsonb_array_length(p_values->'items')=0
   or not exists(select 1 from jsonb_array_elements(context->'choices'->'stores') x where (x->>'id')::uuid=(p_values->>'source_location_id')::uuid)
   or not exists(select 1 from jsonb_array_elements(context->'choices'->'sites') x where (x->>'id')::uuid=(p_values->>'destination_location_id')::uuid and (x->>'projectId')::uuid=p_project)
  then raise exception 'Choose the current store, project site and reason' using errcode='22023';end if;
  for item in select jsonb_array_elements(p_values->'items') loop
   n=private.execution_decimal(item->>'quantity');
   if (item->>'variant_id')!~*pattern or n<=0 or not exists(select 1 from jsonb_array_elements(context->'choices'->'materials') x
    where (x->>'id')::uuid=(item->>'variant_id')::uuid and x->>'unit'=item->>'unit')
   then raise exception 'Choose a current material purchase unit and positive quantity' using errcode='22023';end if;
   items=items||jsonb_build_array(item);
  end loop;
  if (select count(distinct ((i->>'variant_id')::uuid,i->>'unit')) from jsonb_array_elements(items) i)<>jsonb_array_length(items)
   then raise exception 'Duplicate requested material and unit' using errcode='22023';end if;
  canonical=p_values||jsonb_build_object('project_id',p_project);
  expected='draft';
 elsif p_operation='request_approve' then
  if jsonb_array_length(p_values->'items')<>jsonb_array_length(source->'items') then raise exception 'Review every requested item' using errcode='22023';end if;
  for item in select jsonb_array_elements(p_values->'items') loop
   if (item->>'id')!~*pattern then raise exception 'Invalid approval item identity' using errcode='22023';end if;
   select x into current_item from jsonb_array_elements(source->'items') x where (x->>'id')::uuid=(item->>'id')::uuid;
   n=private.execution_decimal(item->>'approved_quantity');
   if current_item is null or n<coalesce((current_item->>'approvedQuantity')::numeric,0) or n>(current_item->>'quantity')::numeric
    then raise exception 'Review the exact current total approved quantity' using errcode='22023';end if;
   total=total+n;items=items||jsonb_build_array(item);
  end loop;
  if total=0 or (select count(distinct (i->>'id')::uuid) from jsonb_array_elements(items) i)<>jsonb_array_length(items)
   then raise exception 'Approve a positive total with each request item once' using errcode='22023';end if;
  canonical=p_values||jsonb_build_object('id',p_target->>'requestId','version',p_target->'version');
  expected=case when source->>'status'='partially_issued' then 'partially_issued' else 'approved' end;
 else
  canonical=p_values||jsonb_build_object('id',p_target->>'requestId','version',p_target->'version');
  expected=case p_operation when 'request_submit' then 'submitted' when 'request_reject' then 'rejected' else 'cancelled' end;
 end if;
 if octet_length(canonical::text)>60000 then raise exception 'The canonical material request is too large' using errcode='22023';end if;
 insert into private.operation_request_receipts(organization_id,actor_id,submission_id,project_id,original)
  values(p_org,actor,p_submission,p_project,original);
 saved_id=public.operations_issue_request(p_org,substring(p_operation from 9),canonical);
 select * into r from public.material_issue_requests q where q.organization_id=p_org and q.project_id=p_project and q.id=saved_id;
 if r.id is null or r.status<>expected or r.version<>(p_target->>'version')::integer+1
  or (p_operation<>'request_create' and r.id<>(p_target->>'requestId')::uuid)
 then raise exception 'The canonical material request was not acknowledged' using errcode='40001';end if;
 if p_operation='request_create' then
  -- Returning some pre-existing row is never evidence for a new creation.
  if exists(select 1 from jsonb_array_elements(context->'sources') x where (x->'target'->>'requestId')::uuid=r.id)
   or r.requested_by<>actor or r.created_by is distinct from actor or r.reason is distinct from p_values->>'reason'
   or r.source_location_id<>(p_values->>'source_location_id')::uuid or r.destination_location_id<>(p_values->>'destination_location_id')::uuid
   or (select count(*) from public.material_issue_request_items where request_id=r.id)<>jsonb_array_length(p_values->'items')
   or exists(select 1 from jsonb_array_elements(p_values->'items') i where not exists(select 1 from public.material_issue_request_items q
    where q.organization_id=p_org and q.project_id=p_project and q.request_id=r.id and q.variant_id=(i->>'variant_id')::uuid
     and q.unit=i->>'unit' and q.quantity=i->>'quantity' and q.approved_quantity is null))
  then raise exception 'The new request does not prove this original creation' using errcode='40001';end if;
 end if;
 v_receipt=jsonb_build_object('organization_id',p_org,'project_id',p_project,'submission_id',p_submission,'operation',p_operation,
  'target',p_target,'values',p_values,'result',jsonb_build_object('id',r.id,'entity','material_issue_requests','version',r.version,'status',r.status));
 update private.operation_request_receipts set receipt=v_receipt,completed_at=now()
  where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 return v_receipt;
end$$;

do $feed$
declare entry record;
begin
 for entry in select * from (values ('private.operation_request_sources'::regclass,'tenant'),('private.operation_request_record_sources'::regclass,'project'),('private.operation_request_receipts'::regclass,'project')) x(tab,mode) loop
  insert into private.mobile_project_feed_dependencies(relation,mode) values(entry.tab,entry.mode);
  execute format('create trigger mobile_project_feed_changed after insert or update or delete on %s for each row execute function private.mobile_project_feed_changed(%L)',entry.tab,entry.mode);
  execute format('create trigger mobile_project_feed_truncated after truncate on %s for each statement execute function private.mobile_project_feed_truncated()',entry.tab);
 end loop;
 perform private.mobile_project_feed_enqueue('global');
end$feed$;
create trigger operation_request_receipts_reset before truncate on private.operation_request_receipts
 for each statement execute function private.company_settings_global_changed();
revoke all on function private.operation_request_changed(),private.operation_request_record_changed(),private.operation_request_truncated(),private.operation_request_receipt_immutable(),
 private.operation_request_scope(uuid,uuid),private.operation_request_base(uuid,uuid),private.operation_request_source(uuid,uuid,uuid,jsonb),
 private.operation_request_original(uuid,text,jsonb,jsonb,uuid) from public,anon,authenticated;
revoke all on function public.operation_request_context(uuid,uuid),public.operation_request_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),
 public.operation_request_commit(uuid,uuid,text,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.operation_request_context(uuid,uuid),public.operation_request_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),
 public.operation_request_commit(uuid,uuid,text,jsonb,jsonb,uuid) to authenticated;
do $reset$
declare entries text;targets regclass[]=private.test_reset_targets()||array['private.operation_request_record_sources'::regclass,'private.operation_request_receipts'::regclass];
begin
 select string_agg(quote_literal(format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord) into entries
 from unnest(targets) with ordinality t(target,ord) join pg_class c on c.oid=t.target join pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path='' as $body$ select array[%s]::regclass[] $body$$def$,entries);
end$reset$;
commit;
