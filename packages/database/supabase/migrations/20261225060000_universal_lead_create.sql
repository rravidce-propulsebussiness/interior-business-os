begin;

-- No live tenant is enrolled. Read permission and read enrollment alone never
-- enable creation. An explicitly reviewed HTTP allowlist is also required.
create table private.universal_staging_lead_create_scopes (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  enabled boolean not null default false,
  reviewed_until timestamptz not null check(isfinite(reviewed_until)),
  generation uuid not null default gen_random_uuid()
);
create function private.universal_lead_create_enrollment_changed()
returns trigger language plpgsql set search_path='' as $$
begin new.generation:=gen_random_uuid(); return new; end $$;
create trigger universal_lead_create_enrollment_changed before insert or update
  on private.universal_staging_lead_create_scopes for each row
  execute function private.universal_lead_create_enrollment_changed();

-- Intake configuration has its own retained epoch, not an ordinary lead head.
-- Each extra is updated only after its fixed canonical parent has been locked.
create table private.universal_lead_create_epochs (
  kind text not null check(kind in ('organization','global')),
  identity_id uuid not null,
  marker uuid not null default gen_random_uuid(),
  primary key(kind,identity_id),
  check(kind<>'global' or identity_id='00000000-0000-0000-0000-000000000000')
);
create table private.universal_lead_create_pending (
  transaction_id xid8 not null,
  parent_scope text not null,
  kind text not null check(kind in ('organization','global')),
  identity_id uuid not null,
  primary key(transaction_id,parent_scope,kind,identity_id),
  check(parent_scope=case when kind='organization' then 'tenant:'||identity_id::text else 'global' end),
  check(kind<>'global' or identity_id='00000000-0000-0000-0000-000000000000')
);
create function private.universal_lead_create_enqueue(p_kind text,p_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare parent text;
begin
  if p_kind is null or p_kind not in ('organization','global') or p_id is null
    or (p_kind='global' and p_id<>'00000000-0000-0000-0000-000000000000') then
    raise exception 'Invalid internal create scope' using errcode='22023';
  end if;
  parent:=case when p_kind='organization' then 'tenant:'||p_id::text else 'global' end;
  insert into private.universal_lead_create_pending values(pg_current_xact_id(),parent,p_kind,p_id) on conflict do nothing;
  perform private.mobile_project_feed_enqueue(parent,case when p_kind='organization' then p_id else null end);
end $$;
create function private.universal_lead_create_parent_updated()
returns trigger language plpgsql security definer set search_path='' as $$
declare entry record;
begin
  for entry in select kind,identity_id from private.universal_lead_create_pending
    where transaction_id=pg_current_xact_id_if_assigned() and parent_scope=new.scope_key order by kind,identity_id
  loop
    insert into private.universal_lead_create_epochs(kind,identity_id) values(entry.kind,entry.identity_id)
      on conflict(kind,identity_id) do update set marker=gen_random_uuid();
  end loop;
  delete from private.universal_lead_create_pending where transaction_id=pg_current_xact_id_if_assigned() and parent_scope=new.scope_key;
  return new;
end $$;
create trigger universal_lead_create_parent_updated after update on private.mobile_project_feed_scopes
  for each row execute function private.universal_lead_create_parent_updated();
create function private.universal_lead_create_configuration_changed()
returns trigger language plpgsql security definer set search_path='' as $$
declare before_row jsonb; after_row jsonb; source_key text; org uuid;
begin
  if tg_op='TRUNCATE' then
    perform private.universal_lead_create_enqueue('global','00000000-0000-0000-0000-000000000000');return null;
  end if;
  if tg_op<>'INSERT' then before_row:=to_jsonb(old);end if;
  if tg_op<>'DELETE' then after_row:=to_jsonb(new);end if;
  if tg_op='UPDATE' and before_row is not distinct from after_row then return new;end if;
  source_key:=case when tg_table_name='organizations' then 'id' else 'organization_id' end;
  for org in select distinct value from unnest(array[(before_row->>source_key)::uuid,(after_row->>source_key)::uuid]) value
    where value is not null order by value
  loop perform private.universal_lead_create_enqueue('organization',org);end loop;
  if tg_op='DELETE' then return old;end if;return new;
end $$;
do $configuration$
declare relation text;
begin
  foreach relation in array array['public.lead_sources','public.crm_pipeline_stages','public.crm_requirement_fields'] loop
    execute format('create trigger universal_lead_create_configuration_changed after insert or update or delete on %s for each row execute function private.universal_lead_create_configuration_changed()',relation);
    execute format('create trigger universal_lead_create_configuration_truncated after truncate on %s for each statement execute function private.universal_lead_create_configuration_changed()',relation);
  end loop;
end $configuration$;
create trigger universal_lead_create_organization_created after insert on public.organizations
  for each row execute function private.universal_lead_create_configuration_changed();
create trigger universal_lead_create_organization_truncated after truncate on public.organizations
  for each statement execute function private.universal_lead_create_configuration_changed();
insert into private.universal_lead_create_epochs(kind,identity_id) values('global','00000000-0000-0000-0000-000000000000');
insert into private.universal_lead_create_epochs(kind,identity_id) select 'organization',id from public.organizations;

create function private.universal_lead_create_catalog_epoch(p_org uuid)
returns text language plpgsql stable security definer set search_path='' as $$
declare tenant uuid; catalog uuid;
begin
  if exists(select 1 from private.universal_lead_create_pending where transaction_id=pg_current_xact_id_if_assigned()
    and parent_scope in ('global','tenant:'||p_org::text)) then
    raise exception 'Create configuration is incomplete' using errcode='40001';
  end if;
  select marker into tenant from private.universal_lead_create_epochs where kind='organization' and identity_id=p_org;
  select marker into catalog from private.universal_lead_create_epochs where kind='global' and identity_id='00000000-0000-0000-0000-000000000000';
  if tenant is null or catalog is null then raise exception 'Create configuration is unavailable' using errcode='55000';end if;
  return encode(sha256(convert_to(jsonb_build_object('organizationId',p_org,'tenant',tenant,'global',catalog)::text,'UTF8')),'hex');
end $$;

-- This helper exposes only complete bounded configuration, after the caller's
-- canonical scope check. It is not a record feed or an independent permission.
create function private.universal_lead_create_catalog(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare services jsonb; sources jsonb; stages jsonb; questions jsonb; result jsonb;
begin
  with eligible as (
    select i.id,i.name,i.key,case when lower(replace(i.key,'-','_'))='construction' then 'construction'
      when lower(replace(i.key,'-','_')) in ('interior','interiors','interior_design') then 'interior' end service
    from public.industries i join public.organization_industries oi on oi.industry_id=i.id
    where oi.organization_id=p_org and i.status='active'
  ), ranked as (
    select *,row_number() over(partition by service order by name,id) n from eligible where service is not null
  ) select coalesce(jsonb_agg(jsonb_build_object('service',service,'industryId',id,'industryKey',key,'name',name) order by service),'[]')
    into services from ranked where n=1;
  select coalesce(jsonb_agg(to_jsonb(t) order by id),'[]') into sources from (
    select id,version,name,key from public.lead_sources where organization_id=p_org and active and key<>'propulse_marketplace' order by id limit 101
  )t;
  select coalesce(jsonb_agg(to_jsonb(t) order by id),'[]') into stages from (
    select id,version,name,key,outcome from public.crm_pipeline_stages where organization_id=p_org and active and outcome='open' order by id limit 101
  )t;
  select coalesce(jsonb_agg(to_jsonb(t) order by id),'[]') into questions from (
    select f.id,f.version,f.name,f.key,true active,f.sort_order as "sortOrder",f.required,
      f.industry_id as "industryId",f.field_type as "fieldType",f.options,
      (select s->>'service' from jsonb_array_elements(services)s where (s->>'industryId')::uuid=f.industry_id) service
    from public.crm_requirement_fields f where f.organization_id=p_org and f.active
      and (f.industry_id is null or exists(select 1 from jsonb_array_elements(services)s where (s->>'industryId')::uuid=f.industry_id))
    order by f.id limit 101
  )t;
  if jsonb_array_length(services)=0 or jsonb_array_length(sources)=0 or jsonb_array_length(stages)=0 then
    raise exception 'Complete create configuration is unavailable' using errcode='22023';
  end if;
  result:=jsonb_build_object('complete',true,'services',services,'sources',sources,'stages',stages,'requirementFields',questions);
  if jsonb_array_length(sources)>100 or jsonb_array_length(stages)>100 or jsonb_array_length(questions)>100
    or octet_length(result::text)>196608 then raise exception 'Create catalog exceeds its bound' using errcode='54000';end if;
  return result;
end $$;

create function public.universal_lead_create_admission(p_org uuid,p_draft uuid,p_purpose text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_read jsonb; config private.universal_staging_lead_create_scopes; epoch text; catalog jsonb:=null;
  observed timestamptz; expires timestamptz; enrollment jsonb; target jsonb; capability jsonb; fingerprint text; result jsonb;
begin
  if p_purpose is null or p_purpose not in ('command','receipt-recovery','draft-directory','receipt-directory')
    or ((p_purpose in ('command','receipt-recovery')) is distinct from (p_draft is not null))
    or current_setting('transaction_isolation')<>'read committed' then raise exception 'Invalid create admission' using errcode='22023';end if;
  v_read:=public.universal_lead_read_v2_authority(p_org);
  perform private.crm_require(p_org,case when p_purpose in ('command','draft-directory') then 'lead.create' else 'lead.view' end);
  select * into config from private.universal_staging_lead_create_scopes where organization_id=p_org and enabled and reviewed_until>clock_timestamp();
  if not found then raise exception 'Staging create unavailable' using errcode='42501';end if;
  epoch:=private.universal_lead_create_catalog_epoch(p_org);
  if p_purpose='command' then catalog:=private.universal_lead_create_catalog(p_org);end if;
  observed:=(v_read->>'observedAt')::timestamptz;
  expires:=least((v_read->>'expiresAt')::timestamptz,config.reviewed_until,observed+interval '300 seconds');
  if not isfinite(expires) or expires<=observed or expires<=clock_timestamp() then raise exception 'Create admission expired' using errcode='42501';end if;
  enrollment:=jsonb_build_object('generation',config.generation,'reviewedUntil',to_char(config.reviewed_until at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  target:=case when p_draft is null then null else jsonb_build_object('draftId',p_draft,'branchId',null,'assignedTo',null) end;
  capability:=jsonb_build_array(jsonb_build_object('domain','lead','operation','lead_create',
    'scope',case when p_draft is null then jsonb_build_object('kind','organization') else jsonb_build_object('kind','capture','id',p_draft,'branchId',null) end,
    'actions',case p_purpose when 'command' then jsonb_build_array('draft:read','draft:write','command:create')
      when 'receipt-recovery' then jsonb_build_array('receipt:read') when 'draft-directory' then jsonb_build_array('draft:discover') else jsonb_build_array('receipt:discover') end));
  fingerprint:=encode(sha256(convert_to(jsonb_build_object('issuer','business-os/universal-lead-create-admission-v1',
    'scope',v_read->'scope','readFingerprint',v_read->'fingerprint','readEpochs',v_read->'epochs',
    'createEnrollment',enrollment,'catalogEpoch',epoch,'purpose',p_purpose,'target',target,'capabilities',capability,'catalog',catalog)::text,'UTF8')),'hex');
  result:=jsonb_build_object('version',1,'scope',v_read->'scope','purpose',p_purpose,'authority',jsonb_build_object(
    'issuer','business-os/universal-lead-create-admission-v1','scope',v_read->'scope','fingerprint',fingerprint,'readAuthority',v_read,
    'createEnrollment',enrollment,'catalogEpoch',epoch,'capabilities',capability,
    'observedAt',v_read->'observedAt','expiresAt',to_char(expires at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      ||case when target is null then '{}'::jsonb else jsonb_build_object('target',target) end,'catalog',catalog);
  if octet_length(result::text)>262144 then raise exception 'Create admission exceeds its bound' using errcode='54000';end if;
  return result;
end $$;

-- Current-authority correlation is an additional constraint, never a client
-- credential or a claim that a client-supplied timestamp proves past issuance.
create function private.universal_lead_create_correlate(p_admission jsonb,p_origin jsonb,p_expected jsonb)
returns void language plpgsql immutable set search_path='' as $$
declare expected jsonb; original jsonb; v_grant jsonb:=p_admission->'authority'; k text;
begin
  if jsonb_typeof(p_origin) is distinct from 'object' or jsonb_typeof(p_expected) is distinct from 'object'
    or (select count(*) from jsonb_object_keys(p_origin))<>8
    or not p_origin ?& array['kind','draftId','branchId','readFingerprint','authorityFingerprint','authorizationEpoch','catalogEpoch','enrollmentGeneration']
  then raise exception 'Invalid create origin' using errcode='22023';end if;
  -- Exactly eight origin keys: no target lead/version or arbitrary permission.
  if (select count(*) from jsonb_object_keys(p_origin))<>8 then raise exception 'Invalid create origin' using errcode='22023';end if;
  if p_origin->>'kind' is distinct from 'lead-create-v1' or p_origin->'branchId' is distinct from 'null'::jsonb
    or p_origin->>'draftId' is distinct from v_grant#>>'{target,draftId}'
    or jsonb_typeof(p_origin->'draftId')<>'string' or jsonb_typeof(p_origin->'enrollmentGeneration')<>'string'
    or p_origin->>'enrollmentGeneration' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  then raise exception 'Invalid create origin' using errcode='22023';end if;
  foreach k in array array['readFingerprint','authorityFingerprint','authorizationEpoch','catalogEpoch'] loop
    if jsonb_typeof(p_origin->k)<>'string' or p_origin->>k !~ '^[a-f0-9]{64}$' then raise exception 'Invalid create origin' using errcode='22023';end if;
  end loop;
  expected:=jsonb_build_object('purpose',p_admission->'purpose','readFingerprint',v_grant#>'{readAuthority,fingerprint}',
    'authorityFingerprint',v_grant->'fingerprint','authorizationEpoch',v_grant#>'{readAuthority,epochs,authorization}',
    'catalogEpoch',v_grant->'catalogEpoch','enrollmentGeneration',v_grant#>'{createEnrollment,generation}');
  if p_expected is distinct from expected then raise exception 'Create admission changed' using errcode='40001';end if;
  if p_admission->>'purpose'='command' then
    original:=jsonb_build_object('kind','lead-create-v1','draftId',v_grant#>'{target,draftId}','branchId',null)
      ||(expected-'purpose');
    if p_origin is distinct from original then raise exception 'Create origin changed' using errcode='40001';end if;
  end if;
end $$;

-- Parse the exact canonical mapper payload. Only raw draft capture is allowed
-- to be incomplete; submitted originals already contain every canonical key.
create function private.universal_lead_create_request(p_original text)
returns jsonb language plpgsql immutable set search_path='' as $$
declare j json; body jsonb; req jsonb; address jsonb; k text; service text; value text; area numeric;
  required_keys text[]:=array['name','phone','email','company_name','secondary_phone','source_id','stage_id','source_detail','branch_id','industry_id','service_type','location','site_address','budget_min','budget_max','expected_start_date','project_size','priority','notes','requirements'];
begin
  if p_original is null or octet_length(p_original) not between 1 and 65536 then raise exception 'Invalid create original' using errcode='22023';end if;
  begin j:=p_original::json;body:=j::jsonb;exception when invalid_text_representation or untranslatable_character then raise exception 'Invalid create original' using errcode='22023';end;
  if jsonb_typeof(body) is distinct from 'object' then raise exception 'Invalid create original' using errcode='22023';end if;
  if (select count(*) from json_each(j))<>cardinality(required_keys) or (select count(*) from jsonb_object_keys(body))<>cardinality(required_keys)
    or not body ?& required_keys or octet_length(body::text)>40000
    or body->'branch_id' is distinct from 'null'::jsonb or body->'budget_min' is distinct from 'null'::jsonb
    or body->'budget_max' is distinct from 'null'::jsonb or body->'expected_start_date' is distinct from 'null'::jsonb
    or body->>'company_name' is distinct from '' or body->>'secondary_phone' is distinct from '' or body->>'priority' is distinct from 'normal'
    or body->>'source_detail' not in ('manual:entry','manual:form') or body->>'service_type' not in ('Construction','Interiors')
  then raise exception 'Invalid create original' using errcode='22023';end if;
  foreach k in array array['name','phone','email','company_name','secondary_phone','source_id','stage_id','source_detail','industry_id','service_type','location','project_size','priority','notes'] loop
    if jsonb_typeof(body->k) is distinct from 'string' then raise exception 'Invalid create field' using errcode='22023';end if;
  end loop;
  foreach k in array array['source_id','stage_id','industry_id'] loop
    if body->>k !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then raise exception 'Invalid create identity' using errcode='22023';end if;
  end loop;
  if length(body->>'name') not between 1 and 200 or length(btrim(body->>'name'))<1
    or length(body->>'phone') not between 3 and 50 or body->>'phone' !~ '^(\+|00)?[0-9() .-]+$'
    or length(body->>'email')>254 or length(body->>'location')>500 or length(body->>'notes')>5000 or length(body->>'project_size')>200
  then raise exception 'Invalid create field' using errcode='22023';end if;
  address:=body->'site_address';req:=body->'requirements';
  if jsonb_typeof(address) is distinct from 'object' or jsonb_typeof(req) is distinct from 'object' then raise exception 'Invalid create details' using errcode='22023';end if;
  if (select count(*) from json_each(j->'site_address'))<>6 or (select count(*) from jsonb_object_keys(address))<>6
    or not address ?& array['line1','line2','city','region','postal_code','country_code']
    or address->>'line1' is distinct from '' or address->>'line2' is distinct from '' or address->>'region' is distinct from ''
    or address->>'city' is distinct from body->>'location' or address->>'country_code' is distinct from 'IN'
    or jsonb_typeof(address->'postal_code') is distinct from 'string'
    or (address->>'postal_code'<>'' and address->>'postal_code' !~ '^[0-9]{6}$')
    or (select count(*) from json_each(j->'requirements'))<>(select count(*) from jsonb_object_keys(req))
    or octet_length(req::text)>16000
  then raise exception 'Invalid create details' using errcode='22023';end if;
  service:=case when body->>'service_type'='Construction' then 'construction' else 'interior' end;
  if req->>'service' is distinct from service then raise exception 'Invalid create service' using errcode='22023';end if;
  foreach k in array array['service','project_type','plot_area_sq_yards','floors','built_up_area_sq_ft','budget','timeline','property_type','bhk','interior_scope','selected_work','design_style'] loop
    if req ? k and jsonb_typeof(req->k) is distinct from 'string' then raise exception 'Invalid create intake answer' using errcode='22023';end if;
  end loop;
  foreach k in array array['budget','timeline','design_style'] loop
    if req ? k and (length(req->>k) not between 1 and 100) then raise exception 'Invalid create intake answer' using errcode='22023';end if;
  end loop;
  if service='construction' then
    if not req ?& array['project_type','plot_area_sq_yards','floors']
      or req->>'project_type' not in ('residential','commercial','renovation','extension') or req->>'floors' not in ('ground','g1','g2','g3plus')
      or req ?| array['property_type','bhk','interior_scope','selected_work','design_style']
      or body->>'project_size' is distinct from (req->>'plot_area_sq_yards')||' sq yards'
    then raise exception 'Invalid construction intake' using errcode='22023';end if;
    foreach k in array array['plot_area_sq_yards','built_up_area_sq_ft'] loop
      if req ? k then
        value:=req->>k;
        if length(value)>15 or value !~ '^[0-9]+([.][0-9]{1,2})?$' then raise exception 'Invalid construction area' using errcode='22023';end if;
        area:=value::numeric;if area<=0 or area>10000000 then raise exception 'Invalid construction area' using errcode='22023';end if;
      end if;
    end loop;
  else
    if not req ?& array['property_type','interior_scope']
      or req->>'property_type' not in ('apartment','villa','independent_house','office','commercial_space')
      or req->>'interior_scope' not in ('end_to_end','selected_work')
      or req ?| array['project_type','plot_area_sq_yards','floors','built_up_area_sq_ft']
      or length(body->>'project_size')>20
    then raise exception 'Invalid interior intake' using errcode='22023';end if;
    if req->>'property_type' in ('office','commercial_space') then
      if req ? 'bhk' then raise exception 'Invalid interior BHK' using errcode='22023';end if;
    elsif req->>'bhk' is null or req->>'bhk' not in ('1_bhk','2_bhk','3_bhk','4_bhk','5_plus_bhk') or body->>'project_size' is distinct from req->>'bhk' then
      raise exception 'Invalid interior BHK' using errcode='22023';
    end if;
    if req->>'interior_scope'='selected_work' then
      if req->>'selected_work' is null or cardinality(string_to_array(req->>'selected_work',', ')) not between 1 and 10
        or exists(select 1 from unnest(string_to_array(req->>'selected_work',', ')) item
          where item not in ('modular_kitchen','wardrobes','tv_unit','false_ceiling','furniture','lighting','painting','pooja_unit','study_unit','crockery_unit'))
      then raise exception 'Invalid interior selected work' using errcode='22023';end if;
    elsif req ? 'selected_work' then raise exception 'Invalid interior selected work' using errcode='22023';end if;
  end if;
  return body;
end $$;

-- Internal post-writer comparison, never an admission or a projection. It may
-- observe this transaction's ordinary lead/feed pending rows, but refuses any
-- pending authority/configuration extra. This avoids flushing collectors or
-- weakening the existing public snapshot rules merely to recheck a writer.
create function private.universal_lead_create_delivery_guard(p_org uuid,p_submit boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare read_config private.universal_staging_read_scopes; create_config private.universal_staging_lead_create_scopes;
  company private.company_settings_sources; company_global uuid; actor_extra uuid; org_extra uuid; global_extra uuid; epoch text;
begin
  if auth.uid() is null or current_setting('transaction_isolation')<>'read committed' then raise exception 'Staging create unavailable' using errcode='42501';end if;
  perform private.crm_require(p_org,case when p_submit then 'lead.create' else 'lead.view' end);
  select * into read_config from private.universal_staging_read_scopes where organization_id=p_org and enabled and reviewed_until>clock_timestamp();
  if not found then raise exception 'Staging read unavailable' using errcode='42501';end if;
  select * into create_config from private.universal_staging_lead_create_scopes where organization_id=p_org and enabled and reviewed_until>clock_timestamp();
  if not found then raise exception 'Staging create unavailable' using errcode='42501';end if;
  if exists(select 1 from public.organization_entitlements e,lateral unnest(array[e.valid_from,e.valid_until]) t
      where e.organization_id=p_org and t>=transaction_timestamp() and t<=clock_timestamp())
    or exists(select 1 from private.universal_lead_read_v2_pending where transaction_id=pg_current_xact_id_if_assigned()
      and parent_scope in ('global','tenant:'||p_org::text)) then raise exception 'Create authority changed' using errcode='40001';end if;
  epoch:=private.universal_lead_create_catalog_epoch(p_org);
  select * into company from private.company_settings_sources where organization_id=p_org and section='company';
  select marker into company_global from private.company_settings_global where id;
  select marker into actor_extra from private.universal_lead_read_v2_extra_epochs where kind='actor' and identity_id=auth.uid();
  select marker into org_extra from private.universal_lead_read_v2_extra_epochs where kind='organization' and identity_id=p_org;
  select marker into global_extra from private.universal_lead_read_v2_extra_epochs where kind='global' and identity_id='00000000-0000-0000-0000-000000000000';
  if company.source is null or company_global is null or actor_extra is null or org_extra is null or global_extra is null then
    raise exception 'Create authority unavailable' using errcode='55000';end if;
  return jsonb_build_object('scope',jsonb_build_object('userId',auth.uid(),'organizationId',p_org),
    'context',public.organization_context(p_org),'readEnrollment',to_jsonb(read_config),'createEnrollment',to_jsonb(create_config),
    'companySource',company.source,'companyVersion',company.version,'companyGlobal',company_global,
    'actor',actor_extra,'organization',org_extra,'global',global_extra,'catalogEpoch',epoch);
end $$;

create table private.universal_lead_create_receipts (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id uuid not null references public.profiles(id),
  submission_id uuid not null,
  draft_id uuid not null,
  original_body text not null check(octet_length(original_body) between 1 and 65536),
  original_origin jsonb not null check(jsonb_typeof(original_origin)='object'),
  lead_id uuid,
  lead_number text,
  receipt jsonb,
  created_at timestamptz not null default now(),completed_at timestamptz,
  primary key(organization_id,actor_id,submission_id),
  check((receipt is null and completed_at is null and lead_id is null and lead_number is null) or
    (receipt is not null and completed_at is not null and lead_id is not null and lead_number is not null and receipt=jsonb_build_object(
      'version',1,'outcome','confirmed',
      'original',jsonb_build_object('scope',jsonb_build_object('userId',actor_id,'organizationId',organization_id),
        'id',submission_id,'operation','lead_create','body',original_body),
      'origin',original_origin,
      'receipt',jsonb_build_object('operation','lead_create','submissionId',submission_id,'draftId',draft_id,
        'leadId',lead_id,'leadNumber',lead_number,'committedVersion',1))))
);
create function private.universal_lead_create_receipt_complete_only()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' then
    if not exists(select 1 from public.organizations where id=old.organization_id)
      or (coalesce(current_setting('business_os.test_reset_org',true),'')=old.organization_id::text and private.owner_test_reset_allowed(old.organization_id)) then return old;end if;
    raise exception 'Accepted lead create identity is retained' using errcode='23514';
  end if;
  if old.receipt is not null or new.receipt is null
    or new.organization_id is distinct from old.organization_id or new.actor_id is distinct from old.actor_id
    or new.submission_id is distinct from old.submission_id or new.draft_id is distinct from old.draft_id
    or new.original_origin is distinct from old.original_origin
    or convert_to(new.original_body,'UTF8') is distinct from convert_to(old.original_body,'UTF8')
    or new.created_at is distinct from old.created_at then raise exception 'Accepted lead create receipt is immutable' using errcode='23514';end if;
  return new;
end $$;
create trigger complete_once before update or delete on private.universal_lead_create_receipts
  for each row execute function private.universal_lead_create_receipt_complete_only();

create function public.universal_lead_create_commit(p_org uuid,p_submission uuid,p_original text,p_origin jsonb,p_expected jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); body jsonb:=private.universal_lead_create_request(p_original);
  admission jsonb; deadline timestamptz; guard jsonb; stored private.universal_lead_create_receipts;
  duplicates jsonb; created uuid; created_row public.leads; result jsonb; source_key text;
begin
  if p_submission is null then raise exception 'Invalid create submission' using errcode='22023';end if;
  admission:=public.universal_lead_create_admission(p_org,(p_origin->>'draftId')::uuid,'command');
  perform private.universal_lead_create_correlate(admission,p_origin,p_expected);
  deadline:=(admission#>>'{authority,expiresAt}')::timestamptz;
  -- Preserve the canonical quick-add contact preflight, not a unique-contact
  -- promise. Distinct submissions that both pass before the org lock may both
  -- create, just as existing crm_save concurrency does. A retained submission
  -- skips this preflight; its exact receipt is checked under the lock below.
  select * into stored from private.universal_lead_create_receipts where organization_id=p_org and actor_id=actor and submission_id=p_submission;
  if not found then
    duplicates:=public.crm_duplicates(p_org,body->>'phone',body->>'email');
    if jsonb_array_length(duplicates->'leads')>0 or jsonb_array_length(duplicates->'customers')>0 then
      raise exception 'Matching CRM contact exists' using errcode='22023';end if;
  end if;
  perform 1 from public.organizations where id=p_org for update;
  admission:=public.universal_lead_create_admission(p_org,(p_origin->>'draftId')::uuid,'command');
  perform private.universal_lead_create_correlate(admission,p_origin,p_expected);
  deadline:=least(deadline,(admission#>>'{authority,expiresAt}')::timestamptz);
  guard:=private.universal_lead_create_delivery_guard(p_org,true);
  if clock_timestamp()>=deadline then raise exception 'Create admission expired' using errcode='42501';end if;
  insert into private.universal_lead_create_receipts(organization_id,actor_id,submission_id,draft_id,original_body,original_origin)
    values(p_org,actor,p_submission,(p_origin->>'draftId')::uuid,p_original,p_origin) on conflict do nothing;
  select * into strict stored from private.universal_lead_create_receipts where organization_id=p_org and actor_id=actor and submission_id=p_submission for update;
  if guard is distinct from private.universal_lead_create_delivery_guard(p_org,true) or clock_timestamp()>=deadline then raise exception 'Create authority changed' using errcode='40001';end if;
  if convert_to(stored.original_body,'UTF8') is distinct from convert_to(p_original,'UTF8') or stored.original_origin is distinct from p_origin then
    raise exception 'Create original conflict' using errcode='40001';end if;
  if stored.receipt is not null then return stored.receipt;end if;
  if not exists(select 1 from jsonb_array_elements(admission#>'{catalog,services}') s
      where (s->>'industryId')::uuid=(body->>'industry_id')::uuid and s->>'service'=body#>>'{requirements,service}') then
    raise exception 'Create service changed' using errcode='22023';end if;
  select key into source_key from public.lead_sources where organization_id=p_org and id=(body->>'source_id')::uuid and active and key<>'propulse_marketplace';
  if source_key is null or body->>'source_detail' is distinct from (case when source_key='manual' then 'manual:entry' else 'manual:form' end) then
    raise exception 'Create source changed' using errcode='22023';end if;
  created:=public.crm_save(p_org,'leads',body);
  select * into strict created_row from public.leads where organization_id=p_org and id=created;
  if created_row.version<>1 or created_row.branch_id is not null or created_row.assigned_to is not null then
    raise exception 'Create result is inconsistent' using errcode='40001';end if;
  if guard is distinct from private.universal_lead_create_delivery_guard(p_org,true) or clock_timestamp()>=deadline then raise exception 'Create authority changed' using errcode='40001';end if;
  result:=jsonb_build_object('version',1,'outcome','confirmed',
    'original',jsonb_build_object('scope',jsonb_build_object('userId',actor,'organizationId',p_org),'id',p_submission,'operation','lead_create','body',p_original),
    'origin',p_origin,'receipt',jsonb_build_object('operation','lead_create','submissionId',p_submission,'draftId',(p_origin->>'draftId')::uuid,
      'leadId',created,'leadNumber',created_row.lead_number,'committedVersion',1));
  update private.universal_lead_create_receipts set lead_id=created,lead_number=created_row.lead_number,receipt=result,completed_at=clock_timestamp()
    where organization_id=p_org and actor_id=actor and submission_id=p_submission and receipt is null;
  if not found or guard is distinct from private.universal_lead_create_delivery_guard(p_org,true) or clock_timestamp()>=deadline then
    raise exception 'Create authority changed before acceptance' using errcode='40001';end if;
  return result;
end $$;
create function public.universal_lead_create_receipt_read(p_org uuid,p_submission uuid,p_original text,p_origin jsonb,p_expected jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare admission jsonb; stored private.universal_lead_create_receipts;
begin
  if p_submission is null then raise exception 'Invalid create submission' using errcode='22023';end if;
  perform private.universal_lead_create_request(p_original);
  admission:=public.universal_lead_create_admission(p_org,(p_origin->>'draftId')::uuid,'receipt-recovery');
  perform private.universal_lead_create_correlate(admission,p_origin,p_expected);
  select * into stored from private.universal_lead_create_receipts where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
  if not found then return null;end if;
  if convert_to(stored.original_body,'UTF8') is distinct from convert_to(p_original,'UTF8') or stored.original_origin is distinct from p_origin then
    raise exception 'Create original conflict' using errcode='40001';end if;
  if clock_timestamp()>=(admission#>>'{authority,expiresAt}')::timestamptz then raise exception 'Create receipt access expired' using errcode='42501';end if;
  return stored.receipt;
end $$;

do $security$
declare tab text; func regprocedure;
begin
  foreach tab in array array['universal_staging_lead_create_scopes','universal_lead_create_epochs','universal_lead_create_pending','universal_lead_create_receipts'] loop
    execute format('alter table private.%I enable row level security',tab);
    execute format('alter table private.%I force row level security',tab);
    execute format('revoke all on private.%I from public,anon,authenticated',tab);
    execute format('create policy deny_client on private.%I as restrictive for all to public using(false) with check(false)',tab);
  end loop;
  for func in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname like 'universal_lead_create_%' loop
    execute format('revoke all on function %s from public,anon,authenticated',func);
  end loop;
end $security$;
revoke all on function public.universal_lead_create_admission(uuid,uuid,text),
  public.universal_lead_create_commit(uuid,uuid,text,jsonb,jsonb),public.universal_lead_create_receipt_read(uuid,uuid,text,jsonb,jsonb) from public,anon;
grant execute on function public.universal_lead_create_admission(uuid,uuid,text),
  public.universal_lead_create_commit(uuid,uuid,text,jsonb,jsonb),public.universal_lead_create_receipt_read(uuid,uuid,text,jsonb,jsonb) to authenticated;

-- Extend only the established owner-guarded tenant test-reset inventory.
-- Retained epoch rows deliberately remain outside reset and have no source FK.
do $reset_inventory$
declare entries text;
begin
  select string_agg(pg_catalog.quote_literal(pg_catalog.format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord)
    into entries from unnest(private.test_reset_targets() ||
      array['private.universal_lead_create_receipts'::regclass,'private.universal_staging_lead_create_scopes'::regclass])
      with ordinality as t(target,ord)
    join pg_catalog.pg_class c on c.oid=t.target join pg_catalog.pg_namespace n on n.oid=c.relnamespace;
  execute format($def$create or replace function private.test_reset_targets()
    returns regclass[] language sql stable set search_path=''
    as $function$ select array[%s]::regclass[] $function$$def$,entries);
end $reset_inventory$;
comment on function public.universal_lead_create_admission(uuid,uuid,text) is E'Finite create/recovery/capture-directory authority; directory purposes require NULL p_draft and expose no target or raw input.\n@nullable-args: p_draft';
comment on function public.universal_lead_create_commit(uuid,uuid,text,jsonb,jsonb) is
 'Staging-only exact canonical CREATE original and retained generated-ID receipt around unchanged crm_save. Contact preflight is not uniqueness or replay proof. No client timestamp attests past issuance.';
comment on function public.universal_lead_create_receipt_read(uuid,uuid,text,jsonb,jsonb) is
 'Read-only current recovery scope for the same actor/org/capture original. Missing is unknown; lead deletion does not erase submission identity.';
commit;
