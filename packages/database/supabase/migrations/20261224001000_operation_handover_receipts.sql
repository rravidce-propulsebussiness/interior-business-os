-- Physical handover retains the existing readiness and approval writer.
-- User acknowledgment text is not a verified customer signature or payment.
begin;
create table private.operation_handover_global (
 id boolean primary key default true check(id),marker uuid not null default gen_random_uuid()
);
insert into private.operation_handover_global(id) values(true);
create table private.operation_handover_company_sources (
 organization_id uuid primary key references public.organizations(id) on delete cascade,
 catalog_generation uuid not null default gen_random_uuid(),catalog_version integer not null default 1 check(catalog_version>0),
 document_generation uuid not null default gen_random_uuid(),document_version integer not null default 1 check(document_version>0)
);
insert into private.operation_handover_company_sources(organization_id) select id from public.organizations;
create table private.operation_handover_project_sources (
 organization_id uuid not null,project_id uuid not null,
 generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0),
 primary key(organization_id,project_id),foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade
);
insert into private.operation_handover_project_sources(organization_id,project_id) select organization_id,id from public.projects;
create table private.operation_handover_plan_sources (
 organization_id uuid not null,project_id uuid not null,plan_id uuid not null,
 generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0),
 primary key(organization_id,plan_id),foreign key(organization_id,project_id,plan_id) references public.execution_plans(organization_id,project_id,id) on delete cascade
);
insert into private.operation_handover_plan_sources(organization_id,project_id,plan_id) select organization_id,project_id,id from public.execution_plans;
create table private.operation_handover_receipts (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 actor_id uuid not null references public.profiles(id),submission_id uuid not null,project_id uuid not null,
 original jsonb not null check(jsonb_typeof(original)='object'),receipt jsonb,
 created_at timestamptz not null default now(),completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 check((receipt is null and completed_at is null) or (receipt is not null and completed_at is not null and jsonb_typeof(receipt)='object'))
);
create index operation_handover_receipts_project on private.operation_handover_receipts(organization_id,project_id,completed_at);
do $private_tables$
declare tab text;
begin
 foreach tab in array array['operation_handover_global','operation_handover_company_sources','operation_handover_project_sources','operation_handover_plan_sources','operation_handover_receipts'] loop
  execute format('alter table private.%I enable row level security',tab);
  execute format('alter table private.%I force row level security',tab);
  execute format('revoke all on private.%I from public,anon,authenticated',tab);
  execute format('create policy handover_private on private.%I as restrictive for all to anon,authenticated using(false) with check(false)',tab);
 end loop;
end$private_tables$;

-- Source bumps acquire no business-row locks. Canonical writers already own
-- the organization before their handover, plan and generation rows.
create function private.operation_handover_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare before_row jsonb;after_row jsonb;entry record;kind text=tg_argv[0];
begin
 if tg_op<>'INSERT' then before_row=to_jsonb(old);end if;
 if tg_op<>'DELETE' then after_row=to_jsonb(new);end if;
 if tg_table_name='organizations' and tg_op='INSERT' then
  insert into private.operation_handover_company_sources(organization_id) values(new.id);
 elsif tg_table_name='projects' and tg_op='INSERT' then
  insert into private.operation_handover_project_sources(organization_id,project_id) values(new.organization_id,new.id);
 elsif tg_table_name='execution_plans' and tg_op='INSERT' then
  insert into private.operation_handover_plan_sources(organization_id,project_id,plan_id) values(new.organization_id,new.project_id,new.id);
 elsif not(tg_op='DELETE' and tg_table_name in ('organizations','projects','execution_plans')) then
  for entry in select distinct
   (r->>case when tg_table_name='organizations' then 'id' else 'organization_id' end)::uuid org,
   (r->>case when tg_table_name='projects' then 'id' else 'project_id' end)::uuid project,
   (r->>case when tg_table_name='execution_plans' then 'id' else 'plan_id' end)::uuid plan
   from unnest(array[before_row,after_row]) r where r is not null order by org,project,plan loop
   if kind='catalog' then update private.operation_handover_company_sources set
    catalog_generation=case when catalog_version=2147483647 then gen_random_uuid() else catalog_generation end,
    catalog_version=case when catalog_version=2147483647 then 1 else catalog_version+1 end where organization_id=entry.org;
   elsif kind='document' then update private.operation_handover_company_sources set
    document_generation=case when document_version=2147483647 then gen_random_uuid() else document_generation end,
    document_version=case when document_version=2147483647 then 1 else document_version+1 end where organization_id=entry.org;
   elsif kind='project' then update private.operation_handover_project_sources set
    generation=case when version=2147483647 then gen_random_uuid() else generation end,
    version=case when version=2147483647 then 1 else version+1 end where organization_id=entry.org and project_id=entry.project;
   elsif kind='plan' then update private.operation_handover_plan_sources set
    generation=case when version=2147483647 then gen_random_uuid() else generation end,
    version=case when version=2147483647 then 1 else version+1 end where organization_id=entry.org and plan_id=entry.plan;
   end if;
  end loop;
 end if;
 if tg_op='DELETE' then return old;else return new;end if;
