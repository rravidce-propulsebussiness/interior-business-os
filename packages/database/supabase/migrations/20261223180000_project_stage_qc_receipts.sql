-- Retained on-site QC binds the exact field source and evidence to one actor
-- submission. Existing canonical QC and media writers retain every gate.
begin;

-- The existing R2 writer deliberately retires its PostgreSQL probe bytes, but
-- the original bytes-only constraint rejected every such registration. Keep
-- all legacy byte records intact and allow empty storage only for a complete,
-- bounded object identity scoped to this exact company and project.
alter table private.site_media drop constraint site_media_bytes_check;
alter table private.site_media add constraint site_media_bytes_check check(
 octet_length(bytes) between 1 and 8388608 or
 (octet_length(bytes)=0 and r2_key is not null and r2_byte_size is not null and r2_sha256 is not null
  and r2_byte_size between 1 and 8388608 and r2_sha256~'^[0-9a-f]{64}$'
  and r2_key~('^site/'||organization_id::text||'/'||project_id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
);

create table private.project_stage_qc_media_sources (
 organization_id uuid not null,project_id uuid not null,media_id uuid not null,
 generation uuid not null default gen_random_uuid(),version bigint not null default 0 check(version>=0),
 byte_size integer,sha256 text,
 primary key(organization_id,project_id,media_id),
 foreign key(organization_id,project_id,media_id) references private.site_media(organization_id,project_id,id) on delete cascade
);
create table private.project_stage_qc_uploads (
 organization_id uuid not null,actor_id uuid not null references public.profiles(id),submission_id uuid not null,
 project_id uuid not null,request jsonb not null check(jsonb_typeof(request)='object'),
 upload_id uuid not null unique default gen_random_uuid(),storage text not null check(storage in ('postgres','r2')),
 created_at timestamptz not null default now(),
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade
);
create table private.project_stage_qc_receipts (
 organization_id uuid not null,actor_id uuid not null references public.profiles(id),submission_id uuid not null,
 project_id uuid not null,request jsonb not null check(jsonb_typeof(request)='object'),
 review_id uuid references private.construction_stage_qc_item_reviews(id),
 photo_id uuid,receipt jsonb,created_at timestamptz not null default now(),completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 foreign key(organization_id,project_id,photo_id) references private.site_media(organization_id,project_id,id),
 check((receipt is null and review_id is null and photo_id is null and completed_at is null) or
  (receipt is not null and review_id is not null and photo_id is not null and completed_at is not null))
);
create table private.project_stage_qc_verified_uploads (
 organization_id uuid not null,actor_id uuid not null,submission_id uuid not null,
 project_id uuid not null,upload_id uuid not null unique,descriptor jsonb not null,
 verified_at timestamptz not null default now(),
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,actor_id,submission_id) references private.project_stage_qc_uploads(organization_id,actor_id,submission_id) on delete cascade,
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade
);
-- Proof follows one exact media generation/version. It cannot authorize a
-- fabricated R2 registration, a replaced object identity, or a recreated UUID.
create table private.project_stage_qc_verified_photos (
 organization_id uuid not null,project_id uuid not null,media_id uuid not null,
 generation uuid not null,version bigint not null,descriptor jsonb not null,
 actor_id uuid not null references public.profiles(id),verified_at timestamptz not null default now(),
 primary key(organization_id,project_id,media_id,generation,version),
 foreign key(organization_id,project_id,media_id) references private.site_media(organization_id,project_id,id) on delete cascade
);
do $migration$
declare t text;
begin
 foreach t in array array['project_stage_qc_media_sources','project_stage_qc_uploads','project_stage_qc_receipts','project_stage_qc_verified_uploads','project_stage_qc_verified_photos'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('alter table private.%I force row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated',t);
  execute format('create policy deny_direct_stage_qc on private.%I as restrictive for all to anon,authenticated using(false) with check(false)',t);
 end loop;
end$migration$;

-- Signed ordered early-QC flow is part of the same stage generation boundary.
create trigger stage_qc_guidance_before_change before insert or update or delete on private.project_stage_guidance
 for each row execute function private.project_stage_lifecycle_changed('direct','stage');

create function private.project_stage_qc_media_lock()
returns trigger language plpgsql security definer set search_path='' as $$
declare row record;prior jsonb;following jsonb;
begin
 prior=case when tg_op='INSERT' then null else to_jsonb(old) end;
 following=case when tg_op='DELETE' then null else to_jsonb(new) end;
 for row in select distinct (v->>'organization_id')::uuid org,(v->>'project_id')::uuid project
  from jsonb_array_elements(jsonb_build_array(prior,following)) v where v<>'null'::jsonb order by 1,2 loop
  perform 1 from public.projects where organization_id=row.org and id=row.project for update;
  if found and tg_op<>'INSERT' and prior is distinct from following then
   insert into private.project_stage_lifecycle_changes(organization_id,project_id,stage_id) values(row.org,row.project,null);
  end if;
 end loop;
 if tg_op='UPDATE' and (new.mime,new.bytes,new.r2_key,new.r2_byte_size,new.r2_sha256)
  is distinct from (old.mime,old.bytes,old.r2_key,old.r2_byte_size,old.r2_sha256)
  and exists(select 1 from private.construction_stage_qc_item_reviews r
   where r.organization_id=old.organization_id and r.project_id=old.project_id and r.photo_id=old.id)
 then raise exception 'Recorded QC evidence content is immutable' using errcode='23514';end if;
 if tg_op='DELETE' then return old;end if;
 return new;
end$$;
create function private.project_stage_qc_media_changed()
returns trigger language plpgsql security definer set search_path='' as $$
declare size integer;digest text;
begin
 size=case when new.r2_key is null then octet_length(new.bytes) else new.r2_byte_size end;
 digest=case when new.r2_key is null then encode(extensions.digest(new.bytes,'sha256'),'hex') else new.r2_sha256 end;
 if tg_op='INSERT' then
  insert into private.project_stage_qc_media_sources(organization_id,project_id,media_id,byte_size,sha256)
   values(new.organization_id,new.project_id,new.id,size,digest);
 elsif to_jsonb(new) is distinct from to_jsonb(old) then
  update private.project_stage_qc_media_sources set version=version+1,byte_size=size,sha256=digest
   where organization_id=new.organization_id and project_id=new.project_id and media_id=new.id;
  if not found then raise exception 'QC evidence generation is unavailable' using errcode='40001';end if;
 end if;
 return new;
end$$;
-- Acquire the canonical table's DDL lock before taking the backfill snapshot.
create trigger stage_qc_media_before_change before insert or update or delete on private.site_media
 for each row execute function private.project_stage_qc_media_lock();
create trigger stage_qc_media_generation after insert or update on private.site_media
 for each row execute function private.project_stage_qc_media_changed();
insert into private.project_stage_qc_media_sources(organization_id,project_id,media_id,byte_size,sha256)
 select organization_id,project_id,id,
  case when r2_key is null then octet_length(bytes) else r2_byte_size end,
  case when r2_key is null then encode(extensions.digest(bytes,'sha256'),'hex') else r2_sha256 end
 from private.site_media;

create function private.project_stage_qc_scope(p_org uuid,p_project uuid)
returns void language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or p_org is null or p_project is null
  or not coalesce(private.construction_project_access(p_org,p_project),false)
 then raise exception 'Project on-site QC unavailable' using errcode='42501';end if;
end$$;
create function private.project_stage_qc_reviewer(p_org uuid,p_project uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(private.site_all_rounder(p_org),false) or exists(
  select 1 from private.construction_project_roles r where r.organization_id=p_org and r.project_id=p_project
   and r.user_id=auth.uid() and r.active and r.role='quality_inspector')
$$;
create function private.project_stage_qc_upload_allowed(p_org uuid,p_project uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select private.project_stage_qc_reviewer(p_org,p_project)
  and coalesce(private.site_allowed(p_org,p_project,array['manager','site_engineer','quality_inspector']),false)
  and exists(select 1 from private.site_state where organization_id=p_org and project_id=p_project and stage='execution')
  and (private.site_role(p_org,p_project) is distinct from 'watchman' or private.site_is_manager(p_org,p_project))
$$;
create function private.project_stage_qc_order_ready(p_org uuid,p_project uuid,p_stage uuid,p_index integer)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.construction_stage_execution e
 join private.construction_project_stages s on s.organization_id=e.organization_id and s.project_id=e.project_id and s.id=e.stage_id
 where e.organization_id=p_org and e.project_id=p_project and e.stage_id=p_stage
 and (e.status='ready_for_qc' or (e.status='in_progress' and exists(
  select 1 from private.project_stage_guidance g
  cross join lateral jsonb_array_elements(g.flow) with ordinality step(value,position)
  where g.organization_id=p_org and g.project_id=p_project and g.stage_id=p_stage
   and step.value->>'kind'='qc' and (step.value->>'index')::integer=p_index
   and not exists(select 1 from jsonb_array_elements(g.flow) with ordinality prior(value,position)
    where prior.position<step.position and not(case
     when prior.value->>'kind'='work' then exists(select 1 from private.project_stage_activity_progress w
      where w.organization_id=p_org and w.project_id=p_project and w.stage_id=p_stage
       and w.activity_index=(prior.value->>'index')::integer and w.status='completed')
     when prior.value->>'kind' in ('check','test') then exists(select 1 from private.construction_stage_record_links l
      join private.site_checks c on c.id=l.check_id and c.organization_id=l.organization_id and c.project_id=l.project_id
      where l.organization_id=p_org and l.project_id=p_project and l.stage_id=p_stage and l.record_kind='check'
       and lower(trim(c.title))=lower(trim(s.inspection_topics->>(prior.value->>'index')::integer)) and c.status='passed')
     when prior.value->>'kind'='qc' then coalesce((select r.decision='passed'
      from private.construction_stage_qc_item_reviews r where r.organization_id=p_org and r.project_id=p_project
       and r.stage_id=p_stage and r.check_index=(prior.value->>'index')::integer order by r.reviewed_at desc,r.id desc limit 1),false)
     when prior.value->>'kind' in ('payment','material') then true else false end))
 ))))
$$;
create function private.project_stage_qc_source(p_org uuid,p_project uuid,p_stage uuid,p_index integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare stage private.construction_project_stages;field private.site_checks;status text;context text;revision bigint;
 decisions jsonb='[]';blockers jsonb='[]';
begin
 select * into stage from private.construction_project_stages where organization_id=p_org and project_id=p_project and id=p_stage;
 if not found or p_index<0 or p_index>=jsonb_array_length(stage.inspection_topics) or p_index>999 then return null;end if;
 select e.status into status from private.construction_stage_execution e where organization_id=p_org and project_id=p_project and stage_id=p_stage;
 if status is null or status not in ('in_progress','ready_for_qc')
  or private.construction_stage_current(p_org,p_project,p_stage) then return null;end if;
 select c.* into field from private.site_checks c join private.construction_stage_record_links l
  on l.organization_id=c.organization_id and l.project_id=c.project_id and l.check_id=c.id
  and l.stage_id=p_stage and l.record_kind='check'
 where c.organization_id=p_org and c.project_id=p_project and lower(trim(c.title))=lower(trim(stage.inspection_topics->>p_index))
 order by c.created_at desc,c.id desc limit 1;
 if not found then return null;end if;
 context=private.project_stage_lifecycle_context(p_org,p_project,p_stage);
 revision=private.project_stage_lifecycle_version(p_org,p_project,p_stage);
 if context is null or revision>2147483647 then return null;end if;
 if revision>2147483640 then blockers=blockers||'"The current stage revision cannot accept another QC command."'::jsonb;
 elsif not private.project_stage_qc_order_ready(p_org,p_project,p_stage,p_index) then
  blockers=blockers||'"Complete preceding field work and ordered QC steps before this inspection."'::jsonb;
 else
  decisions='["failed"]'::jsonb;
  if field.status='passed' and (field.checked_by is distinct from auth.uid() or private.site_all_rounder(p_org)) then
   decisions='["passed","failed"]'::jsonb;
  elsif field.status<>'passed' then blockers=blockers||'"The field check must pass after correction before QC approval."'::jsonb;
  else blockers=blockers||'"Only the owner or an admin may QC-approve their own field check."'::jsonb;end if;
 end if;
 return jsonb_build_object('stageId',stage.id,'stageTitle',stage.title,'index',p_index,'title',stage.inspection_topics->>p_index,
  'fieldCheckId',field.id,'fieldStatus',field.status,'fieldActor',field.checked_by,'context',context,'version',revision,
  'status',status,'decisions',decisions,'blockers',blockers);
end$$;
create function private.project_stage_qc_photo(p_org uuid,p_project uuid,p_media uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('mediaId',m.id,'generation',s.generation,'version',s.version,'filename',m.filename,
  'mime',m.mime,'byteSize',s.byte_size,'sha256',s.sha256)
 from private.site_media m join private.project_stage_qc_media_sources s
  on s.organization_id=m.organization_id and s.project_id=m.project_id and s.media_id=m.id
 where m.organization_id=p_org and m.project_id=p_project and m.id=p_media
  and m.mime in ('image/jpeg','image/png','image/webp') and s.byte_size between 1 and 8388608
  and s.sha256~'^[0-9a-f]{64}$' and s.version<=2147483646
$$;

create function private.project_stage_qc_photo_proven(p_org uuid,p_project uuid,p_media uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.site_media m
  where m.organization_id=p_org and m.project_id=p_project and m.id=p_media
  and (m.r2_key is null or exists(select 1 from private.project_stage_qc_verified_photos v
   join private.project_stage_qc_media_sources s on s.organization_id=v.organization_id and s.project_id=v.project_id and s.media_id=v.media_id
   where v.organization_id=p_org and v.project_id=p_project and v.media_id=p_media
    and v.generation=s.generation and v.version=s.version
    and v.descriptor=private.project_stage_qc_photo(p_org,p_project,p_media))))
$$;
-- Authenticated evidence reads use the canonical media privacy boundary. The
-- returned identity is read-only; no trust marker is created by this lookup.
create function public.construction_stage_qc_photo_context(p_org uuid,p_project uuid,p_media uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare photo jsonb;key text;
begin
 perform private.project_stage_qc_scope(p_org,p_project);
 perform public.project_site_media_get(p_org,p_project,p_media);
 photo=private.project_stage_qc_photo(p_org,p_project,p_media);
 select r2_key into key from private.site_media where organization_id=p_org and project_id=p_project and id=p_media;
 if photo is null then raise exception 'Current project inspection photo unavailable' using errcode='42501';end if;
 return jsonb_build_object('photo',photo,'r2_key',key);
end$$;
-- Only the server's existing service credential can attest fetched object
-- bytes. Human session RPCs cannot promote metadata-only R2 rows into evidence.
create function public.construction_stage_qc_photo_verified(
 p_org uuid,p_project uuid,p_actor uuid,p_media uuid,p_generation uuid,p_version integer,p_descriptor jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare photo jsonb;key text;
begin
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found or p_actor is null or p_media is null or p_generation is null or p_version is null then
  raise exception 'Exact verified project photo identity required' using errcode='22023';end if;
 photo=private.project_stage_qc_photo(p_org,p_project,p_media);
 select r2_key into key from private.site_media where organization_id=p_org and project_id=p_project and id=p_media for share;
 if key is null or photo is null or photo is distinct from p_descriptor
  or photo->>'generation' is distinct from p_generation::text or photo->>'version' is distinct from p_version::text then
  raise exception 'The verified project photo identity changed' using errcode='40001';end if;
 insert into private.project_stage_qc_verified_photos(organization_id,project_id,media_id,generation,version,descriptor,actor_id)
  values(p_org,p_project,p_media,p_generation,p_version,p_descriptor,p_actor) on conflict do nothing;
 if not private.project_stage_qc_photo_proven(p_org,p_project,p_media) then
  raise exception 'The exact original photo verification could not be confirmed' using errcode='40001';end if;
 return jsonb_build_object('verified',true,'organization_id',p_org,'project_id',p_project,'actor_id',p_actor,'photo',photo);
end$$;

create function public.construction_stage_qc_context(p_org uuid,p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare stages jsonb;visible_media jsonb;item jsonb;source jsonb;photo jsonb;row record;
 sources jsonb='[]';photos jsonb='[]';can_submit boolean;can_upload boolean;
begin
 perform private.project_stage_qc_scope(p_org,p_project);
 can_submit=private.project_stage_qc_reviewer(p_org,p_project);
 can_upload=can_submit and private.project_stage_qc_upload_allowed(p_org,p_project);
 if can_submit then
  stages=public.construction_project_read(p_org,p_project)->'stages';
  if jsonb_typeof(stages) is distinct from 'array' then
   return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,
    'can_upload',false,'sources','[]'::jsonb,'photos','[]'::jsonb,'reason','Current QC stage visibility could not be confirmed.');end if;
  for row in select s.id,jsonb_array_length(s.inspection_topics) n from private.construction_project_stages s
   where s.organization_id=p_org and s.project_id=p_project
    and exists(select 1 from jsonb_array_elements(stages) x where (x->>'id')::uuid=s.id) order by s.id loop
   for i in 0..least(row.n-1,999) loop
    source=private.project_stage_qc_source(p_org,p_project,row.id,i);
    if source is not null then sources=sources||jsonb_build_array(source);end if;
   end loop;
  end loop;
  begin visible_media=public.project_site_read(p_org,p_project)->'media';
  exception when insufficient_privilege then visible_media='[]'::jsonb;end;
  if jsonb_typeof(visible_media) is distinct from 'array' then visible_media='[]'::jsonb;end if;
  for row in select m.id from private.site_media m where m.organization_id=p_org and m.project_id=p_project
   and m.mime in ('image/jpeg','image/png','image/webp')
   and exists(select 1 from jsonb_array_elements(visible_media) x where (x->>'id')::uuid=m.id) order by m.id loop
   photo=private.project_stage_qc_photo(p_org,p_project,row.id);
   if photo is null then
    return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,
     'can_upload',false,'sources','[]'::jsonb,'photos','[]'::jsonb,'reason','Current inspection photo identity could not be confirmed.');end if;
   photos=photos||jsonb_build_array(photo);
  end loop;
 end if;
 if jsonb_array_length(sources)>2000 or jsonb_array_length(photos)>1500 then
  return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,
   'can_upload',false,'sources','[]'::jsonb,'photos','[]'::jsonb,'reason','The complete QC source inventory is too large to confirm.');end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',true,'can_submit',can_submit,
  'can_upload',can_upload,'sources',sources,'photos',photos,'reason',null);
end$$;

create function private.project_stage_qc_input(p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare photo jsonb;uuid_pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
 context_pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{32}$';
begin
 if p_project is null or p_submission is null or jsonb_typeof(p_target) is distinct from 'object'
  or jsonb_typeof(p_values) is distinct from 'object' or octet_length(p_target::text)>12000 or octet_length(p_values::text)>18000
  or not (p_target ?& array['stageId','stageTitle','index','title','fieldCheckId','fieldStatus','fieldActor','context','version','status'])
  or p_target-array['stageId','stageTitle','index','title','fieldCheckId','fieldStatus','fieldActor','context','version','status']<>'{}'::jsonb
  or not (p_values ?& array['decision','notes','onsite','photo']) or p_values-array['decision','notes','onsite','photo']<>'{}'::jsonb
 then raise exception 'Invalid exact QC source or finding' using errcode='22023';end if;
 if exists(select 1 from jsonb_each(p_target) x where x.key not in ('index','version','fieldActor') and jsonb_typeof(x.value)<>'string')
  or jsonb_typeof(p_target->'fieldActor') not in ('string','null')
  or ((p_target->>'fieldActor') is not null and (p_target->>'fieldActor')!~uuid_pattern)
  or jsonb_typeof(p_target->'index')<>'number' or (p_target->>'index')!~'^(0|[1-9][0-9]{0,2})$'
  or jsonb_typeof(p_target->'version')<>'number' or (p_target->>'version')!~'^(0|[1-9][0-9]{0,9})$'
  or (p_target->>'version')::bigint>2147483640
  or (p_target->>'stageId')!~uuid_pattern or (p_target->>'fieldCheckId')!~uuid_pattern
  or (p_target->>'context')!~context_pattern
  or length(trim(p_target->>'stageTitle')) not between 3 and 180 or length(trim(p_target->>'title')) not between 3 and 200
  or (p_target->>'fieldStatus') not in ('pending','passed','failed','recheck')
  or (p_target->>'status') not in ('in_progress','ready_for_qc')
  or jsonb_typeof(p_values->'decision')<>'string' or (p_values->>'decision') not in ('passed','failed')
  or jsonb_typeof(p_values->'notes')<>'string' or length(p_values->>'notes')>2000
  or (p_values->>'notes')<>trim(p_values->>'notes') or p_values->'onsite'<>'true'::jsonb
  or ((p_values->>'decision')='passed' and (p_target->>'fieldStatus')<>'passed')
 then raise exception 'Check the original stage item, on-site confirmation and finding' using errcode='22023';end if;
 photo=p_values->'photo';
 if jsonb_typeof(photo) is distinct from 'object' or (photo->>'kind') not in ('existing','upload')
  or not (photo ?& array['kind','filename','mime','byteSize','sha256'])
  or exists(select 1 from jsonb_each(photo) x where x.key not in ('byteSize','version') and jsonb_typeof(x.value)<>'string')
  or jsonb_typeof(photo->'byteSize')<>'number' or (photo->>'byteSize')!~'^[1-9][0-9]{0,6}$'
  or (photo->>'byteSize')::integer>8388608 or (photo->>'sha256')!~'^[0-9a-f]{64}$'
  or (photo->>'mime') not in ('image/jpeg','image/png','image/webp')
  or length(photo->>'filename') not between 1 and 180 or (photo->>'filename')~'[[:cntrl:]]'
  or position('/' in photo->>'filename')>0 or position(chr(92) in photo->>'filename')>0
 then raise exception 'Select exact project photo evidence' using errcode='22023';end if;
 if photo->>'kind'='existing' then
  if not(photo ?& array['mediaId','generation','version'])
   or photo-array['kind','mediaId','generation','version','filename','mime','byteSize','sha256']<>'{}'::jsonb
   or (photo->>'mediaId')!~uuid_pattern or (photo->>'generation')!~uuid_pattern
   or jsonb_typeof(photo->'version')<>'number' or (photo->>'version')!~'^(0|[1-9][0-9]{0,9})$'
   or (photo->>'version')::bigint>2147483646
  then raise exception 'Invalid existing inspection photo identity' using errcode='22023';end if;
 elsif photo-array['kind','filename','mime','byteSize','sha256']<>'{}'::jsonb
  or length(photo->>'filename')>150 or length(trim(photo->>'filename'))=0 or (photo->>'filename')!~'^[A-Za-z0-9_. -]+$'
 then raise exception 'Invalid native inspection photo descriptor' using errcode='22023';end if;
 return jsonb_build_object('projectId',p_project,'target',p_target,'values',p_values,'submissionId',p_submission);
end$$;
create function private.project_stage_qc_current(p_org uuid,p_project uuid,p_target jsonb,p_values jsonb)
returns void language plpgsql stable security definer set search_path='' as $$
declare current_context jsonb;source jsonb;
begin
 perform private.project_stage_qc_scope(p_org,p_project);
 if not private.project_stage_qc_reviewer(p_org,p_project) then
  raise exception 'Current project QC assignment is required' using errcode='42501';end if;
 current_context=public.construction_stage_qc_context(p_org,p_project);
 if current_context->'complete'<>'true'::jsonb or current_context->'can_submit'<>'true'::jsonb then
  raise exception 'Current QC sources could not be confirmed' using errcode='40001';end if;
 select x into source from jsonb_array_elements(current_context->'sources') x
  where (x-array['decisions','blockers'])=p_target;
 if source is null or not(source->'decisions' ? (p_values->>'decision')) then
  raise exception 'Field check, inspection order or stage scope changed. Review the current source.' using errcode='40001';end if;
 if p_values->'photo'->>'kind'='upload' then
  if current_context->'can_upload'<>'true'::jsonb then raise exception 'Current inspection upload permission is required' using errcode='42501';end if;
 elsif not exists(select 1 from jsonb_array_elements(current_context->'photos') x where x=((p_values->'photo')-'kind')) then
  raise exception 'The selected project photo changed or is no longer available' using errcode='40001';end if;
end$$;
create function private.project_stage_qc_upload_immutable()
returns trigger language plpgsql security definer set search_path='' as $$
begin raise exception 'The original inspection upload binding is immutable' using errcode='40001';end$$;
create trigger stage_qc_upload_immutable before update on private.project_stage_qc_uploads
 for each row execute function private.project_stage_qc_upload_immutable();
create trigger stage_qc_verified_upload_immutable before update on private.project_stage_qc_verified_uploads
 for each row execute function private.project_stage_qc_upload_immutable();
create trigger stage_qc_verified_photo_immutable before update on private.project_stage_qc_verified_photos
 for each row execute function private.project_stage_qc_upload_immutable();
create function private.project_stage_qc_receipt_complete_once()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.receipt is not null or new.organization_id<>old.organization_id or new.actor_id<>old.actor_id
  or new.submission_id<>old.submission_id or new.project_id<>old.project_id or new.request<>old.request
  or new.created_at<>old.created_at or new.receipt is null or new.photo_id is null or new.review_id is null or new.completed_at is null
 then raise exception 'The original QC receipt is immutable' using errcode='40001';end if;
 return new;
end$$;
create trigger stage_qc_receipt_complete_once before update on private.project_stage_qc_receipts
 for each row execute function private.project_stage_qc_receipt_complete_once();

create function public.construction_stage_qc_receipt_read(
 p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare wanted jsonb;stored private.project_stage_qc_receipts;
begin
 perform private.project_stage_qc_scope(p_org,p_project);
 wanted=private.project_stage_qc_input(p_project,p_target,p_values,p_submission);
 select * into stored from private.project_stage_qc_receipts where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id<>p_project or stored.request<>wanted then
  raise exception 'This submission belongs to a different on-site inspection' using errcode='40001';end if;
 return stored.receipt;
end$$;

-- Preparation reserves one immutable object ID for one exact actor/submission.
-- It creates no media or finding and cannot be reached by receipt-only lookup.
create function public.construction_stage_qc_upload_prepare(
 p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid,p_storage text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare wanted jsonb;original jsonb;stored private.project_stage_qc_uploads;actor uuid=auth.uid();
begin
 perform private.project_stage_qc_scope(p_org,p_project);
 wanted=private.project_stage_qc_input(p_project,p_target,p_values,p_submission);
 if p_values->'photo'->>'kind'<>'upload' or p_storage not in ('postgres','r2') or p_storage is null then
  raise exception 'Upload preparation requires one exact native inspection file' using errcode='22023';end if;
 original=public.construction_stage_qc_receipt_read(p_org,p_project,p_target,p_values,p_submission);
 if original is not null then return jsonb_build_object('receipt',original);end if;
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found then raise exception 'Project on-site QC unavailable' using errcode='42501';end if;
 original=public.construction_stage_qc_receipt_read(p_org,p_project,p_target,p_values,p_submission);
 if original is not null then return jsonb_build_object('receipt',original);end if;
 perform private.project_stage_qc_current(p_org,p_project,p_target,p_values);
 insert into private.project_stage_qc_uploads(organization_id,actor_id,submission_id,project_id,request,storage)
  values(p_org,actor,p_submission,p_project,wanted,p_storage) on conflict do nothing;
 select * into strict stored from private.project_stage_qc_uploads where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 if stored.project_id<>p_project or stored.request<>wanted then
  raise exception 'This upload is bound to another original inspection' using errcode='40001';end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'submission_id',p_submission,
  'target',p_target,'values',p_values,'upload_id',stored.upload_id,'storage',stored.storage);
end$$;

-- Only the server verifier role can attest a successfully verified R2 PUT/HEAD.
-- An authenticated browser/native caller cannot manufacture this state with a
-- preparation UUID. The final writer still rechecks the human actor's source.
create function public.construction_stage_qc_upload_verified(
 p_org uuid,p_project uuid,p_actor uuid,p_submission uuid,p_upload uuid,p_descriptor jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prepared private.project_stage_qc_uploads;verified private.project_stage_qc_verified_uploads;
begin
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found or p_actor is null or p_submission is null or p_upload is null or p_descriptor is null then
  raise exception 'Exact verified inspection upload required' using errcode='22023';end if;
 select * into prepared from private.project_stage_qc_uploads where organization_id=p_org and actor_id=p_actor and submission_id=p_submission;
 if not found or prepared.project_id<>p_project or prepared.upload_id<>p_upload or prepared.storage<>'r2'
  or prepared.request->'values'->'photo' is distinct from p_descriptor then
  raise exception 'Inspection verification does not match the immutable original upload' using errcode='40001';end if;
 insert into private.project_stage_qc_verified_uploads(organization_id,actor_id,submission_id,project_id,upload_id,descriptor)
  values(p_org,p_actor,p_submission,p_project,p_upload,p_descriptor) on conflict do nothing;
 select * into strict verified from private.project_stage_qc_verified_uploads where organization_id=p_org and actor_id=p_actor and submission_id=p_submission;
 if verified.project_id<>p_project or verified.upload_id<>p_upload or verified.descriptor<>p_descriptor then
  raise exception 'The original upload verification is immutable' using errcode='40001';end if;
 return jsonb_build_object('verified',true,'organization_id',p_org,'project_id',p_project,'actor_id',p_actor,
  'submission_id',p_submission,'upload_id',p_upload,'descriptor',p_descriptor);
end$$;

create function public.construction_stage_qc_commit(
 p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid,p_upload jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare wanted jsonb;actor uuid=auth.uid();stored private.project_stage_qc_receipts;prepared private.project_stage_qc_uploads;
 photo jsonb=p_values->'photo';photo_id uuid;review_id uuid;result jsonb;v_receipt jsonb;
 review private.construction_stage_qc_item_reviews;bytes bytea;key text;mime text;
begin
 perform private.project_stage_qc_scope(p_org,p_project);
 wanted=private.project_stage_qc_input(p_project,p_target,p_values,p_submission);
 select * into stored from private.project_stage_qc_receipts where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 if found then
  if stored.project_id<>p_project or stored.request<>wanted then
   raise exception 'This submission belongs to a different on-site inspection' using errcode='40001';end if;
  if stored.receipt is not null then return stored.receipt;end if;
 end if;
 -- Lock BEFORE the new receipt's project foreign-key KEY SHARE check. Distinct
 -- submissions must not deadlock while both upgrade an FK lock to FOR UPDATE.
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found then raise exception 'Project on-site QC unavailable' using errcode='42501';end if;
 insert into private.project_stage_qc_receipts(organization_id,actor_id,submission_id,project_id,request)
  values(p_org,actor,p_submission,p_project,wanted) on conflict do nothing;
 select * into strict stored from private.project_stage_qc_receipts where organization_id=p_org and actor_id=actor and submission_id=p_submission for update;
 if stored.project_id<>p_project or stored.request<>wanted then
  raise exception 'This submission belongs to a different on-site inspection' using errcode='40001';end if;
 if stored.receipt is not null then return stored.receipt;end if;
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found then raise exception 'Project on-site QC unavailable' using errcode='42501';end if;
 perform private.project_stage_qc_current(p_org,p_project,p_target,p_values);
 if photo->>'kind'='existing' then
  if p_upload is not null then raise exception 'Existing photo inspection cannot attach new bytes' using errcode='22023';end if;
  photo_id=(photo->>'mediaId')::uuid;
  perform 1 from private.site_media where organization_id=p_org and project_id=p_project and id=photo_id for share;
  if not found or private.project_stage_qc_photo(p_org,p_project,photo_id) is distinct from (photo-'kind') then
   raise exception 'The original inspection evidence changed' using errcode='40001';end if;
 else
  select * into prepared from private.project_stage_qc_uploads where organization_id=p_org and actor_id=actor and submission_id=p_submission;
  if not found or prepared.project_id<>p_project or prepared.request<>wanted then
   raise exception 'Prepare the original inspection upload before delivery' using errcode='40001';end if;
  if jsonb_typeof(p_upload) is distinct from 'object' or p_upload->>'uploadId' is distinct from prepared.upload_id::text
   or p_upload->>'storage' is distinct from prepared.storage
  then raise exception 'Inspection upload binding does not match' using errcode='22023';end if;
  mime=photo->>'mime';
  if prepared.storage='postgres' then
   if not(p_upload ?& array['storage','uploadId','base64']) or p_upload-array['storage','uploadId','base64']<>'{}'::jsonb
    or jsonb_typeof(p_upload->'base64')<>'string' or length(p_upload->>'base64')>11184812
   then raise exception 'Invalid inspection file bytes' using errcode='22023';end if;
   bytes=decode(p_upload->>'base64','base64');
   if octet_length(bytes)<>(photo->>'byteSize')::integer
    or encode(extensions.digest(bytes,'sha256'),'hex')<>(photo->>'sha256')
    or (mime='image/webp' and (octet_length(bytes)<12 or substring(bytes from 9 for 4)<>convert_to('WEBP','UTF8')))
   then raise exception 'Inspection file does not match its original descriptor' using errcode='22023';end if;
   photo_id=public.project_site_media_put(p_org,p_project,'inspection',photo->>'filename',mime,p_upload->>'base64','On-site QC '||(p_values->>'decision')||' inspection');
  else
   if not(p_upload ?& array['storage','uploadId']) or p_upload-array['storage','uploadId']<>'{}'::jsonb then
    raise exception 'Invalid retained R2 upload binding' using errcode='22023';end if;
   if not exists(select 1 from private.project_stage_qc_verified_uploads v where v.organization_id=p_org and v.project_id=p_project
    and v.actor_id=actor and v.submission_id=p_submission and v.upload_id=prepared.upload_id and v.descriptor=photo) then
    raise exception 'Server-verified inspection upload is required before QC registration' using errcode='42501';end if;
   key='site/'||p_org::text||'/'||p_project::text||'/'||prepared.upload_id::text;
   photo_id=public.project_site_media_put_r2(p_org,p_project,'inspection',photo->>'filename',mime,
    'On-site QC '||(p_values->>'decision')||' inspection',key,(photo->>'byteSize')::integer,photo->>'sha256');
   insert into private.project_stage_qc_verified_photos(organization_id,project_id,media_id,generation,version,descriptor,actor_id)
    select p_org,p_project,photo_id,s.generation,s.version,private.project_stage_qc_photo(p_org,p_project,photo_id),actor
    from private.project_stage_qc_media_sources s where s.organization_id=p_org and s.project_id=p_project and s.media_id=photo_id;
   if not found then raise exception 'Verified upload registration identity unavailable' using errcode='40001';end if;
  end if;
 end if;
 result=public.construction_stage_qc_item_command(p_org,p_project,(p_target->>'stageId')::uuid,(p_target->>'index')::integer,
  p_values->>'decision',p_values->>'notes',photo_id,true);
 if result is null or result->'saved'<>'true'::jsonb or result->>'decision' is distinct from p_values->>'decision'
  or result->'rework_required' is distinct from to_jsonb(p_values->>'decision'='failed')
 then raise exception 'Canonical QC result could not be confirmed' using errcode='40001';end if;
 review_id=(result->>'review_id')::uuid;
 select * into review from private.construction_stage_qc_item_reviews where id=review_id;
 if not found or review.organization_id<>p_org or review.project_id<>p_project or review.stage_id<>(p_target->>'stageId')::uuid
  or review.check_index<>(p_target->>'index')::integer or review.check_title<>(p_target->>'title')
  or review.decision<>(p_values->>'decision') or review.notes<>(p_values->>'notes')
  or review.photo_id<>photo_id or review.reviewed_by<>actor or not review.onsite_confirmed
  or private.project_stage_lifecycle_version(p_org,p_project,review.stage_id)>2147483647
 then raise exception 'The exact original QC finding could not be confirmed' using errcode='40001';end if;
 v_receipt=jsonb_build_object('organization_id',p_org,'project_id',p_project,'stage_id',review.stage_id,'index',review.check_index,
  'submission_id',p_submission,'review_id',review.id,'photo_id',photo_id,'target',p_target,'values',p_values,'rework_required',review.decision='failed');
 update private.project_stage_qc_receipts r set review_id=review.id,photo_id=review.photo_id,receipt=v_receipt,completed_at=now()
  where r.organization_id=p_org and r.actor_id=actor and r.submission_id=p_submission;
 return v_receipt;
end$$;

-- A not-yet-passed field check can legitimately receive a failed QC finding.
-- A missing field performer is not self-review; keep the exact existing role,
-- approval, onsite, ordering and certification guards while avoiding a NULL
-- insertion into the canonical non-null self_review evidence column.
do $migration$
declare definition text;needle text:='p_photo,v_actor,true,(v_check.checked_by=v_actor))';
begin
 definition=pg_get_functiondef('public.construction_stage_qc_item_command(uuid,uuid,uuid,integer,text,text,uuid,boolean)'::regprocedure);
 if position(needle in definition)=0 then raise exception 'Unexpected canonical QC self-review expression';end if;
 definition=replace(definition,needle,'p_photo,v_actor,true,coalesce(v_check.checked_by=v_actor,false))');
 needle=' insert into private.construction_stage_qc_item_reviews(';
 if position(needle in definition)=0 then raise exception 'Unexpected canonical QC photo boundary';end if;
 execute replace(definition,needle,$proof$
 if not private.project_stage_qc_photo_proven(p_org,p_project,p_photo) then
  raise exception 'Server-verified inspection photo bytes are required before QC' using errcode='42501';
 end if;
 insert into private.construction_stage_qc_item_reviews($proof$);
end$migration$;

-- The supported discard writer must lock project before touching the photo,
-- just like registration and QC, rather than relying on a detectable deadlock.
do $migration$
declare definition text;needle text:=E'  BEGIN\n    DELETE FROM private.site_media';
begin
 definition=pg_get_functiondef('public.project_site_media_discard(uuid,uuid,uuid)'::regprocedure);
 if position(needle in definition)=0 then raise exception 'Unexpected canonical project media discard';end if;
 execute replace(definition,needle,$lock$
  PERFORM 1 FROM public.projects WHERE organization_id=p_org AND id=p_project FOR UPDATE;
  IF NOT FOUND OR NOT private.site_access(p_org,p_project) THEN
    RAISE EXCEPTION 'Project unavailable' USING errcode='42501';
  END IF;
  BEGIN
    DELETE FROM private.site_media$lock$);
end$migration$;

-- Keep new tenant descendants visible to the existing guarded owner reset.
do $migration$
declare entries text;targets regclass[];
begin
 targets=private.test_reset_targets()||array['private.project_stage_qc_media_sources'::regclass,
  'private.project_stage_qc_uploads'::regclass,'private.project_stage_qc_receipts'::regclass,
  'private.project_stage_qc_verified_uploads'::regclass,'private.project_stage_qc_verified_photos'::regclass];
 select string_agg(pg_catalog.quote_literal(pg_catalog.format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord)
 into entries from unnest(targets) with ordinality t(target,ord)
 join pg_catalog.pg_class c on c.oid=t.target join pg_catalog.pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path=''
  as $function$ select array[%s]::regclass[] $function$$def$,entries);
end$migration$;

-- The earlier lifecycle/supplier/gate wrappers use the same project FK. Preserve
-- their canonical writers/receipt matching and add the project-first boundary
-- before a fresh receipt, with a read-only exact accepted-receipt fast path.
do $migration$
declare row record;definition text;needle text;prefix text;
begin
 for row in select * from (values
  ('public.construction_stage_execution_commit(uuid,uuid,uuid,text,text,integer,text,text,uuid)','project_stage_lifecycle_receipts'),
  ('public.project_marketplace_request_commit(uuid,uuid,jsonb,jsonb,uuid)','project_marketplace_request_receipts'),
  ('public.project_site_gate_commit(uuid,uuid,text,text,text,uuid)','project_site_gate_receipts')
 ) x(signature,table_name) loop
  definition=pg_get_functiondef(row.signature::regprocedure);
  needle=' insert into private.'||row.table_name||'(';
  if position(needle in definition)=0 then raise exception 'Unexpected retained command receipt writer %',row.signature;end if;
  prefix=format($lock$
 select * into stored from private.%I where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 if found then
  if stored.project_id<>p_project or stored.request<>wanted then
   raise exception 'This submission belongs to a different original command' using errcode='40001';end if;
  if stored.receipt is not null then return stored.receipt;end if;
 end if;
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found then raise exception 'Project command unavailable' using errcode='42501';end if;
$lock$,row.table_name);
  execute replace(definition,needle,prefix||needle);
 end loop;
end$migration$;

-- The older date-planning wrapper has the same fresh-FK upgrade hazard,
-- with its original variable names and exact request matching retained.
do $migration$
declare definition text;needle text:=' insert into private.project_stage_item_schedule_receipts(';
begin
 definition=pg_get_functiondef('public.project_stage_item_schedule_commit(uuid,uuid,uuid,text,integer,text,date,date,text,integer,uuid)'::regprocedure);
 if position(needle in definition)=0 then raise exception 'Unexpected retained planning receipt writer';end if;
 execute replace(definition,needle,$lock$
 select * into v_row from private.project_stage_item_schedule_receipts
  where organization_id=p_org and actor_id=v_actor and submission_id=p_submission;
 if found then
  if v_row.project_id is distinct from p_project or v_row.request is distinct from v_request then
   raise exception 'Planning submission already belongs to another request' using errcode='40001';end if;
  if v_row.receipt is not null then return v_row.receipt;end if;
 end if;
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found then raise exception 'Project planning receipt unavailable' using errcode='42501';end if;
 insert into private.project_stage_item_schedule_receipts($lock$);
end$migration$;

revoke all on function private.project_stage_qc_media_lock(),private.project_stage_qc_media_changed(),
 private.project_stage_qc_scope(uuid,uuid),private.project_stage_qc_reviewer(uuid,uuid),
 private.project_stage_qc_upload_allowed(uuid,uuid),private.project_stage_qc_order_ready(uuid,uuid,uuid,integer),
 private.project_stage_qc_source(uuid,uuid,uuid,integer),private.project_stage_qc_photo(uuid,uuid,uuid),
 private.project_stage_qc_photo_proven(uuid,uuid,uuid),
 private.project_stage_qc_input(uuid,jsonb,jsonb,uuid),private.project_stage_qc_current(uuid,uuid,jsonb,jsonb),
 private.project_stage_qc_upload_immutable(),private.project_stage_qc_receipt_complete_once() from public,anon,authenticated;
revoke all on function public.construction_stage_qc_context(uuid,uuid),
 public.construction_stage_qc_photo_context(uuid,uuid,uuid),
 public.construction_stage_qc_upload_prepare(uuid,uuid,jsonb,jsonb,uuid,text),
 public.construction_stage_qc_commit(uuid,uuid,jsonb,jsonb,uuid,jsonb),
 public.construction_stage_qc_receipt_read(uuid,uuid,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.construction_stage_qc_context(uuid,uuid),
 public.construction_stage_qc_photo_context(uuid,uuid,uuid),
 public.construction_stage_qc_upload_prepare(uuid,uuid,jsonb,jsonb,uuid,text),
 public.construction_stage_qc_commit(uuid,uuid,jsonb,jsonb,uuid,jsonb),
 public.construction_stage_qc_receipt_read(uuid,uuid,jsonb,jsonb,uuid) to authenticated;
revoke all on function public.construction_stage_qc_upload_verified(uuid,uuid,uuid,uuid,uuid,jsonb),
 public.construction_stage_qc_photo_verified(uuid,uuid,uuid,uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.construction_stage_qc_upload_verified(uuid,uuid,uuid,uuid,uuid,jsonb),
 public.construction_stage_qc_photo_verified(uuid,uuid,uuid,uuid,uuid,integer,jsonb) to service_role;
commit;
