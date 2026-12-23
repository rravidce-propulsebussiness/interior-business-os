-- Retained field work keeps the existing canonical writers and original raw form.
begin;
create table private.project_stage_field_uploads (
 organization_id uuid not null,actor_id uuid not null references public.profiles(id),submission_id uuid not null,
 project_id uuid not null,request jsonb not null check(jsonb_typeof(request)='object'),
 upload_id uuid not null unique default gen_random_uuid(),storage text not null check(storage in ('postgres','r2')),
 created_at timestamptz not null default now(),primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade
);
create table private.project_stage_field_verified_uploads (
 organization_id uuid not null,actor_id uuid not null,submission_id uuid not null,project_id uuid not null,
 upload_id uuid not null unique,descriptor jsonb not null,verified_at timestamptz not null default now(),
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,actor_id,submission_id) references private.project_stage_field_uploads(organization_id,actor_id,submission_id) on delete cascade,
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade
);
create table private.project_stage_field_receipts (
 organization_id uuid not null,actor_id uuid not null references public.profiles(id),submission_id uuid not null,
 project_id uuid not null,request jsonb not null check(jsonb_typeof(request)='object'),photo_id uuid,
 receipt jsonb,created_at timestamptz not null default now(),completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 foreign key(organization_id,project_id,photo_id) references private.site_media(organization_id,project_id,id),
 check((receipt is null and completed_at is null and photo_id is null) or (receipt is not null and completed_at is not null))
);
do $migration$
declare t text;
begin
 foreach t in array array['project_stage_field_uploads','project_stage_field_verified_uploads','project_stage_field_receipts'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('alter table private.%I force row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated',t);
  execute format('create policy deny_direct_stage_field on private.%I as restrictive for all to anon,authenticated using(false) with check(false)',t);
 end loop;
end$migration$;

-- Match JavaScript string.length/trim without rewriting retained raw text.
create function private.project_stage_field_utf16(value text)
returns integer language sql immutable strict set search_path='' as $$
 select length(value)+coalesce((select sum(case when ascii(c)>65535 then 1 else 0 end)::integer
  from regexp_split_to_table(value,'') c where c<>''),0)
$$;
create function private.project_stage_field_trim(value text)
returns text language sql immutable strict set search_path='' as $$
 select btrim(value,chr(32)||chr(9)||chr(10)||chr(13)||chr(12)||chr(11)||chr(160)||chr(5760)||chr(8192)||chr(8193)||chr(8194)||chr(8195)||
  chr(8196)||chr(8197)||chr(8198)||chr(8199)||chr(8200)||chr(8201)||chr(8202)||chr(8232)||chr(8233)||
  chr(8239)||chr(8287)||chr(12288)||chr(65279))
$$;
create function private.project_stage_field_scope(p_org uuid,p_project uuid)
returns void language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or p_org is null or p_project is null or not coalesce(private.site_access(p_org,p_project),false)
 then raise exception 'Project field access unavailable' using errcode='42501';end if;
end$$;
create function private.project_stage_field_photo_input(photo jsonb,allow_upload boolean)
returns boolean language plpgsql immutable set search_path='' as $$
declare id_pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
 if photo='null'::jsonb then return true;end if;
 if photo is null or jsonb_typeof(photo)<>'object' or not(photo ?& array['filename','mime','byteSize','sha256'])
  or exists(select 1 from jsonb_each(photo) x where x.key not in ('byteSize','version') and jsonb_typeof(x.value)<>'string')
  or jsonb_typeof(photo->'byteSize')<>'number' or (photo->>'byteSize')!~'^[1-9][0-9]{0,6}$'
  or (photo->>'byteSize')::integer>8388608 or (photo->>'sha256')!~'^[0-9a-f]{64}$'
  or (photo->>'mime') not in ('image/jpeg','image/png','image/webp')
  or length(photo->>'filename') not between 1 and 180 or (photo->>'filename')~'[[:cntrl:]]'
  or position('/' in photo->>'filename')>0 or position(chr(92) in photo->>'filename')>0 then return false;end if;
 if photo->>'kind'='upload' then
  return allow_upload and photo-array['kind','filename','mime','byteSize','sha256']='{}'::jsonb
   and length(photo->>'filename')<=150 and length(trim(photo->>'filename'))>0 and (photo->>'filename')~'^[A-Za-z0-9_. -]+$';
 end if;
 if photo ? 'kind' and photo->>'kind' is distinct from 'existing' then return false;end if;
 return photo ?& array['mediaId','generation','version']
  and photo-array['kind','mediaId','generation','version','filename','mime','byteSize','sha256']='{}'::jsonb
  and (photo->>'mediaId')~id_pattern and (photo->>'generation')~id_pattern
  and jsonb_typeof(photo->'version')='number' and (photo->>'version')~'^(0|[1-9][0-9]{0,9})$'
  and (photo->>'version')::bigint<=2147483646;
end$$;

-- Equal timestamps must bind the source and canonical writer to the same row.
do $migration$
declare definition text;needle text:='order by c.created_at desc limit 1;';
begin
 definition=pg_get_functiondef('public.project_stage_checklist_command(uuid,uuid,uuid,text,integer,text,text,text,uuid)'::regprocedure);
 if position(needle in definition)=0 then raise exception 'Unexpected canonical field-check lookup';end if;
 execute replace(definition,needle,'order by c.created_at desc,c.id desc limit 1;');
end$migration$;

create function private.project_stage_field_source(p_org uuid,p_project uuid,p_stage uuid,p_kind text,p_index integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare stage private.construction_project_stages;work private.project_stage_activity_progress;field private.site_checks;
 name text;execution text;state text;context text;revision bigint;photo jsonb;record_id uuid;actor uuid;assignee uuid;
 actions jsonb='[]';blocks jsonb='[]';seed jsonb;manager boolean;can_write boolean;phase text;last_optional integer;
begin
 if p_kind not in ('work','activity','check') or p_index is null or p_index<0 or p_index>1199
  or (p_kind<>'work' and p_index>999) then return null;end if;
 select * into stage from private.construction_project_stages where organization_id=p_org and project_id=p_project and id=p_stage;
 if not found then return null;end if;
 name=case when p_kind='check' then stage.inspection_topics->>p_index
  when p_kind='activity' then stage.activities->>p_index else private.project_work_item_title(p_org,p_project,p_stage,p_index) end;
 if name is null then return null;end if;
 context=private.project_stage_lifecycle_context(p_org,p_project,p_stage);
 revision=private.project_stage_lifecycle_version(p_org,p_project,p_stage);
 if context is null or revision>2147483647 then raise exception 'Current field source unavailable' using errcode='40001';end if;
 select case when private.construction_stage_current(p_org,p_project,p_stage) then 'certified' else coalesce((select e.status
  from private.construction_stage_execution e where e.organization_id=p_org and e.project_id=p_project and e.stage_id=p_stage),'not_started') end into execution;
 if p_kind='check' then
  select c.* into field from private.site_checks c join private.construction_stage_record_links l
   on l.organization_id=c.organization_id and l.project_id=c.project_id and l.check_id=c.id and l.record_kind='check'
   where c.organization_id=p_org and c.project_id=p_project and l.stage_id=p_stage and lower(c.title)=lower(trim(name))
   order by c.created_at desc,c.id desc limit 1;
  if not found then
   select c.* into field from private.site_checks c where c.organization_id=p_org and c.project_id=p_project and lower(c.title)=lower(trim(name))
    and not exists(select 1 from private.construction_stage_record_links l where l.organization_id=p_org and l.project_id=p_project and l.check_id=c.id and l.record_kind='check')
    order by c.created_at desc,c.id desc limit 1;
  end if;
  state=coalesce(field.status,'pending');record_id=field.id;actor=field.checked_by;
  if field.photo_id is not null then photo=private.project_stage_qc_photo(p_org,p_project,field.photo_id);end if;
 else
  select * into work from private.project_stage_activity_progress where organization_id=p_org and project_id=p_project and stage_id=p_stage and activity_index=p_index;
  state=coalesce(work.status,'pending');actor=work.updated_by;assignee=work.assignee_id;
  if work.photo_id is not null then photo=private.project_stage_qc_photo(p_org,p_project,work.photo_id);end if;
 end if;
 if coalesce(field.photo_id,work.photo_id) is not null and photo is null then raise exception 'Recorded field photo identity unavailable' using errcode='40001';end if;
 manager=coalesce(private.site_is_manager(p_org,p_project),false);
 can_write=coalesce(private.site_allowed(p_org,p_project,case when p_kind='check' then array['manager','site_engineer','quality_inspector'] else array['manager','site_engineer'] end),false);
 select s.stage into phase from private.site_state s where s.organization_id=p_org and s.project_id=p_project;
 if not can_write then blocks=jsonb_build_array('Current field role is required.');
 elsif revision>2147483600 then blocks=jsonb_build_array('The current field source cannot accept another revision.');
 elsif phase is distinct from 'execution' then blocks=jsonb_build_array('Physical project execution must be active.');
 elsif p_kind='work' then
  if stage.template_code in ('QUOTED_SCOPE','PRECONSTRUCTION','DESIGN','DESIGN_APPROVAL','SITE_SURVEY') then
   blocks=jsonb_build_array('Planning and design stages use their existing approval workflow.');
  else
   if manager or assignee is null or assignee=auth.uid() then
    if execution='in_progress' and state='pending' then actions=actions||'"start"'::jsonb;end if;
    if state='in_progress' then actions=actions||'"pause"'::jsonb;end if;
    if execution='in_progress' and state='on_hold' then actions=actions||'"resume"'::jsonb;end if;
    if state in ('in_progress','on_hold') then actions=actions||'"measure"'::jsonb;end if;
    if execution='in_progress' and state='in_progress' then actions=actions||'"complete"'::jsonb;end if;
   else blocks=blocks||'"This work is assigned to another engineer."'::jsonb;end if;
   if manager then
    actions=actions||'"assign"'::jsonb;
    if execution not in ('ready_for_qc','certified','completed') then
     if state in ('completed','skipped','on_hold','in_progress') then actions=actions||'"reopen"'::jsonb;end if;
     if state in ('pending','on_hold') then actions=actions||'"skip"'::jsonb;end if;
     select coalesce(max(item_index),999) into last_optional from private.project_stage_optional_items where organization_id=p_org and project_id=p_project and stage_id=p_stage;
     if last_optional<1199 then actions=actions||'"add_optional"'::jsonb;end if;
    end if;
   end if;
  end if;
 elsif execution in ('certified','completed') then blocks=jsonb_build_array('Completed or certified stages require their explicit corrective workflow.');
 else
  actions=case when p_kind='activity' then '["done","reopen"]'::jsonb else '["done","failed","reopen"]'::jsonb end;
  if not private.project_stage_field_order_ready(p_org,p_project,p_stage,p_kind,p_index) then
   actions=actions-'done';blocks=blocks||'"Complete preceding signed work, tests and QC checkpoints first."'::jsonb;
  end if;
 end if;
 seed=jsonb_build_object('action','','note',case when p_kind='check' then coalesce(field.notes,'') when p_kind='activity' then coalesce(work.notes,'') else '' end,
  'measurements',case when p_kind='work' then coalesce(work.measurements,'[]'::jsonb) else '[]'::jsonb end,
  'userId',case when p_kind='work' then coalesce(assignee::text,'') else '' end,
  'crew',case when p_kind='work' then coalesce(work.assigned_crew,'') else '' end,'reason','','changeOrderId','','title','','photo',null);
 return jsonb_build_object('stageId',p_stage,'stageTitle',stage.title,'kind',p_kind,'index',p_index,'title',name,
  'context',context,'version',revision,'stageStatus',execution,'status',state,'recordId',record_id,'actorId',actor,'assigneeId',assignee,
  'photo',photo,'actions',actions,'blockers',blocks,'currentValues',seed);
end$$;

create function public.project_stage_field_context(p_org uuid,p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare stages jsonb;visible_media jsonb;source jsonb;photo jsonb;row record;kind text;
 sources jsonb='[]';photos jsonb='[]';can_submit boolean;can_upload boolean;photo_id uuid;
begin
 perform private.project_stage_field_scope(p_org,p_project);
 can_submit=coalesce(private.site_allowed(p_org,p_project,array['manager','site_engineer','quality_inspector']),false);
 can_upload=can_submit and exists(select 1 from private.site_state where organization_id=p_org and project_id=p_project and stage='execution')
  and (private.site_role(p_org,p_project) is distinct from 'watchman' or private.site_is_manager(p_org,p_project));
 if can_submit then
  stages=public.construction_project_read(p_org,p_project)->'stages';
  if jsonb_typeof(stages) is distinct from 'array' then raise exception 'Current field stage visibility unavailable' using errcode='40001';end if;
  for row in select s.* from private.construction_project_stages s where s.organization_id=p_org and s.project_id=p_project
   and exists(select 1 from jsonb_array_elements(stages) x where (x->>'id')::uuid=s.id) order by s.id loop
   if jsonb_array_length(row.activities)>1000 or jsonb_array_length(row.inspection_topics)>1000 then
    raise exception 'Field source inventory is too large' using errcode='54000';end if;
   foreach kind in array array['work','activity','check'] loop
    for i in 0..(case when kind='check' then jsonb_array_length(row.inspection_topics) else jsonb_array_length(row.activities) end)-1 loop
     source=private.project_stage_field_source(p_org,p_project,row.id,kind,i);
     if source is not null then sources=sources||jsonb_build_array(source);end if;
    end loop;
   end loop;
   for source in select private.project_stage_field_source(p_org,p_project,row.id,'work',o.item_index)
    from private.project_stage_optional_items o where o.organization_id=p_org and o.project_id=p_project and o.stage_id=row.id order by o.item_index loop
    if source is not null then sources=sources||jsonb_build_array(source);end if;
   end loop;
  end loop;
  visible_media=public.project_site_read(p_org,p_project)->'media';
  if jsonb_typeof(visible_media) is distinct from 'array' then raise exception 'Current field photo visibility unavailable' using errcode='40001';end if;
  -- Explicitly bound earlier evidence remains authorized even beyond the latest
  -- media page; the same canonical category privacy rule still applies.
  for photo_id in select distinct id from (
   select (x->>'id')::uuid id from jsonb_array_elements(visible_media) x
   union select (x->'photo'->>'mediaId')::uuid from jsonb_array_elements(sources) x where x->'photo'<>'null'::jsonb
  ) ids order by id loop
   if not exists(select 1 from private.site_media m where m.organization_id=p_org and m.project_id=p_project and m.id=photo_id
    and m.mime in ('image/jpeg','image/png','image/webp')
    and (m.category<>'agreement' or (private.site_is_manager(p_org,p_project) and private.finance_access(p_org,'contract.view')))) then
    if exists(select 1 from jsonb_array_elements(sources) x where x->'photo'->>'mediaId'=photo_id::text) then
     raise exception 'Recorded field photograph is not available with current access' using errcode='42501';end if;
    continue;
   end if;
   photo=private.project_stage_qc_photo(p_org,p_project,photo_id);
   if photo is null then raise exception 'Current field photo identity unavailable' using errcode='40001';end if;
   photos=photos||jsonb_build_array(photo);
  end loop;
 end if;
 if jsonb_array_length(sources)>2000 or jsonb_array_length(photos)>1500 then
  return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,'can_upload',false,
   'sources','[]'::jsonb,'photos','[]'::jsonb,'reason','The complete field inventory is too large to confirm.');end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',true,'can_submit',can_submit,'can_upload',can_upload,
  'sources',sources,'photos',photos,'reason',null);
end$$;

create function private.project_stage_field_input(p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare key text;line jsonb;kind text;action text;pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
 if p_project is null or p_submission is null or jsonb_typeof(p_target) is distinct from 'object' or jsonb_typeof(p_values) is distinct from 'object'
  or octet_length(p_target::text)>20000 or octet_length(p_values::text)>262144
  or not(p_target ?& array['stageId','stageTitle','kind','index','title','context','version','stageStatus','status','recordId','actorId','assigneeId','photo'])
  or p_target-array['stageId','stageTitle','kind','index','title','context','version','stageStatus','status','recordId','actorId','assigneeId','photo']<>'{}'::jsonb
  or not(p_values ?& array['action','note','measurements','userId','crew','reason','changeOrderId','title','photo'])
  or p_values-array['action','note','measurements','userId','crew','reason','changeOrderId','title','photo']<>'{}'::jsonb
 then raise exception 'Invalid exact field source or raw form' using errcode='22023';end if;
 kind=p_target->>'kind';action=p_values->>'action';
 if exists(select 1 from jsonb_each(p_target) x where x.key not in ('index','version','recordId','actorId','assigneeId','photo') and jsonb_typeof(x.value)<>'string')
  or (p_target->>'stageId')!~pattern or kind not in ('work','activity','check')
  or jsonb_typeof(p_target->'index')<>'number' or (p_target->>'index')!~'^(0|[1-9][0-9]{0,3})$' or (p_target->>'index')::integer>1199
  or (kind<>'work' and (p_target->>'index')::integer>999)
  or jsonb_typeof(p_target->'version')<>'number' or (p_target->>'version')!~'^(0|[1-9][0-9]{0,9})$' or (p_target->>'version')::bigint>2147483600
  or (p_target->>'context')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{32}$'
  or length(trim(p_target->>'stageTitle')) not between 3 and 180 or private.project_stage_field_utf16(p_target->>'stageTitle')>2000
  or length(trim(p_target->>'title')) not between 3 and 200 or private.project_stage_field_utf16(p_target->>'title')>2000
  or (p_target->>'stageStatus') not in ('not_started','in_progress','on_hold','ready_for_qc','completed','certified')
  or (kind='check' and (p_target->>'status') not in ('pending','passed','failed','recheck'))
  or (kind<>'check' and (p_target->>'status') not in ('pending','in_progress','on_hold','completed','skipped'))
 then raise exception 'Invalid original field identity' using errcode='22023';end if;
 foreach key in array array['recordId','actorId','assigneeId'] loop
  if jsonb_typeof(p_target->key) not in ('string','null') or (p_target->key<>'null'::jsonb and (p_target->>key)!~pattern)
  then raise exception 'Invalid field actor or record identity' using errcode='22023';end if;
 end loop;
 if (kind<>'check' and p_target->'recordId'<>'null'::jsonb) or (kind='check' and p_target->'assigneeId'<>'null'::jsonb)
  or (kind='check' and p_target->'recordId'='null'::jsonb and ((p_target->>'status')<>'pending' or p_target->'actorId'<>'null'::jsonb or p_target->'photo'<>'null'::jsonb))
  or private.project_stage_field_photo_input(p_target->'photo',false) is not true or (p_target->'photo') ? 'kind'
  or private.project_stage_field_photo_input(p_values->'photo',true) is not true
  or (p_values->'photo'<>'null'::jsonb and (not(p_values->'photo' ? 'kind') or (p_values->'photo'->>'kind') not in ('existing','upload')))
 then raise exception 'Invalid field photo identity' using errcode='22023';end if;
 foreach key in array array['action','note','userId','crew','reason','changeOrderId','title'] loop
  if jsonb_typeof(p_values->key)<>'string' or private.project_stage_field_utf16(p_values->>key)>
   (case when key in ('userId','changeOrderId') then 128 when key='action' then 20 else 16000 end)
  then raise exception 'Invalid retained field text' using errcode='22023';end if;
 end loop;
 if (kind='work' and action not in ('start','pause','resume','measure','complete','reopen','assign','skip','add_optional'))
  or (kind='activity' and action not in ('done','reopen')) or (kind='check' and action not in ('done','failed','reopen'))
  or jsonb_typeof(p_values->'measurements')<>'array' or jsonb_array_length(p_values->'measurements')>20
 then raise exception 'Choose an action for the original field writer' using errcode='22023';end if;
 for line in select value from jsonb_array_elements(p_values->'measurements') loop
  if jsonb_typeof(line)<>'object' or not(line ?& array['label','value','unit']) or line-array['label','value','unit']<>'{}'::jsonb
   or exists(select 1 from jsonb_each(line) x where jsonb_typeof(x.value)<>'string')
   or private.project_stage_field_utf16(line->>'label')>320 or private.project_stage_field_utf16(line->>'value')>128 or private.project_stage_field_utf16(line->>'unit')>128
  then raise exception 'Invalid retained measurement line' using errcode='22023';end if;
 end loop;
 return jsonb_build_object('projectId',p_project,'target',p_target,'values',p_values,'submissionId',p_submission);
end$$;

create function private.project_stage_field_uses_photo(p_target jsonb,p_values jsonb)
returns boolean language sql immutable set search_path='' as $$
 select case when p_target->>'kind'='work' then p_values->>'action'='complete' else p_values->>'action' in ('done','failed','reopen') end
$$;
create function private.project_stage_field_evidence(p_target jsonb,p_values jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select case when private.project_stage_field_uses_photo(p_target,p_values) then
  case when p_values->'photo'<>'null'::jsonb then p_values->'photo'
   when p_target->>'kind'='work' and p_values->>'action'='complete' and p_target->'photo'<>'null'::jsonb
   then jsonb_build_object('kind','existing')||(p_target->'photo') else 'null'::jsonb end else 'null'::jsonb end
$$;
create function private.project_stage_field_payload(p_target jsonb,p_values jsonb,p_photo uuid default null)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare action text=p_values->>'action';payload jsonb='{}';rows jsonb='[]';line jsonb;note text;reason text;name text;crew text;value text;label text;change text;
begin
 if p_target->>'kind'<>'work' then
  if private.project_stage_field_utf16(p_values->>'note')>2000
   or (p_target->>'kind'='check' and action='done' and p_values->'photo'='null'::jsonb)
  then raise exception 'Choose actual check evidence and a bounded note' using errcode='22023';end if;
  return jsonb_build_object('note',p_values->>'note');
 end if;
 if action in ('start','pause','resume','measure','complete','reopen') then
  note=private.project_stage_field_trim(p_values->>'note');
  if private.project_stage_field_utf16(note)>2000 then raise exception 'Work note exceeds 2000 characters' using errcode='22023';end if;
  if note<>'' then payload=payload||jsonb_build_object('note',note);end if;
 end if;
 if action in ('measure','complete') then
  for line in select x from jsonb_array_elements(p_values->'measurements') x loop
   value=private.project_stage_field_trim(line->>'value');
   if value='' then continue;end if;
   label=private.project_stage_field_trim(line->>'label');
   if private.project_stage_field_utf16(label) not between 2 and 80 or value!~'^-?[0-9]{1,7}([.][0-9]{1,3})?$'
    or line->>'unit' not in ('mm','cm','m','feet','inch','sqm','sqft','cum','cft','kg','tonnes','nos','bags','litres','deg','mpa','percent','hours')
   then raise exception 'Invalid canonical measurement line' using errcode='22023';end if;
   rows=rows||jsonb_build_array(jsonb_build_object('label',label,'value',value,'unit',line->>'unit'));
  end loop;
  if action='measure' and jsonb_array_length(rows)=0 then raise exception 'Enter at least one measurement' using errcode='22023';end if;
  if jsonb_array_length(rows)>0 then payload=payload||jsonb_build_object('measurements',rows);end if;
 end if;
 if action='complete' then
  if p_values->'photo'='null'::jsonb and p_target->'photo'='null'::jsonb then raise exception 'Actual work photo required' using errcode='22023';end if;
  if p_values->'photo'<>'null'::jsonb then payload=payload||jsonb_build_object('photo_id',coalesce(p_photo,'00000000-0000-4000-8000-000000000000'::uuid));end if;
 end if;
 if action='assign' then
  if p_values->>'userId'<>'' and (p_values->>'userId')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Invalid assignee' using errcode='22023';end if;
  crew=private.project_stage_field_trim(p_values->>'crew');
  if private.project_stage_field_utf16(crew)>120 then raise exception 'Crew exceeds 120 characters' using errcode='22023';end if;
  payload=jsonb_build_object('user_id',nullif(p_values->>'userId','')::uuid,'crew',crew);
 end if;
 if action in ('skip','add_optional') then
  reason=private.project_stage_field_trim(p_values->>'reason');
  if private.project_stage_field_utf16(reason) not between 10 and 1000 then raise exception 'Explain the change in 10 to 1000 characters' using errcode='22023';end if;
  payload=jsonb_build_object('reason',reason);
 end if;
 if action='skip' then
  change=private.project_stage_field_trim(p_values->>'changeOrderId');
  if (p_target->>'index')::integer<1000 and change='' then raise exception 'Approved change order required for contracted work' using errcode='22023';end if;
  if change<>'' then
   if change!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Invalid change order' using errcode='22023';end if;
   payload=payload||jsonb_build_object('change_order_id',change::uuid);
  end if;
 end if;
 if action='add_optional' then
  name=private.project_stage_field_trim(p_values->>'title');
  if private.project_stage_field_utf16(name) not between 3 and 200 then raise exception 'Optional work title needs 3 to 200 characters' using errcode='22023';end if;
  payload=payload||jsonb_build_object('title',name);
 end if;
 if octet_length(payload::text)>8000 then raise exception 'Canonical work input exceeds 8000 bytes' using errcode='22023';end if;
 return payload;
end$$;

create function private.project_stage_field_current(p_org uuid,p_project uuid,p_target jsonb,p_values jsonb)
returns void language plpgsql stable security definer set search_path='' as $$
declare context jsonb;source jsonb;photo jsonb;
begin
 perform private.project_stage_field_scope(p_org,p_project);
 context=public.project_stage_field_context(p_org,p_project);
 if context->'complete'<>'true'::jsonb or context->'can_submit'<>'true'::jsonb then raise exception 'Current field sources unavailable' using errcode='40001';end if;
 select x into source from jsonb_array_elements(context->'sources') x where (x-array['actions','blockers','currentValues'])=p_target;
 if source is null or not(source->'actions' ? (p_values->>'action')) then raise exception 'Field work, assignment, stage or scope changed. Review its current source.' using errcode='40001';end if;
 perform private.project_stage_field_payload(p_target,p_values);
 photo=private.project_stage_field_evidence(p_target,p_values);
 if photo->>'kind'='upload' then
  if context->'can_upload'<>'true'::jsonb then raise exception 'Current field-photo upload permission required' using errcode='42501';end if;
 elsif photo->>'kind'='existing' then
  if not exists(select 1 from jsonb_array_elements(context->'photos') x where x=photo-'kind') then
   raise exception 'Original field photograph changed or is unavailable' using errcode='40001';end if;
 end if;
end$$;

create function private.project_stage_field_upload_immutable()
returns trigger language plpgsql security definer set search_path='' as $$
begin raise exception 'Original field upload binding is immutable' using errcode='40001';end$$;
create trigger field_upload_immutable before update on private.project_stage_field_uploads
 for each row execute function private.project_stage_field_upload_immutable();
create trigger field_verified_upload_immutable before update on private.project_stage_field_verified_uploads
 for each row execute function private.project_stage_field_upload_immutable();
create function private.project_stage_field_receipt_complete_once()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.receipt is not null or new.organization_id<>old.organization_id or new.actor_id<>old.actor_id
  or new.submission_id<>old.submission_id or new.project_id<>old.project_id or new.request<>old.request
  or new.created_at<>old.created_at or new.receipt is null or new.completed_at is null
 then raise exception 'Original field receipt is immutable' using errcode='40001';end if;return new;
end$$;
create trigger field_receipt_complete_once before update on private.project_stage_field_receipts
 for each row execute function private.project_stage_field_receipt_complete_once();
create function public.project_stage_field_receipt_read(p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare wanted jsonb;stored private.project_stage_field_receipts;
begin
 perform private.project_stage_field_scope(p_org,p_project);
 wanted=private.project_stage_field_input(p_project,p_target,p_values,p_submission);
 perform private.project_stage_field_payload(p_target,p_values);
 select * into stored from private.project_stage_field_receipts where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id<>p_project or stored.request<>wanted then raise exception 'This submission belongs to another original field command' using errcode='40001';end if;
 return stored.receipt;
end$$;

create function private.project_stage_field_order_ready(p_org uuid,p_project uuid,p_stage uuid,p_kind text,p_index integer)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare flow jsonb;destination integer;stage private.construction_project_stages;
begin
 select g.flow into flow from private.project_stage_guidance g where g.organization_id=p_org and g.project_id=p_project and g.stage_id=p_stage;
 if flow is null or jsonb_array_length(flow)=0 then return true;end if;
 select * into stage from private.construction_project_stages where organization_id=p_org and project_id=p_project and id=p_stage;
 select x.ordinality::integer into destination from jsonb_array_elements(flow) with ordinality x(value,ordinality)
  where (x.value->>'index')::integer=p_index and (p_kind='activity' and x.value->>'kind'='work' or p_kind='check' and x.value->>'kind' in ('check','test')) limit 1;
 if destination is null then return false;end if;
 return not exists(select 1 from jsonb_array_elements(flow) with ordinality prior(value,position) where prior.position<destination and not(case
  when prior.value->>'kind'='work' then exists(select 1 from private.project_stage_activity_progress w
   where w.organization_id=p_org and w.project_id=p_project and w.stage_id=p_stage and w.activity_index=(prior.value->>'index')::integer and w.status='completed')
  when prior.value->>'kind' in ('check','test') then exists(select 1 from private.construction_stage_record_links l join private.site_checks c
   on c.id=l.check_id and c.organization_id=l.organization_id and c.project_id=l.project_id
   where l.organization_id=p_org and l.project_id=p_project and l.stage_id=p_stage and l.record_kind='check'
    and lower(trim(c.title))=lower(trim(stage.inspection_topics->>(prior.value->>'index')::integer)) and c.status='passed')
  when prior.value->>'kind'='qc' then coalesce((select q.decision='passed' from private.construction_stage_qc_item_reviews q
   where q.organization_id=p_org and q.project_id=p_project and q.stage_id=p_stage and q.check_index=(prior.value->>'index')::integer
   order by q.reviewed_at desc,q.id desc limit 1),false)
  when prior.value->>'kind' in ('payment','material') then true else false end));
end$$;

create function public.project_stage_field_upload_prepare(
 p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid,p_storage text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare wanted jsonb;original jsonb;stored private.project_stage_field_uploads;actor uuid=auth.uid();
begin
 perform private.project_stage_field_scope(p_org,p_project);
 wanted=private.project_stage_field_input(p_project,p_target,p_values,p_submission);
 if private.project_stage_field_evidence(p_target,p_values)->>'kind' is distinct from 'upload' or p_storage not in ('postgres','r2') or p_storage is null then
  raise exception 'Upload preparation requires one exact native field evidence file' using errcode='22023';end if;
 original=public.project_stage_field_receipt_read(p_org,p_project,p_target,p_values,p_submission);
 if original is not null then return jsonb_build_object('receipt',original);end if;
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found then raise exception 'Project on-site field unavailable' using errcode='42501';end if;
 original=public.project_stage_field_receipt_read(p_org,p_project,p_target,p_values,p_submission);
 if original is not null then return jsonb_build_object('receipt',original);end if;
 perform private.project_stage_field_current(p_org,p_project,p_target,p_values);
 insert into private.project_stage_field_uploads(organization_id,actor_id,submission_id,project_id,request,storage)
  values(p_org,actor,p_submission,p_project,wanted,p_storage) on conflict do nothing;
 select * into strict stored from private.project_stage_field_uploads where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 if stored.project_id<>p_project or stored.request<>wanted then
  raise exception 'This upload is bound to another original field evidence' using errcode='40001';end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'submission_id',p_submission,
  'target',p_target,'values',p_values,'upload_id',stored.upload_id,'storage',stored.storage);
end$$;

-- Only the server verifier role can attest a successfully verified R2 PUT/HEAD.
-- An authenticated browser/native caller cannot manufacture this state with a
-- preparation UUID. The final writer still rechecks the human actor's source.
create function public.project_stage_field_upload_verified(
 p_org uuid,p_project uuid,p_actor uuid,p_submission uuid,p_upload uuid,p_descriptor jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prepared private.project_stage_field_uploads;verified private.project_stage_field_verified_uploads;
begin
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found or p_actor is null or p_submission is null or p_upload is null or p_descriptor is null then
  raise exception 'Exact verified field evidence upload required' using errcode='22023';end if;
 select * into prepared from private.project_stage_field_uploads where organization_id=p_org and actor_id=p_actor and submission_id=p_submission;
 if not found or prepared.project_id<>p_project or prepared.upload_id<>p_upload or prepared.storage<>'r2'
  or prepared.request->'values'->'photo' is distinct from p_descriptor then
  raise exception 'Field verification does not match the immutable original upload' using errcode='40001';end if;
 insert into private.project_stage_field_verified_uploads(organization_id,actor_id,submission_id,project_id,upload_id,descriptor)
  values(p_org,p_actor,p_submission,p_project,p_upload,p_descriptor) on conflict do nothing;
 select * into strict verified from private.project_stage_field_verified_uploads where organization_id=p_org and actor_id=p_actor and submission_id=p_submission;
 if verified.project_id<>p_project or verified.upload_id<>p_upload or verified.descriptor<>p_descriptor then
  raise exception 'The original upload verification is immutable' using errcode='40001';end if;
 return jsonb_build_object('verified',true,'organization_id',p_org,'project_id',p_project,'actor_id',p_actor,
  'submission_id',p_submission,'upload_id',p_upload,'descriptor',p_descriptor);
end$$;


create function public.project_stage_field_commit(p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid,p_upload jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
<<field_commit>>
declare wanted jsonb;actor uuid=auth.uid();stored private.project_stage_field_receipts;prepared private.project_stage_field_uploads;
 photo jsonb;photo_id uuid;record_id uuid;result_index integer;result_status text;result jsonb;receipt jsonb;payload jsonb;
 stage_id uuid;kind text;item_index integer;action text;bytes bytea;key text;mime text;category text;
begin
 perform private.project_stage_field_scope(p_org,p_project);
 wanted=private.project_stage_field_input(p_project,p_target,p_values,p_submission);
 payload=private.project_stage_field_payload(p_target,p_values);
 select * into stored from private.project_stage_field_receipts where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 if found then
  if stored.project_id<>p_project or stored.request<>wanted then raise exception 'Submission belongs to another original field command' using errcode='40001';end if;
  if stored.receipt is not null then return stored.receipt;end if;
 end if;
 -- Project lock precedes every fresh receipt FK check, including distinct keys.
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found then raise exception 'Project field access unavailable' using errcode='42501';end if;
 insert into private.project_stage_field_receipts(organization_id,actor_id,submission_id,project_id,request)
  values(p_org,actor,p_submission,p_project,wanted) on conflict do nothing;
 select * into strict stored from private.project_stage_field_receipts where organization_id=p_org and actor_id=actor and submission_id=p_submission for update;
 if stored.project_id<>p_project or stored.request<>wanted then raise exception 'Submission belongs to another original field command' using errcode='40001';end if;
 if stored.receipt is not null then return stored.receipt;end if;
 perform private.project_stage_field_current(p_org,p_project,p_target,p_values);
 stage_id=(p_target->>'stageId')::uuid;kind=p_target->>'kind';item_index=(p_target->>'index')::integer;action=p_values->>'action';
 photo=private.project_stage_field_evidence(p_target,p_values);
 if photo='null'::jsonb then
  if p_upload is not null then raise exception 'This action does not consume uploaded evidence' using errcode='22023';end if;
 elsif photo->>'kind'='existing' then
  if p_upload is not null then raise exception 'Existing field evidence cannot attach new bytes' using errcode='22023';end if;
  photo_id=(photo->>'mediaId')::uuid;
  perform 1 from private.site_media where organization_id=p_org and project_id=p_project and id=photo_id for share;
  if not found or private.project_stage_qc_photo(p_org,p_project,photo_id) is distinct from photo-'kind'
   or not private.project_stage_qc_photo_proven(p_org,p_project,photo_id)
  then raise exception 'Original field photograph changed or is not server-verified' using errcode='40001';end if;
 else
  select * into prepared from private.project_stage_field_uploads where organization_id=p_org and actor_id=actor and submission_id=p_submission;
  if not found or prepared.project_id<>p_project or prepared.request<>wanted then raise exception 'Prepare the original field upload before delivery' using errcode='40001';end if;
  if jsonb_typeof(p_upload) is distinct from 'object' or p_upload->>'uploadId' is distinct from prepared.upload_id::text
   or p_upload->>'storage' is distinct from prepared.storage then raise exception 'Field upload binding does not match' using errcode='22023';end if;
  mime=photo->>'mime';category=case when kind='check' then 'inspection' else 'site' end;
  if prepared.storage='postgres' then
   if not(p_upload ?& array['storage','uploadId','base64']) or p_upload-array['storage','uploadId','base64']<>'{}'::jsonb
    or jsonb_typeof(p_upload->'base64')<>'string' or length(p_upload->>'base64')>11184812 then raise exception 'Invalid retained field bytes' using errcode='22023';end if;
   bytes=decode(p_upload->>'base64','base64');
   if octet_length(bytes)<>(photo->>'byteSize')::integer or encode(extensions.digest(bytes,'sha256'),'hex')<>(photo->>'sha256')
    or (mime='image/webp' and (octet_length(bytes)<12 or substring(bytes from 9 for 4)<>convert_to('WEBP','UTF8')))
   then raise exception 'Field bytes do not match the original descriptor' using errcode='22023';end if;
   photo_id=public.project_site_media_put(p_org,p_project,category,photo->>'filename',mime,p_upload->>'base64',left('Field evidence: '||(p_target->>'title'),200));
  else
   if not(p_upload ?& array['storage','uploadId']) or p_upload-array['storage','uploadId']<>'{}'::jsonb then raise exception 'Invalid retained field R2 binding' using errcode='22023';end if;
   if not exists(select 1 from private.project_stage_field_verified_uploads v where v.organization_id=p_org and v.project_id=p_project
    and v.actor_id=actor and v.submission_id=p_submission and v.upload_id=prepared.upload_id and v.descriptor=photo)
   then raise exception 'Server-verified field upload required' using errcode='42501';end if;
   key='site/'||p_org::text||'/'||p_project::text||'/'||prepared.upload_id::text;
   photo_id=public.project_site_media_put_r2(p_org,p_project,category,photo->>'filename',mime,left('Field evidence: '||(p_target->>'title'),200),
    key,(photo->>'byteSize')::integer,photo->>'sha256');
   insert into private.project_stage_qc_verified_photos(organization_id,project_id,media_id,generation,version,descriptor,actor_id)
    select p_org,p_project,photo_id,s.generation,s.version,private.project_stage_qc_photo(p_org,p_project,photo_id),actor
    from private.project_stage_qc_media_sources s where s.organization_id=p_org and s.project_id=p_project and s.media_id=photo_id;
   if not found then raise exception 'Verified field upload registration unavailable' using errcode='40001';end if;
  end if;
 end if;
 if kind='work' then
  payload=private.project_stage_field_payload(p_target,p_values,photo_id);
  result=public.project_work_item_command(p_org,p_project,stage_id,item_index,action,payload);
  result_index=(result->>'index')::integer;result_status=result->>'status';
  if action='add_optional' then photo_id=null;
  else
   select w.photo_id into photo_id from private.project_stage_activity_progress w where w.organization_id=p_org and w.project_id=p_project and w.stage_id=field_commit.stage_id and w.activity_index=result_index;
   if not found then raise exception 'Canonical work result unavailable' using errcode='40001';end if;
  end if;
 else
  result=public.project_stage_checklist_command(p_org,p_project,stage_id,case when kind='activity' then 'work' else 'check' end,
   item_index,p_target->>'title',action,p_values->>'note',photo_id);
  result_index=item_index;
  if kind='activity' then
   select w.status,w.photo_id into result_status,photo_id from private.project_stage_activity_progress w
    where w.organization_id=p_org and w.project_id=p_project and w.stage_id=field_commit.stage_id and w.activity_index=item_index;
   if not found then raise exception 'Canonical activity result unavailable' using errcode='40001';end if;
  else
   select c.id,c.status,c.photo_id into record_id,result_status,photo_id from private.site_checks c join private.construction_stage_record_links l
    on l.organization_id=c.organization_id and l.project_id=c.project_id and l.check_id=c.id and l.record_kind='check'
    where c.organization_id=p_org and c.project_id=p_project and l.stage_id=field_commit.stage_id and lower(c.title)=lower(trim(p_target->>'title'))
    order by c.created_at desc,c.id desc limit 1;
   if not found or (p_target->>'recordId' is not null and record_id::text<>p_target->>'recordId') then raise exception 'Canonical field-check identity changed' using errcode='40001';end if;
  end if;
 end if;
 if result->'saved' is distinct from 'true'::jsonb then raise exception 'Canonical field update was not confirmed' using errcode='40001';end if;
 receipt=jsonb_build_object('organization_id',p_org,'project_id',p_project,'stage_id',stage_id,'kind',kind,'index',item_index,
  'submission_id',p_submission,'target',p_target,'values',p_values,'record_id',record_id,'result_index',result_index,'status',result_status,'photo_id',photo_id);
 update private.project_stage_field_receipts set receipt=field_commit.receipt,photo_id=field_commit.photo_id,completed_at=now()
  where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 return receipt;
end$$;

-- A recorded field photograph keeps its content even after the current row is
-- updated to a later photograph. The original retained receipt owns that link.
do $migration$
declare definition text;needle text:=E'  and exists(select 1 from private.construction_stage_qc_item_reviews r\n   where r.organization_id=old.organization_id and r.project_id=old.project_id and r.photo_id=old.id)';
begin
 definition=pg_get_functiondef('private.project_stage_qc_media_lock()'::regprocedure);
 if position(needle in definition)=0 then raise exception 'Unexpected project evidence immutability guard';end if;
 execute replace(definition,needle,$guard$
  and (exists(select 1 from private.construction_stage_qc_item_reviews r
    where r.organization_id=old.organization_id and r.project_id=old.project_id and r.photo_id=old.id)
   or exists(select 1 from private.project_stage_activity_progress w
    where w.organization_id=old.organization_id and w.project_id=old.project_id and w.photo_id=old.id)
   or exists(select 1 from private.site_checks c
    where c.organization_id=old.organization_id and c.project_id=old.project_id and c.photo_id=old.id)
   or exists(select 1 from private.project_stage_field_receipts f
    where f.organization_id=old.organization_id and f.project_id=old.project_id and f.photo_id=old.id))$guard$);
end$migration$;

-- Existing hosted writers share the same evidence proof and final-stage guard;
-- changing transport must not provide another route around either boundary.
do $migration$
declare definition text;needle text;
begin
 definition=pg_get_functiondef('public.project_stage_checklist_command(uuid,uuid,uuid,text,integer,text,text,text,uuid)'::regprocedure);
 needle=' if p_photo is not null then';
 if position(needle in definition)=0 then raise exception 'Unexpected canonical checklist evidence boundary';end if;
 execute replace(definition,needle,$guard$
 if private.construction_stage_current(p_org,p_project,p_stage) or exists(
  select 1 from private.construction_stage_execution e where e.organization_id=p_org and e.project_id=p_project
   and e.stage_id=p_stage and e.status='completed') then
  raise exception 'Completed or certified stages require their explicit corrective workflow' using errcode='23514';
 end if;
 if p_photo is not null and not private.project_stage_qc_photo_proven(p_org,p_project,p_photo) then
  raise exception 'Server-verified field photograph bytes are required' using errcode='42501';
 end if;
 if p_photo is not null then$guard$);
 definition=pg_get_functiondef('public.project_work_item_command(uuid,uuid,uuid,integer,text,jsonb)'::regprocedure);
 needle=$needle$    v_to := 'completed';$needle$;
 if position(needle in definition)=0 then raise exception 'Unexpected canonical work completion boundary';end if;
 execute replace(definition,needle,$guard$
    if not private.project_stage_qc_photo_proven(p_org,p_project,coalesce(v_photo,v_row.photo_id)) then
      raise exception 'Server-verified work photograph bytes are required' using errcode='42501';end if;
    v_to := 'completed';$guard$);
end$migration$;

do $migration$
declare entries text;targets regclass[];
begin
 targets=private.test_reset_targets()||array['private.project_stage_field_uploads'::regclass,
  'private.project_stage_field_verified_uploads'::regclass,'private.project_stage_field_receipts'::regclass];
 select string_agg(pg_catalog.quote_literal(pg_catalog.format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord)
 into entries from unnest(targets) with ordinality t(target,ord)
 join pg_catalog.pg_class c on c.oid=t.target join pg_catalog.pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path=''
  as $function$ select array[%s]::regclass[] $function$$def$,entries);
end$migration$;
revoke all on function private.project_stage_field_utf16(text),private.project_stage_field_trim(text),
 private.project_stage_field_scope(uuid,uuid),private.project_stage_field_photo_input(jsonb,boolean),
 private.project_stage_field_source(uuid,uuid,uuid,text,integer),private.project_stage_field_input(uuid,jsonb,jsonb,uuid),
 private.project_stage_field_uses_photo(jsonb,jsonb),private.project_stage_field_evidence(jsonb,jsonb),
 private.project_stage_field_payload(jsonb,jsonb,uuid),private.project_stage_field_current(uuid,uuid,jsonb,jsonb),
 private.project_stage_field_order_ready(uuid,uuid,uuid,text,integer),private.project_stage_field_upload_immutable(),
 private.project_stage_field_receipt_complete_once() from public,anon,authenticated;
revoke all on function public.project_stage_field_context(uuid,uuid),
 public.project_stage_field_receipt_read(uuid,uuid,jsonb,jsonb,uuid),
 public.project_stage_field_upload_prepare(uuid,uuid,jsonb,jsonb,uuid,text),
 public.project_stage_field_commit(uuid,uuid,jsonb,jsonb,uuid,jsonb) from public,anon;
grant execute on function public.project_stage_field_context(uuid,uuid),
 public.project_stage_field_receipt_read(uuid,uuid,jsonb,jsonb,uuid),
 public.project_stage_field_upload_prepare(uuid,uuid,jsonb,jsonb,uuid,text),
 public.project_stage_field_commit(uuid,uuid,jsonb,jsonb,uuid,jsonb) to authenticated;
revoke all on function public.project_stage_field_upload_verified(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.project_stage_field_upload_verified(uuid,uuid,uuid,uuid,uuid,jsonb) to service_role;
commit;