end$$;
create function private.operation_handover_global_changed() returns trigger language plpgsql security definer set search_path='' as $$
begin
 -- Profile status already uses the company guard. Name-only updates take it
 -- first too, so mixed profile transactions cannot invert the global guards.
 perform 1 from private.company_settings_global where id for update;
 update private.operation_handover_global set marker=gen_random_uuid() where id;
 if tg_level='STATEMENT' then return null;elsif tg_op='DELETE' then return old;else return new;end if;
end$$;
do $dependencies$
declare item record;
begin
 for item in select * from (values
  ('organizations','document'),('customers','document'),('contracts','document'),('handover_templates','catalog'),
  ('projects','project'),('project_execution_members','project'),('project_tasks','project'),('project_snags','project'),('project_inspections','project'),
  ('execution_plans','plan'),('handover_records','plan')
 ) x(tab,kind) loop
  execute format('create trigger operation_handover_changed after insert or update or delete on public.%I for each row execute function private.operation_handover_changed(%L)',item.tab,item.kind);
  execute format('create trigger operation_handover_truncated before truncate on public.%I for each statement execute function private.operation_handover_global_changed()',item.tab);
 end loop;
end$dependencies$;
create trigger operation_handover_profile_name after update of full_name on public.profiles
 for each row when(old.full_name is distinct from new.full_name) execute function private.operation_handover_global_changed();
create trigger operation_handover_profile_removed after delete on public.profiles
 for each row execute function private.operation_handover_global_changed();
create trigger operation_handover_profile_truncated before truncate on public.profiles
 for each statement execute function private.operation_handover_global_changed();
create trigger operation_handover_receipts_reset before truncate on private.operation_handover_receipts
 for each statement execute function private.operation_handover_global_changed();
create function private.operation_handover_receipt_immutable() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
  if exists(select 1 from public.projects where organization_id=old.organization_id and id=old.project_id)
   then raise exception 'The original handover receipt is retained' using errcode='40001';end if;
  return old;
 end if;
 if old.receipt is not null or new.receipt is null or new.completed_at is null
  or to_jsonb(new)-array['receipt','completed_at'] is distinct from to_jsonb(old)-array['receipt','completed_at']
 then raise exception 'The original handover receipt is immutable' using errcode='40001';end if;
 return new;
end$$;
create trigger operation_handover_receipt_immutable before update or delete on private.operation_handover_receipts
 for each row execute function private.operation_handover_receipt_immutable();

create function private.operation_handover_scope(p_org uuid,p_project uuid) returns void language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or p_project is null or not coalesce(private.ops_access(p_org,'handover.view',p_project),false)
  then raise exception 'Handover project unavailable' using errcode='42501';end if;
end$$;
create function private.operation_handover_base(p_org uuid,p_project uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_array(d.document_generation,d.document_version,e.generation,e.version,
  cs.source,cs.version,bs.source,bs.version,cg.marker,hg.marker,auth.uid(),md5(to_jsonb(p)::text),
  md5(private.execution_document_header(p_org,p_project)::text),
  private.ops_access(p_org,'handover.create',p_project),private.ops_access(p_org,'handover.approve',p_project),private.ops_access(p_org,'execution.view',p_project))
 from private.operation_handover_company_sources d
 join private.operation_handover_project_sources e on e.organization_id=d.organization_id and e.project_id=p_project
 join public.projects p on p.organization_id=d.organization_id and p.id=p_project
 join private.company_settings_sources cs on cs.organization_id=d.organization_id and cs.section='company'
 join private.company_settings_sources bs on bs.organization_id=d.organization_id and bs.section='branding'
 cross join private.company_settings_global cg cross join private.operation_handover_global hg
 where d.organization_id=p_org and cg.id and hg.id;
$$;
create function private.operation_handover_checklist(p_value jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare item jsonb;seen text[]='{}';
begin
 if jsonb_typeof(p_value) is distinct from 'array' or jsonb_array_length(p_value) not between 1 and 100 then return false;end if;
 for item in select jsonb_array_elements(p_value) loop
  if jsonb_typeof(item) is distinct from 'object' or not(item ?& array['key','label','required','result','note'])
   or item-array['key','label','required','result','note']<>'{}'
   or jsonb_typeof(item->'key') is distinct from 'string' or private.project_stage_field_utf16(item->>'key') not between 1 and 200
   or jsonb_typeof(item->'label') is distinct from 'string' or private.project_stage_field_utf16(item->>'label') not between 1 and 10000
   or jsonb_typeof(item->'required') is distinct from 'boolean' or item->>'key'=any(seen)
   or jsonb_typeof(item->'result') is distinct from 'string' or item->>'result' not in ('pass','fail','na','not_checked')
   or jsonb_typeof(item->'note') is distinct from 'string' or private.project_stage_field_utf16(item->>'note')>6000
   then return false;end if;
  seen=array_append(seen,item->>'key');
 end loop;
 return true;
end$$;
create function private.operation_handover_date(p_value text) returns date language plpgsql immutable set search_path='' as $$
declare d date;
begin
 if p_value='' then return null;end if;
 if p_value is null or p_value!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(p_value,4)='0000'
  then raise exception 'Use a complete ISO handover date or leave blank to keep the saved date' using errcode='22023';end if;
 d=p_value::date;
 if not isfinite(d) or d<date '0001-01-01' or d>date '9999-12-31' then raise exception 'Invalid handover date' using errcode='22023';end if;
 return d;
end$$;
create function private.operation_handover_source(p_org uuid,p_project uuid,p_plan uuid,p_handover uuid,p_base jsonb,p_templates jsonb,p_readiness jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p public.execution_plans;h public.handover_records;e private.operation_handover_plan_sources;catalog private.operation_handover_company_sources;
actions jsonb='[]';blockers jsonb='[]';checklist jsonb='[]';v_values jsonb;target jsonb;detail jsonb;key text;customer text;
begin
 select * into p from public.execution_plans where organization_id=p_org and project_id=p_project and id=p_plan;
 if not found then return null;end if;
 select * into e from private.operation_handover_plan_sources where organization_id=p_org and project_id=p_project and plan_id=p_plan;
 if not found or private.project_stage_field_utf16(p.plan_number) not between 1 and 200 then return null;end if;
 v_values=jsonb_build_object('results','[]'::jsonb,'customer_notes','','internal_notes','','acknowledgement','','commercial_review','','materials_review','','handover_date','','warranty_start','','warranty_end','');
 if p_handover is null then
  if exists(select 1 from public.handover_records where organization_id=p_org and plan_id=p_plan) then return null;end if;
  select * into catalog from private.operation_handover_company_sources where organization_id=p_org;
  if not found then return null;end if;
  if private.ops_access(p_org,'handover.create',p_project) and private.ops_access(p_org,'execution.view',p_project) and jsonb_array_length(p_templates)>0
   then actions='["handover_create"]';else blockers='["Current handover and execution access and complete active templates are required."]';end if;
  detail=jsonb_build_array(catalog.catalog_generation,catalog.catalog_version,p_templates,'new');
 else
  select * into h from public.handover_records where organization_id=p_org and project_id=p_project and plan_id=p_plan and id=p_handover;
  if not found or not private.operation_handover_checklist(h.checklist) or private.project_stage_field_utf16(h.number) not between 1 and 200
   or h.handover_date not between date '0001-01-01' and date '9999-12-31'
   or (h.warranty_start is not null and h.warranty_start not between date '0001-01-01' and date '9999-12-31')
   or (h.warranty_end is not null and h.warranty_end not between date '0001-01-01' and date '9999-12-31') then return null;end if;
  checklist=h.checklist;
  v_values=jsonb_build_object('results',(select jsonb_agg(jsonb_build_object('key',x->>'key','result',x->>'result','note',x->>'note') order by n) from jsonb_array_elements(checklist) with ordinality a(x,n)),
   'customer_notes',h.customer_notes,'internal_notes',h.internal_notes,'acknowledgement',h.acknowledgement,
   'commercial_review',h.commercial_review,'materials_review',h.materials_review,'handover_date',to_char(h.handover_date,'YYYY-MM-DD'),
   'warranty_start',coalesce(to_char(h.warranty_start,'YYYY-MM-DD'),''),'warranty_end',coalesce(to_char(h.warranty_end,'YYYY-MM-DD'),''));
  foreach key in array array['customer_notes','internal_notes','acknowledgement','commercial_review','materials_review'] loop
   if private.project_stage_field_utf16(v_values->>key)>16000 then return null;end if;
  end loop;
  if h.status='draft' and h.version<=2147483646 then
   if private.ops_access(p_org,'handover.create',p_project) then actions=actions||'"handover_save"'::jsonb;end if;
   if private.ops_access(p_org,'handover.approve',p_project) and (p_readiness->>'ready')::boolean and p.status in ('punch_list','ready_for_handover') and p.version<=2147483646
    then actions=actions||'"handover_approve"'::jsonb;end if;
  end if;
  if jsonb_array_length(actions)=0 then blockers='["The current status, permission or physical readiness does not allow a handover change."]';end if;
  detail=jsonb_build_array(md5((to_jsonb(h)-'document_snapshot')::text));
 end if;
 select cu.display_name into customer from public.contracts c join public.customers cu on cu.id=c.customer_id where c.organization_id=p_org and c.id=p.contract_id;
 target=jsonb_build_object('handoverId',p_handover,'planId',p.id,'planVersion',p.version,'version',case when p_handover is null then 0 else h.version end,
  'context',e.generation::text||':'||md5(jsonb_build_array(p_base,e.version,md5(to_jsonb(p)::text),customer,detail,p_readiness,actions)::text));
 return jsonb_build_object('target',target,'number',h.number,'planNumber',p.plan_number,'planStatus',p.status,'templateId',h.template_id,
  'status',case when p_handover is null then 'new' else h.status end,'checklist',checklist,'values',v_values,'readiness',p_readiness,
  'datePolicy',jsonb_build_object('blankDateBehavior','keep_existing','canClearDates',false),'actions',actions,'blockers',blockers);
end$$;

create function public.operation_handover_context(p_org uuid,p_project uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb;readiness jsonb;templates jsonb='[]';creations jsonb='[]';sources jsonb='[]';source jsonb;result jsonb;
 entry record;problem text;can_create boolean;can_read_plans boolean;
begin
 perform private.operation_handover_scope(p_org,p_project);
 base=private.operation_handover_base(p_org,p_project);
 if base is null then raise exception 'Current handover authority unavailable' using errcode='40001';end if;
 readiness=private.ops_readiness(p_org,p_project);
 can_read_plans=private.ops_access(p_org,'execution.view',p_project);
 can_create=can_read_plans and private.ops_access(p_org,'handover.create',p_project);
 if (select count(*) from (select 1 from public.execution_plans where organization_id=p_org and project_id=p_project limit 251) x)>250
  or (select count(*) from (select 1 from public.handover_records where organization_id=p_org and project_id=p_project limit 251) x)>250
 then problem='The complete project handover or execution plan inventory exceeds 250 records.';end if;
 if exists(select 1 from public.handover_records where organization_id=p_org and project_id=p_project group by plan_id having count(*)>1)
 then problem='A plan has more than one handover record. Its complete source requires review.';end if;
 if problem is null and can_create then
  if (select count(*) from (select 1 from public.handover_templates where organization_id=p_org and active limit 251) x)>250
  then problem='The complete active handover template inventory exceeds 250 choices.';
  else
   for entry in select * from public.handover_templates where organization_id=p_org and active order by id loop
    if not private.ops_checklist(entry.checklist) or private.project_stage_field_utf16(entry.name) not between 1 and 400
     or exists(select 1 from jsonb_array_elements(entry.checklist) x where private.project_stage_field_utf16(x->>'label')>10000)
    then problem='A complete active handover checklist could not be confirmed.';exit;end if;
    templates=templates||jsonb_build_array(jsonb_build_object('id',entry.id,'label',entry.name,'version',entry.version,'checklist',entry.checklist));
   end loop;
  end if;
 end if;
 if problem is null then
  for entry in select id,plan_id from public.handover_records where organization_id=p_org and project_id=p_project order by id loop
   source=private.operation_handover_source(p_org,p_project,entry.plan_id,entry.id,base,templates,readiness);
   if source is null then problem='The complete original handover checklist and source could not be confirmed.';exit;end if;
   sources=sources||jsonb_build_array(source);
  end loop;
 end if;
 if problem is null and can_read_plans then
  for entry in select p.id from public.execution_plans p where p.organization_id=p_org and p.project_id=p_project
   and not exists(select 1 from public.handover_records h where h.organization_id=p_org and h.plan_id=p.id) order by p.id loop
   source=private.operation_handover_source(p_org,p_project,entry.id,null,base,templates,readiness);
   if source is null then problem='The complete current execution plan source could not be confirmed.';exit;end if;
   creations=creations||jsonb_build_array(source);
  end loop;
 end if;
 if problem is null then
  result=jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',true,
   'can_submit',exists(select 1 from jsonb_array_elements(creations||sources) x where jsonb_array_length(x->'actions')>0),
   'creations',creations,'sources',sources,'templates',templates,'readiness',readiness,'reason',null);
  if octet_length(result::text)<=4194304 then return result;end if;
  problem='The complete handover projection exceeds its bounded review size.';
 end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,
  'creations','[]'::jsonb,'sources','[]'::jsonb,'templates','[]'::jsonb,'readiness',null,'reason',problem);
end$$;

-- Shape-only originals remain readable independently of today's checklist,
-- write permission, readiness or date validation. Raw strings are immutable.
create function private.operation_handover_original(p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare row jsonb;key text;fields text[];pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
 if p_project is null or p_submission is null or p_operation is null or p_operation not in ('handover_create','handover_save','handover_approve')
  or jsonb_typeof(p_target) is distinct from 'object' or jsonb_typeof(p_values) is distinct from 'object'
  or not(p_target ?& array['handoverId','planId','planVersion','version','context'])
  or p_target-array['handoverId','planId','planVersion','version','context']<>'{}'
  or jsonb_typeof(p_target->'version') is distinct from 'number' or (p_target->>'version')!~'^(0|[1-9][0-9]{0,9})$'
  or (p_target->>'version')::bigint>2147483647
  or jsonb_typeof(p_target->'planVersion') is distinct from 'number' or (p_target->>'planVersion')!~'^[1-9][0-9]{0,9}$'
  or (p_target->>'planVersion')::bigint>2147483647
  or jsonb_typeof(p_target->'planId') is distinct from 'string' or (p_target->>'planId')!~pattern
  or jsonb_typeof(p_target->'context') is distinct from 'string'
  or (p_target->>'context')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$'
  or octet_length(p_values::text)>2097152
 then raise exception 'Invalid original handover' using errcode='22023';end if;
 if p_operation='handover_create' then
  if p_target->'handoverId'<>'null'::jsonb or p_target->>'version'<>'0' then raise exception 'Creation requires its exact unoccupied plan source' using errcode='22023';end if;
  fields=array['plan_id','template_id'];
 else
  if jsonb_typeof(p_target->'handoverId') is distinct from 'string' or (p_target->>'handoverId')!~pattern or (p_target->>'version')::bigint=0
  then raise exception 'Handover change requires its exact record source' using errcode='22023';end if;
  fields=array['results','customer_notes','internal_notes','acknowledgement','commercial_review','materials_review','handover_date','warranty_start','warranty_end'];
 end if;
 if not(p_values ?& fields) or p_values-fields<>'{}' then raise exception 'Invalid original handover fields' using errcode='22023';end if;
 foreach key in array fields loop
  if key='results' then
   if jsonb_typeof(p_values->key) is distinct from 'array' or jsonb_array_length(p_values->key)>100 then raise exception 'Invalid raw handover results' using errcode='22023';end if;
  elsif jsonb_typeof(p_values->key) is distinct from 'string' or private.project_stage_field_utf16(p_values->>key)>
    (case when key in ('customer_notes','internal_notes','acknowledgement','commercial_review','materials_review') then 16000 else 128 end)
   then raise exception 'Invalid raw handover text' using errcode='22023';end if;
 end loop;
 if p_values ? 'results' then
  for row in select jsonb_array_elements(p_values->'results') loop
   if jsonb_typeof(row) is distinct from 'object' or not(row ?& array['key','result','note']) or row-array['key','result','note']<>'{}'
    then raise exception 'Invalid raw handover result fields' using errcode='22023';end if;
   foreach key in array array['key','result','note'] loop
    if jsonb_typeof(row->key) is distinct from 'string' or private.project_stage_field_utf16(row->>key)>(case key when 'key' then 200 when 'note' then 6000 else 128 end)
     then raise exception 'Invalid raw handover result text' using errcode='22023';end if;
   end loop;
  end loop;
 end if;
 return jsonb_build_object('operation',p_operation,'projectId',p_project,'target',p_target,'values',p_values,'submissionId',p_submission);
end$$;
create function public.operation_handover_receipt_read(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare original jsonb;stored private.operation_handover_receipts;
begin
 original=private.operation_handover_original(p_project,p_operation,p_target,p_values,p_submission);
 perform private.operation_handover_scope(p_org,p_project);
 select * into stored from private.operation_handover_receipts where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id<>p_project or stored.original is distinct from original then raise exception 'The original handover changed' using errcode='40001';end if;
 if stored.receipt is null then raise exception 'The original handover is not yet confirmed' using errcode='40001';end if;
 return stored.receipt;
end$$;

create function public.operation_handover_commit(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_original jsonb;v_receipt jsonb;v_context jsonb;v_source jsonb;canonical jsonb;expected_checklist jsonb;expected_document jsonb;
 h_before public.handover_records;h_after public.handover_records;p_before public.execution_plans;p_after public.execution_plans;
 template public.handover_templates;saved_id uuid;actor uuid=auth.uid();key text;item jsonb;customer text;
 effective_date date;effective_start date;effective_end date;
 pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
 v_original=private.operation_handover_original(p_project,p_operation,p_target,p_values,p_submission);
 v_receipt=public.operation_handover_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);
 if v_receipt is not null then return v_receipt;end if;
 perform 1 from private.company_settings_global where id for share;
 if not found then raise exception 'Current company authority unavailable' using errcode='40001';end if;
 perform 1 from private.operation_handover_global where id for share;
 if not found then raise exception 'Current handover authority unavailable' using errcode='40001';end if;
 perform 1 from public.organizations where id=p_org for update;
 if not found then raise exception 'Handover company unavailable' using errcode='42501';end if;
 v_receipt=public.operation_handover_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);
 if v_receipt is not null then return v_receipt;end if;
 -- Existing site writers can start with a project lock. Never wait on that
 -- inverse FK order while holding the canonical organization lock.
 begin
  perform 1 from public.projects where organization_id=p_org and id=p_project for key share nowait;
  if not found then raise exception 'Handover project unavailable' using errcode='42501';end if;
  perform 1 from public.organization_memberships where organization_id=p_org and user_id=actor for key share nowait;
  if not found then raise exception 'Handover membership unavailable' using errcode='42501';end if;
  perform 1 from public.profiles where id=actor for key share nowait;
  if not found then raise exception 'Handover actor unavailable' using errcode='42501';end if;
  if p_operation='handover_create' then
   if (p_values->>'plan_id')!~*pattern or (p_values->>'template_id')!~*pattern or (p_values->>'plan_id')::uuid<>(p_target->>'planId')::uuid
    then raise exception 'Choose the reviewed plan and a current handover template' using errcode='22023';end if;
   select * into p_before from public.execution_plans where organization_id=p_org and project_id=p_project and id=(p_target->>'planId')::uuid for key share nowait;
   if not found then raise exception 'The original execution plan is unavailable' using errcode='40001';end if;
   select * into template from public.handover_templates where organization_id=p_org and id=(p_values->>'template_id')::uuid for key share nowait;
   if not found then raise exception 'The current handover template is unavailable' using errcode='40001';end if;
  else
   -- Canonical approval owns the handover before advancing its plan.
   select * into h_before from public.handover_records where organization_id=p_org and project_id=p_project
    and plan_id=(p_target->>'planId')::uuid and id=(p_target->>'handoverId')::uuid for update nowait;
   if not found then raise exception 'The original handover is unavailable' using errcode='40001';end if;
   select * into p_before from public.execution_plans where organization_id=p_org and project_id=p_project and id=h_before.plan_id for update nowait;
   if not found then raise exception 'The original execution plan is unavailable' using errcode='40001';end if;
   if h_before.created_by is not null then
    perform 1 from public.profiles where id=h_before.created_by for key share nowait;
    if not found then raise exception 'The handover preparer is unavailable' using errcode='40001';end if;
   end if;
  end if;
 exception when lock_not_available then
  raise exception 'The handover, plan or current authority is changing. Review the retained original after that change.' using errcode='40001';
 end;
 perform 1 from private.operation_handover_company_sources where organization_id=p_org for update;
 if not found then raise exception 'Current handover company source unavailable' using errcode='40001';end if;
 perform 1 from private.operation_handover_project_sources where organization_id=p_org and project_id=p_project for update;
 if not found then raise exception 'Current handover project source unavailable' using errcode='40001';end if;
 perform 1 from private.operation_handover_plan_sources where organization_id=p_org and project_id=p_project and plan_id=p_before.id for update;
 if not found then raise exception 'Current handover plan source unavailable' using errcode='40001';end if;
 v_context=public.operation_handover_context(p_org,p_project);
 if v_context->'complete' is distinct from 'true'::jsonb then raise exception 'Review the complete current handover source' using errcode='40001';end if;
 select x into v_source from jsonb_array_elements(case when p_operation='handover_create' then v_context->'creations' else v_context->'sources' end) x
  where x->'target' is not distinct from p_target;
 if v_source is null then raise exception 'The handover source changed. Review the retained original.' using errcode='40001';end if;
 if not(v_source->'actions' ? p_operation) then raise exception 'Current permission, status or physical readiness does not allow this handover action' using errcode='42501';end if;
 if (p_target->>'version')::bigint>2147483646 or (p_operation='handover_approve' and (p_target->>'planVersion')::bigint>2147483646)
  then raise exception 'The handover or plan version cannot accept another command' using errcode='40001';end if;
 if p_operation='handover_create' then
  if not template.active or not exists(select 1 from jsonb_array_elements(v_context->'templates') x where (x->>'id')::uuid=template.id)
   or exists(select 1 from public.handover_records where organization_id=p_org and plan_id=p_before.id)
  then raise exception 'Choose an unoccupied plan and a current complete template' using errcode='40001';end if;
  select jsonb_agg(x||jsonb_build_object('result','not_checked','note','') order by n) into expected_checklist
   from jsonb_array_elements(template.checklist) with ordinality a(x,n);
  canonical=p_values;
  effective_date=current_date;effective_start=null;effective_end=null;
 else
  foreach key in array array['customer_notes','internal_notes','acknowledgement','commercial_review','materials_review'] loop
   if private.project_stage_field_utf16(p_values->>key)>10000 then raise exception 'A handover note exceeds its submission limit' using errcode='22023';end if;
  end loop;
  for item in select jsonb_array_elements(p_values->'results') loop
   if private.project_stage_field_utf16(item->>'note')>3000 then raise exception 'A checklist note exceeds its submission limit' using errcode='22023';end if;
  end loop;
  expected_checklist=private.ops_results(h_before.checklist,p_values->'results',p_operation='handover_approve');
  if p_operation='handover_approve' and (length(btrim(p_values->>'commercial_review'))<3 or length(btrim(p_values->>'materials_review'))<3
    or exists(select 1 from jsonb_array_elements(expected_checklist) x where x->>'result'='fail' or (x->>'required')::boolean and x->>'result'<>'pass'))
  then raise exception 'Complete the frozen checklist and both reconciliation reviews' using errcode='22023';end if;
  effective_date=coalesce(private.operation_handover_date(p_values->>'handover_date'),h_before.handover_date);
  effective_start=coalesce(private.operation_handover_date(p_values->>'warranty_start'),h_before.warranty_start);
  effective_end=coalesce(private.operation_handover_date(p_values->>'warranty_end'),h_before.warranty_end);
  if effective_start is not null and effective_end is not null and effective_end<effective_start
  then raise exception 'Blank dates keep saved values. Review the effective warranty dates.' using errcode='22023';end if;
  canonical=(p_values-array['handover_date','warranty_start','warranty_end'])||jsonb_build_object('id',h_before.id,'version',h_before.version);
  foreach key in array array['handover_date','warranty_start','warranty_end'] loop
   if p_values->>key<>'' then canonical=canonical||jsonb_build_object(key,p_values->>key);end if;
  end loop;
  if p_operation='handover_approve' then
   select cu.display_name into customer from public.contracts c join public.customers cu on cu.id=c.customer_id where c.organization_id=p_org and c.id=p_before.contract_id;
   expected_document=private.execution_document_header(p_org,p_project)||jsonb_build_object('kind','handover','number',h_before.number,
    'date',effective_date,'customer',customer,'checklist',expected_checklist,'notes',p_values->>'customer_notes',
    'acknowledgement',p_values->>'acknowledgement','warranty_start',effective_start,'warranty_end',effective_end,
    'prepared_by',(select full_name from public.profiles where id=h_before.created_by),'approved_by',(select full_name from public.profiles where id=actor));
  end if;
 end if;
 if octet_length(canonical::text)>100000 then raise exception 'The canonical handover is too large' using errcode='22023';end if;
 insert into private.operation_handover_receipts(organization_id,actor_id,submission_id,project_id,original)
  values(p_org,actor,p_submission,p_project,v_original);
 saved_id=public.operations_handover(p_org,substring(p_operation from 10),canonical);
 select * into h_after from public.handover_records where organization_id=p_org and project_id=p_project and id=saved_id;
 select * into p_after from public.execution_plans where organization_id=p_org and project_id=p_project and id=p_before.id;
 if h_after.id is null or p_after.id is null or h_after.plan_id<>p_before.id
  or h_after.version<>(p_target->>'version')::integer+1 or h_after.checklist is distinct from expected_checklist
  or h_after.handover_date is distinct from effective_date or h_after.warranty_start is distinct from effective_start or h_after.warranty_end is distinct from effective_end
  or h_after.status<>(case when p_operation='handover_approve' then 'approved' else 'draft' end)
 then raise exception 'The exact canonical handover effect was not acknowledged' using errcode='40001';end if;
 if p_operation='handover_create' then
  if exists(select 1 from jsonb_array_elements(v_context->'sources') x where (x->'target'->>'handoverId')::uuid=h_after.id)
   or h_after.created_by is distinct from actor or h_after.template_id<>template.id
   or h_after.customer_notes<>'' or h_after.internal_notes<>'' or h_after.acknowledgement<>'' or h_after.commercial_review<>'' or h_after.materials_review<>''
   or h_after.approved_by is not null or h_after.approved_at is not null or h_after.document_snapshot is not null
  then raise exception 'An existing record does not prove this original handover creation' using errcode='40001';end if;
 else
  if h_after.id<>h_before.id or
   to_jsonb(h_after)-array['checklist','customer_notes','internal_notes','acknowledgement','commercial_review','materials_review','handover_date','warranty_start','warranty_end','version','updated_at','status','approved_by','approved_at','document_snapshot']
    is distinct from to_jsonb(h_before)-array['checklist','customer_notes','internal_notes','acknowledgement','commercial_review','materials_review','handover_date','warranty_start','warranty_end','version','updated_at','status','approved_by','approved_at','document_snapshot']
  then raise exception 'The canonical handover identity changed' using errcode='40001';end if;
  foreach key in array array['customer_notes','internal_notes','acknowledgement','commercial_review','materials_review'] loop
   if to_jsonb(h_after)->>key is distinct from p_values->>key then raise exception 'The canonical handover did not preserve the original raw notes' using errcode='40001';end if;
  end loop;
 end if;
 if p_operation='handover_approve' then
  if p_after.status<>'handed_over' or p_after.version<>p_before.version+1
   or to_jsonb(p_after)-array['status','version','updated_at'] is distinct from to_jsonb(p_before)-array['status','version','updated_at']
   or h_after.approved_by is distinct from actor or h_after.approved_at is null or h_after.document_snapshot is distinct from expected_document
  then raise exception 'The original handover and physical plan were not both finalized' using errcode='40001';end if;
 else
  if to_jsonb(p_after) is distinct from to_jsonb(p_before)
   or (p_operation='handover_save' and (h_after.approved_by is distinct from h_before.approved_by or h_after.approved_at is distinct from h_before.approved_at
     or h_after.document_snapshot is distinct from h_before.document_snapshot))
  then raise exception 'Saving a handover must preserve its physical plan and approval state' using errcode='40001';end if;
 end if;
 v_receipt=jsonb_build_object('organization_id',p_org,'project_id',p_project,'submission_id',p_submission,'operation',p_operation,
  'target',p_target,'values',p_values,'result',jsonb_build_object('id',h_after.id,'entity','handover_records','version',h_after.version,'status',h_after.status,
   'planId',p_after.id,'planVersion',p_after.version,'planStatus',p_after.status));
 update private.operation_handover_receipts set receipt=v_receipt,completed_at=now()
  where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 return v_receipt;
end$$;

do $feed$
declare entry record;
begin
 for entry in select * from (values
  ('private.operation_handover_global'::regclass,'global'),('private.operation_handover_company_sources'::regclass,'tenant'),
  ('private.operation_handover_project_sources'::regclass,'project'),('private.operation_handover_plan_sources'::regclass,'project'),
  ('private.operation_handover_receipts'::regclass,'project')
 ) x(tab,mode) loop
  insert into private.mobile_project_feed_dependencies(relation,mode) values(entry.tab,entry.mode);
  execute format('create trigger mobile_project_feed_changed after insert or update or delete on %s for each row execute function private.mobile_project_feed_changed(%L)',entry.tab,entry.mode);
  execute format('create trigger mobile_project_feed_truncated after truncate on %s for each statement execute function private.mobile_project_feed_truncated()',entry.tab);
 end loop;
 perform private.mobile_project_feed_enqueue('global');
end$feed$;
revoke all on function private.operation_handover_changed(),private.operation_handover_global_changed(),private.operation_handover_receipt_immutable(),
 private.operation_handover_scope(uuid,uuid),private.operation_handover_base(uuid,uuid),private.operation_handover_checklist(jsonb),private.operation_handover_date(text),
 private.operation_handover_source(uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb),private.operation_handover_original(uuid,text,jsonb,jsonb,uuid) from public,anon,authenticated;
revoke all on function public.operation_handover_context(uuid,uuid),public.operation_handover_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),
 public.operation_handover_commit(uuid,uuid,text,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.operation_handover_context(uuid,uuid),public.operation_handover_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),
 public.operation_handover_commit(uuid,uuid,text,jsonb,jsonb,uuid) to authenticated;
do $reset$
declare entries text;targets regclass[]=private.test_reset_targets()||array['private.operation_handover_project_sources'::regclass,'private.operation_handover_plan_sources'::regclass,'private.operation_handover_receipts'::regclass];
begin
 select string_agg(quote_literal(format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord) into entries
 from unnest(targets) with ordinality t(target,ord) join pg_class c on c.oid=t.target join pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path='' as $body$ select array[%s]::regclass[] $body$$def$,entries);
end$reset$;
commit;
