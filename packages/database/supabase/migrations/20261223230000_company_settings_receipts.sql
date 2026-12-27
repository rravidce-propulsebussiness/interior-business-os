-- Retained company Settings. Existing writers remain the business writers.
-- Sources are seeded by migration/triggers; context/receipt reads are pure.
begin;
create table private.company_settings_global (
 id boolean primary key default true check(id), marker uuid not null default gen_random_uuid()
);
insert into private.company_settings_global(id) values(true);
create table private.company_settings_sources (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 section text not null check(section in ('company','branding','billing','invoice_template','workflow')),
 source uuid not null default gen_random_uuid(), version integer not null default 1 check(version>0),
 primary key(organization_id,section)
);
insert into private.company_settings_sources(organization_id,section)
 select o.id,s from public.organizations o cross join unnest(array['company','branding','billing','invoice_template','workflow']) s;
create table private.company_settings_draft_sources (
 organization_id uuid not null, revision_id uuid not null,
 source uuid not null default gen_random_uuid(), version integer not null default 1 check(version>0),
 primary key(organization_id,revision_id),
 foreign key(organization_id,revision_id) references public.quotation_revisions(organization_id,id) on delete cascade
);
insert into private.company_settings_draft_sources(organization_id,revision_id)
 select organization_id,id from public.quotation_revisions;
create table private.company_settings_receipts (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 actor_id uuid not null, submission_id uuid not null,
 target jsonb not null check(jsonb_typeof(target)='object'),
 original_values jsonb not null check(jsonb_typeof(original_values)='object'),
 result jsonb check(result is null or jsonb_typeof(result)='object'),
 created_at timestamptz not null default now(),
 primary key(organization_id,actor_id,submission_id)
);
revoke all on private.company_settings_global,private.company_settings_sources,
 private.company_settings_draft_sources,private.company_settings_receipts from public,anon,authenticated;
create function private.company_settings_receipt_immutable() returns trigger
 language plpgsql security definer set search_path='' as $$
declare expected_id text;
begin
 if TG_OP='DELETE' then
  if exists(select 1 from public.organizations where id=old.organization_id) then
   raise exception 'Original settings receipt is retained' using errcode='40001';end if;
  return old;
 end if;
 if (to_jsonb(new)-'result') is distinct from (to_jsonb(old)-'result')
  or (old.result is not null and new.result is distinct from old.result)
  then raise exception 'Original settings receipt is immutable' using errcode='40001';end if;
 expected_id=case when old.target->>'section'='invoice_template' then old.original_values->>'templateId' else old.target->>'recordId' end;
 if new.result is null or jsonb_typeof(new.result) is distinct from 'object'
  or new.result-array['saved','recordId','version']<>'{}'
  or new.result->'saved' is distinct from 'true'::jsonb or new.result->>'recordId' is distinct from expected_id
  or new.result->'version' is distinct from to_jsonb((old.target->>'version')::integer+1)
  then raise exception 'Exact settings acknowledgment required' using errcode='40001';end if;
 return new;
end $$;
create trigger company_settings_receipt_immutable before update or delete on private.company_settings_receipts
 for each row execute function private.company_settings_receipt_immutable();
create function private.company_settings_bump(p_org uuid,p_sections text[]) returns void
 language sql security definer set search_path='' as $$
 update private.company_settings_sources set
 source=case when version=2147483647 then gen_random_uuid() else source end,
 version=case when version=2147483647 then 1 else version+1 end
 where organization_id=p_org and section=any(p_sections);
$$;
create function private.company_settings_org_lock() returns trigger
 language plpgsql security definer set search_path='' as $$
declare old_org uuid;new_org uuid;v_org uuid;
begin
 if TG_OP<>'INSERT' then old_org=(to_jsonb(old)->>TG_ARGV[0])::uuid;end if;
 if TG_OP<>'DELETE' then new_org=(to_jsonb(new)->>TG_ARGV[0])::uuid;end if;
 for v_org in select distinct value from unnest(array[old_org,new_org]) value where value is not null order by value loop
  perform 1 from public.organizations where id=v_org for update;
 end loop;
 if TG_OP='DELETE' then return old;else return new;end if;
end $$;
create function private.company_settings_changed() returns trigger
 language plpgsql security definer set search_path='' as $$
declare old_org uuid;new_org uuid;v_org uuid;v_sections text[];
begin
 if TG_OP<>'INSERT' then old_org=(to_jsonb(old)->>TG_ARGV[0])::uuid;end if;
 if TG_OP<>'DELETE' then new_org=(to_jsonb(new)->>TG_ARGV[0])::uuid;end if;
 v_sections=string_to_array(TG_ARGV[1],',');
 if TG_TABLE_NAME='organizations' and TG_OP='INSERT' then
  insert into private.company_settings_sources(organization_id,section)
   select new_org,s from unnest(v_sections) s on conflict do nothing;
 else
  for v_org in select distinct value from unnest(array[old_org,new_org]) value where value is not null loop
   perform private.company_settings_bump(v_org,v_sections);
  end loop;
 end if;
 if TG_OP='DELETE' then return old;else return new;end if;
end $$;
create function private.company_settings_draft_changed() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 if TG_TABLE_NAME='quotation_revisions' then
  if TG_OP='INSERT' then
   insert into private.company_settings_draft_sources(organization_id,revision_id)
    values(new.organization_id,new.id);
  elsif TG_OP='UPDATE' then
   update private.company_settings_draft_sources set
    source=case when version=2147483647 then gen_random_uuid() else source end,
    version=case when version=2147483647 then 1 else version+1 end
    where organization_id=new.organization_id and revision_id=new.id;
  end if;
 else
  update private.company_settings_draft_sources e set
   source=case when e.version=2147483647 then gen_random_uuid() else e.source end,
   version=case when e.version=2147483647 then 1 else e.version+1 end
   where exists(select 1 from public.quotation_revisions r
    where r.organization_id=e.organization_id and r.id=e.revision_id and r.quotation_id=new.id);
 end if;
 return new;
end $$;
create function private.company_settings_global_changed() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 -- Shared catalogs take this lock before any row/FK lock. The retained wrapper
 -- takes the same global -> organization order, then calls existing writers.
 update private.company_settings_global set marker=gen_random_uuid() where id;
 return null;
end $$;
create function private.company_settings_user_status_changed() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 if new.status is distinct from old.status then
  update private.company_settings_global set marker=gen_random_uuid() where id;
 end if;
 return new;
end $$;
do $$
declare item record;
begin
 for item in select * from (values
  ('public','organizations','id','company,branding,billing,invoice_template,workflow'),
  ('private','organization_identity_settings','organization_id','company,branding'),
  ('public','organization_quotation_settings','organization_id','branding'),
  ('private','gst_business_profiles','organization_id','billing,branding'),
  ('private','gst_company_template_choices','organization_id','invoice_template'),
  ('private','organization_construction_payment_defaults','organization_id','workflow'),
  ('public','organization_memberships','organization_id','company,branding,billing,invoice_template,workflow'),
  ('public','membership_roles','organization_id','company,branding,billing,invoice_template,workflow'),
  ('public','role_permissions','organization_id','company,branding,billing,invoice_template,workflow'),
  ('public','roles','organization_id','company,branding,billing,invoice_template,workflow'),
  ('public','branches','organization_id','company,branding,billing,invoice_template,workflow'),
  ('public','organization_entitlements','organization_id','company,branding,billing,invoice_template,workflow')
 ) x(s,t,k,sections) loop
  execute format('create trigger company_settings_00_lock before insert or update or delete on %I.%I for each row execute function private.company_settings_org_lock(%L)',item.s,item.t,item.k);
  execute format('create trigger company_settings_90_changed after insert or update or delete on %I.%I for each row execute function private.company_settings_changed(%L,%L)',item.s,item.t,item.k,item.sections);
  execute format('create trigger company_settings_reset before truncate on %I.%I for each statement execute function private.company_settings_global_changed()',item.s,item.t);
 end loop;
 for item in select * from (values
  ('private','gst_invoice_templates'),('private','gst_invoice_standard'),
  ('public','permissions'),('public','modules'),('public','plans'),('public','plan_modules')
 ) x(s,t) loop
  execute format('create trigger company_settings_catalog before insert or update or delete or truncate on %I.%I for each statement execute function private.company_settings_global_changed()',item.s,item.t);
 end loop;
end $$;
create trigger company_settings_user_status before update of status on public.profiles
 for each row execute function private.company_settings_user_status_changed();
create trigger company_settings_profile_reset before truncate on public.profiles
 for each statement execute function private.company_settings_global_changed();
create trigger company_settings_00_lock before insert or update or delete on public.quotation_revisions
 for each row execute function private.company_settings_org_lock('organization_id');
create trigger company_settings_90_draft after insert or update on public.quotation_revisions
 for each row execute function private.company_settings_draft_changed();
create trigger company_settings_00_lock before update on public.quotations
 for each row execute function private.company_settings_org_lock('organization_id');
create trigger company_settings_90_draft after update on public.quotations
 for each row execute function private.company_settings_draft_changed();
create function private.company_settings_readable(p_org uuid,p_section text) returns boolean
 language sql stable security definer set search_path='' as $$
 select (select auth.uid()) is not null and private.is_member(p_org) and case p_section
  when 'company' then private.has_permission(p_org,'organization.manage')
  when 'branding' then private.commercial_access(p_org,'quotation.view','quotation')
  when 'billing' then private.finance_access(p_org,'invoice.view')
  when 'invoice_template' then private.finance_access(p_org,'invoice.view')
  when 'workflow' then private.has_permission(p_org,'organization.view') or private.has_permission(p_org,'quotation.view')
  when 'draft_branding' then private.commercial_access(p_org,'quotation.view','quotation')
  else false end;
$$;
create function private.company_settings_writable(p_org uuid,p_section text) returns boolean
 language sql stable security definer set search_path='' as $$
 select private.company_settings_readable(p_org,p_section) and case p_section
  when 'company' then private.has_permission(p_org,'organization.manage')
  when 'branding' then private.commercial_access(p_org,'settings.manage','quotation')
  when 'billing' then private.finance_access(p_org,'billing.manage')
  when 'invoice_template' then private.finance_access(p_org,'billing.manage')
  when 'workflow' then private.has_permission(p_org,'organization.manage')
  when 'draft_branding' then private.commercial_access(p_org,'quotation.edit','quotation')
  else false end;
$$;
create function private.company_settings_workflow_form(p_rows jsonb) returns jsonb
 language plpgsql immutable security definer set search_path='' as $$
declare result jsonb='[]';r jsonb;i jsonb;items jsonb;
begin
 if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Saved workflow is incomplete' using errcode='22023';end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  items='[]';
  for i in select value from jsonb_array_elements(r->'items') loop
   items=items||jsonb_build_array(jsonb_build_object('id',i->>'id','kind',i->>'kind','title',i->>'title',
    'days',i->>'days','guideText',coalesce(i->>'guideText',''),'guideVideoUrl',coalesce(i->>'guideVideoUrl','')));
  end loop;
  result=result||jsonb_build_array(jsonb_build_object('id',r->>'id','name',r->>'name',
   'description',coalesce(r->>'description',''),'percent',r->>'percent','repeatsPerFloor',r->'repeatsPerFloor',
   'days',r->>'days','items',items));
 end loop;
 return jsonb_build_object('rows',result);
end $$;
create function private.company_settings_source(p_org uuid,p_section text,p_key text) returns jsonb
 language plpgsql stable security definer set search_path='' as $$
declare head_source uuid;head_version integer;v_title text;v_values jsonb;v_scope jsonb;
 v_org public.organizations%rowtype;identity private.organization_identity_settings%rowtype;
 brand public.organization_quotation_settings%rowtype;profile private.gst_business_profiles%rowtype;
 choice private.gst_company_template_choices%rowtype;appearance jsonb;config jsonb;rows jsonb;
 draft public.quotation_revisions%rowtype;quote public.quotations%rowtype;
 global_marker uuid;can_write boolean;blockers jsonb='[]';phase jsonb;industry text;record_id uuid;
begin
 if not private.company_settings_readable(p_org,p_section) then return null;end if;
 if p_section not in ('workflow','draft_branding') and p_key<>p_section then return null;end if;
 select * into v_org from public.organizations where id=p_org;
 if not found then return null;end if;
 select marker into global_marker from private.company_settings_global where id;
 if global_marker is null then return null;end if;
 can_write=private.company_settings_writable(p_org,p_section);
 select coalesce(jsonb_agg(jsonb_build_array(id,valid_from<=now(),valid_until is not null and valid_until<=now()) order by id),'[]')
  into phase from public.organization_entitlements where organization_id=p_org;
 if p_section='draft_branding' then
  if p_key !~ '^draft_branding:[0-9a-f-]{36}$' then return null;end if;
  select * into draft from public.quotation_revisions where organization_id=p_org and id=substring(p_key from 16)::uuid and status='draft';
  if not found then return null;end if;
  select * into quote from public.quotations where organization_id=p_org and id=draft.quotation_id;
  if not found then return null;end if;
  select source,version into head_source,head_version from private.company_settings_draft_sources
   where organization_id=p_org and revision_id=draft.id;
  select * into brand from public.organization_quotation_settings where organization_id=p_org;
  v_title='Draft quotation '||quote.quotation_number||' · revision '||draft.revision_number;
  record_id=draft.id;
  v_values=jsonb_build_object('apply',false);
  v_scope=jsonb_build_object('draftVersion',draft.version,'quotation',draft.quotation_id,
   'number',quote.quotation_number,'brand',brand.branding,
   'brandEpoch',(select jsonb_build_array(source,version) from private.company_settings_sources where organization_id=p_org and section='branding'));
  if coalesce(brand.branding->>'name','')='' then
   blockers=blockers||jsonb_build_array('Save company quotation branding before applying it to a draft.');can_write=false;
  end if;
  if draft.version>=2147483647 then
   blockers=blockers||jsonb_build_array('This draft version cannot accept another change.');can_write=false;
  end if;
 else
  select source,version into head_source,head_version from private.company_settings_sources where organization_id=p_org and section=p_section;
  record_id=p_org;
  if p_section='company' then
   select * into identity from private.organization_identity_settings where organization_id=p_org;
   v_title='Company identity and bank details';
   v_values=jsonb_build_object('tradeName',coalesce(identity.trade_name,''),'businessType',coalesce(identity.business_type,''),
    'pan',coalesce(identity.pan,''),'cin',coalesce(identity.cin,''),'phone',coalesce(identity.phone,''),
    'email',coalesce(identity.email,''),'website',coalesce(identity.website,''),'address',coalesce(identity.address,''),
    'city',coalesce(identity.city,''),'state',coalesce(identity.state,''),'pin',coalesce(identity.pin,''),
    'categories',coalesce(identity.categories,'[]'),'bankHolder',coalesce(identity.bank_holder,''),
    'bankAccount',coalesce(identity.bank_account,''),'bankIfsc',coalesce(identity.bank_ifsc,''),
    'bankName',coalesce(identity.bank_name,''),'bankBranch',coalesce(identity.bank_branch,''));
  elsif p_section='branding' then
   select * into brand from public.organization_quotation_settings where organization_id=p_org;
   record_id=coalesce(brand.id,head_source);
   v_title='Quotation branding and defaults';
   v_values=jsonb_build_object('prefix',coalesce(brand.prefix,'Q'),'validityDays',coalesce(brand.validity_days,30)::text,
    'defaultTerms',coalesce(brand.default_terms,''),'defaultCustomerNotes',coalesce(brand.default_customer_notes,''),
    'showQuantity',coalesce(brand.show_quantity,true),'showUnitRate',coalesce(brand.show_unit_rate,true),
    'showSpecifications',coalesce(brand.show_specifications,true),'accent',coalesce(brand.branding->>'accent','#fb5a19'),
    'logoDataUri',coalesce(brand.branding->>'logo_data_uri',''),'coverImageDataUri',coalesce(brand.branding->>'cover_image_data_uri',''),
    'detailImageDataUri',coalesce(brand.branding->>'detail_image_data_uri',''),'materialsImageDataUri',coalesce(brand.branding->>'materials_image_data_uri',''));
   if brand.version>=2147483647 then blockers=blockers||jsonb_build_array('Branding version cannot accept another change.');can_write=false;end if;
  elsif p_section='billing' then
   select * into profile from private.gst_business_profiles where organization_id=p_org;
   v_title='Billing identity and GST profile';
   v_values=jsonb_build_object('legalName',coalesce(profile.legal_name,nullif(v_org.legal_name,''),v_org.name),
    'address',coalesce(profile.address,''),'stateCode',coalesce(profile.state_code,''),
    'gstin',coalesce(profile.gstin,''),'authorizedSignatory',coalesce(profile.authorized_signatory,''));
  elsif p_section='invoice_template' then
   select * into choice from private.gst_company_template_choices where organization_id=p_org;
   appearance=public.gst_standard_invoice_format(p_org);config=appearance->'config';
   v_title='Invoice template and appearance';
   v_values=jsonb_build_object('templateId',coalesce(appearance->>'templateId',''),
    'mode',case when choice.config_override is null then 'preset' else 'custom' end,
    'layout',coalesce(config->>'layout','modern'),'accent',coalesce(config->>'accent','#fe5105'),
    'subtitle',coalesce(config->>'subtitle',''),'footer',coalesce(config->>'footer',''),
    'showUnit',coalesce(config->'showUnit','true'),'showDiscount',coalesce(config->'showDiscount','true'),
    'blankRows',coalesce(config->>'blankRows','1'));
  elsif p_section='workflow' then
   if p_key<>'workflow:__new__' and p_key !~ '^workflow:[a-z][a-z0-9-]{0,59}$' then return null;end if;
   industry=substring(p_key from 10);
   if p_key<>'workflow:__new__' and industry not in ('construction','interior') and not exists(select 1 from private.organization_construction_payment_defaults
     where organization_id=p_org and industry_workflows ? industry) then return null;end if;
   if p_key='workflow:__new__' then
    rows='[]';industry='';v_title='New industry workflow';
   else
    rows=public.organization_industry_workflow_read(p_org,industry);v_title='Workflow · '||industry;
    if jsonb_array_length(rows)=0 and exists(select 1 from private.organization_construction_payment_defaults where organization_id=p_org and industry_workflows ? industry)
     then raise exception 'Saved workflow is incomplete' using errcode='22023';end if;
   end if;
   v_values=private.company_settings_workflow_form(rows)||jsonb_build_object('industryKey',industry);
  else return null;
  end if;
  v_scope=v_values;
 end if;
 if head_source is null or head_version is null then return null;end if;
 if head_version>=2147483647 then blockers=blockers||jsonb_build_array('This settings source must be refreshed after version rollover.');can_write=false;end if;
 if not private.company_settings_writable(p_org,p_section) then
  blockers=blockers||jsonb_build_array('Current access does not allow saving this settings section.');
 end if;
 return jsonb_build_object('target',jsonb_build_object('section',p_section,'key',p_key,'recordId',record_id,'title',v_title,
  'context',head_source::text||':'||md5(jsonb_build_object('schema',1,'actor',(select auth.uid()),'global',global_marker,
   'key',p_key,'scope',v_scope,'entitlementPhases',phase,'writable',can_write)::text),'version',head_version),
  'values',v_values,'submit',can_write,'blockers',blockers);
end $$;
create function public.company_settings_context(p_org uuid) returns jsonb
 language plpgsql stable security definer set search_path='' as $$
declare sources jsonb='[]';templates jsonb='[]';s jsonb;key text;section text;reason text;read_sections jsonb='[]';
begin
 if (select auth.uid()) is null or not private.is_member(p_org) then raise exception 'Forbidden' using errcode='42501';end if;
 foreach section in array array['company','branding','billing','invoice_template','workflow','draft_branding'] loop
  if private.company_settings_readable(p_org,section) then read_sections=read_sections||jsonb_build_array(section);end if;
 end loop;
 if (select count(*) from public.quotation_revisions where organization_id=p_org and status='draft')>250
  and private.company_settings_readable(p_org,'draft_branding') then reason='More than 250 draft quotations require a complete Settings refresh.';end if;
 if private.company_settings_readable(p_org,'workflow') and (select count(*) from (
   select 'construction' as key union select 'interior' union select jsonb_object_keys(industry_workflows)
   from private.organization_construction_payment_defaults where organization_id=p_org) x)>64
  then reason='More than 64 industry workflows cannot be represented completely.';end if;
 if private.company_settings_readable(p_org,'invoice_template') then
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'config',config) order by name,id),'[]')
   into templates from private.gst_invoice_templates where status='active' and kind='sales_invoice';
  if jsonb_array_length(templates)>250 then reason='More than 250 available invoice templates cannot be represented completely.';end if;
 end if;
 if reason is null then
  foreach section in array array['company','branding','billing','invoice_template'] loop
   if private.company_settings_readable(p_org,section) then
    s=private.company_settings_source(p_org,section,section);
    if s is null then reason='A saved settings source is missing.';exit;end if;
    sources=sources||jsonb_build_array(s);
   end if;
  end loop;
  if private.company_settings_readable(p_org,'workflow') then
   s=private.company_settings_source(p_org,'workflow','workflow:__new__');
   if s is null then reason='A new workflow preparation source is missing.';else sources=sources||jsonb_build_array(s);end if;
   for key in select x.key from (select 'construction' as key union select 'interior' union
    select jsonb_object_keys(industry_workflows) from private.organization_construction_payment_defaults where organization_id=p_org) x order by key loop
    s=private.company_settings_source(p_org,'workflow','workflow:'||key);
    if s is null then reason='A saved workflow source is missing.';exit;end if;
    sources=sources||jsonb_build_array(s);
   end loop;
  end if;
  if private.company_settings_readable(p_org,'draft_branding') then
   for key in select 'draft_branding:'||id::text from public.quotation_revisions where organization_id=p_org and status='draft' order by id loop
    s=private.company_settings_source(p_org,'draft_branding',key);
    if s is null then reason='A draft quotation branding source is missing.';exit;end if;
    sources=sources||jsonb_build_array(s);
   end loop;
  end if;
  if octet_length(sources::text)+octet_length(templates::text)>8000000 then reason='Settings exceed the complete retained workspace size.';end if;
 end if;
 if reason is not null then return jsonb_build_object('organization_id',p_org,'complete',false,'can_submit',false,
  'read_sections','[]'::jsonb,'sources','[]'::jsonb,'templates','[]'::jsonb,'reason',reason);end if;
 return jsonb_build_object('organization_id',p_org,'complete',true,'can_submit',exists(select 1 from jsonb_array_elements(sources) x where x->'submit'='true'),
  'read_sections',read_sections,'sources',sources,'templates',templates,'reason',null);
end $$;
create function private.company_settings_request_shape(p_target jsonb,p_values jsonb) returns void
 language plpgsql immutable security definer set search_path='' as $$
declare section text;keys text[];booleans text[]='{}';k text;r jsonb;i jsonb;total integer=0;
begin
 if jsonb_typeof(p_target) is distinct from 'object' or p_target-array['section','key','recordId','title','context','version']<>'{}'
  or (select count(*) from jsonb_object_keys(p_target))<>6
  or jsonb_typeof(p_target->'section') is distinct from 'string'
  or jsonb_typeof(p_target->'key') is distinct from 'string'
  or jsonb_typeof(p_target->'recordId') is distinct from 'string'
  or p_target->>'recordId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or jsonb_typeof(p_target->'title') is distinct from 'string'
  or length(p_target->>'title') not between 1 and 200
  or jsonb_typeof(p_target->'context') is distinct from 'string'
  or p_target->>'context' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{32}$'
  or jsonb_typeof(p_target->'version') is distinct from 'number'
  or p_target->>'version' !~ '^[1-9][0-9]{0,9}$'
  or (p_target->>'version')::bigint>2147483646
  or jsonb_typeof(p_values) is distinct from 'object' or octet_length(p_values::text)>600000
 then raise exception 'Invalid original settings request' using errcode='22023';end if;
 section=p_target->>'section';
 if section='workflow' then
  if p_target->>'key'<>'workflow:__new__' and p_target->>'key' !~ '^workflow:[a-z][a-z0-9-]{0,59}$' then raise exception 'Invalid workflow source' using errcode='22023';end if;
 elsif section='draft_branding' then
  if p_target->>'key'<>'draft_branding:'||(p_target->>'recordId') then raise exception 'Invalid draft source' using errcode='22023';end if;
 elsif section not in ('company','branding','billing','invoice_template') or p_target->>'key'<>section then
  raise exception 'Invalid settings section' using errcode='22023';
 end if;
 keys=case section
  when 'company' then array['tradeName','businessType','pan','cin','phone','email','website','address','city','state','pin','categories','bankHolder','bankAccount','bankIfsc','bankName','bankBranch']
  when 'branding' then array['prefix','validityDays','defaultTerms','defaultCustomerNotes','showQuantity','showUnitRate','showSpecifications','accent','logoDataUri','coverImageDataUri','detailImageDataUri','materialsImageDataUri']
  when 'billing' then array['legalName','address','stateCode','gstin','authorizedSignatory']
  when 'invoice_template' then array['templateId','mode','layout','accent','subtitle','footer','showUnit','showDiscount','blankRows']
  when 'workflow' then array['industryKey','rows'] when 'draft_branding' then array['apply'] end;
 if p_values-keys<>'{}' or (select count(*) from jsonb_object_keys(p_values))<>cardinality(keys)
  then raise exception 'Invalid settings fields' using errcode='22023';end if;
 if section='branding' then booleans=array['showQuantity','showUnitRate','showSpecifications'];
 elsif section='invoice_template' then booleans=array['showUnit','showDiscount'];
 elsif section='draft_branding' then booleans=array['apply'];end if;
 foreach k in array keys loop
  if k=any(booleans) then
   if jsonb_typeof(p_values->k) is distinct from 'boolean' then raise exception 'Invalid settings option' using errcode='22023';end if;
  elsif k not in ('rows','categories') and (jsonb_typeof(p_values->k) is distinct from 'string'
    or length(p_values->>k)>case when k like '%DataUri' then 240000 else 16000 end) then
   raise exception 'Invalid settings text' using errcode='22023';
  end if;
 end loop;
 if section='company' then
  if jsonb_typeof(p_values->'categories') is distinct from 'array' or jsonb_array_length(p_values->'categories')>8
   or exists(select 1 from jsonb_array_elements(p_values->'categories') x where jsonb_typeof(x)<>'string')
   then raise exception 'Invalid company categories' using errcode='22023';end if;
 elsif section='workflow' then
  if p_values->>'industryKey' !~ '^[a-z][a-z0-9-]{0,59}$'
   or (p_target->>'key'<>'workflow:__new__' and p_target->>'key'<>'workflow:'||(p_values->>'industryKey'))
   then raise exception 'Industry key does not match the reviewed workflow' using errcode='22023';end if;
  if jsonb_typeof(p_values->'rows') is distinct from 'array' or jsonb_array_length(p_values->'rows') not between 1 and 30
   then raise exception 'Invalid workflow stages' using errcode='22023';end if;
  for r in select value from jsonb_array_elements(p_values->'rows') loop
   if jsonb_typeof(r) is distinct from 'object' or r-array['id','name','description','percent','repeatsPerFloor','days','items']<>'{}'
    or (select count(*) from jsonb_object_keys(r))<>7 or jsonb_typeof(r->'repeatsPerFloor') is distinct from 'boolean'
    or jsonb_typeof(r->'percent') not in ('string','null') or jsonb_typeof(r->'items') is distinct from 'array'
    or jsonb_array_length(r->'items')>100 then raise exception 'Invalid workflow stage fields' using errcode='22023';end if;
   foreach k in array array['id','name','description','days'] loop
    if jsonb_typeof(r->k) is distinct from 'string' or length(r->>k)>16000 then raise exception 'Invalid workflow stage text' using errcode='22023';end if;
   end loop;
   for i in select value from jsonb_array_elements(r->'items') loop
    total=total+1;
    if total>400 or jsonb_typeof(i) is distinct from 'object' or i-array['id','kind','title','days','guideText','guideVideoUrl']<>'{}'
     or (select count(*) from jsonb_object_keys(i))<>6 then raise exception 'Invalid workflow item fields' using errcode='22023';end if;
    foreach k in array array['id','kind','title','days','guideText','guideVideoUrl'] loop
     if jsonb_typeof(i->k) is distinct from 'string' or length(i->>k)>16000 then raise exception 'Invalid workflow item text' using errcode='22023';end if;
    end loop;
   end loop;
  end loop;
 end if;
end $$;
create function private.company_settings_js_trim(p_value text) returns text
 language sql immutable set search_path='' as $$
 select btrim(p_value,E' \t\n\r\v\f'||U&'\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff');
$$;
create function private.company_settings_workflow_input(p_values jsonb) returns jsonb
 language plpgsql immutable security definer set search_path='' as $$
declare result jsonb='[]';r jsonb;i jsonb;items jsonb;stage jsonb;names text[];name_key text;
begin
 for r in select value from jsonb_array_elements(p_values->'rows') loop
  if r->>'days' !~ '^[0-9]{1,3}$' or (r->>'days')::integer>365 then raise exception 'Invalid workflow duration' using errcode='22023';end if;
  stage=jsonb_build_object('id',r->>'id','name',private.company_settings_js_trim(r->>'name'),
   'description',private.company_settings_js_trim(r->>'description'),'days',(r->>'days')::integer,'repeatsPerFloor',r->'repeatsPerFloor');
  if r->'percent'<>'null' then
   if r->>'percent' !~ '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$'
    or (r->>'percent')::numeric<=0 or (r->>'percent')::numeric>100
    then raise exception 'Invalid legacy workflow percent' using errcode='22023';end if;
   stage=stage||jsonb_build_object('percent',(r->>'percent')::numeric);
  end if;
  items='[]';names='{}';
  for i in select value from jsonb_array_elements(r->'items') loop
   if i->>'days' !~ '^[0-9]{1,3}$' or (i->>'days')::integer>365 then raise exception 'Invalid item duration' using errcode='22023';end if;
   name_key=(i->>'kind')||':'||lower(private.company_settings_js_trim(i->>'title'));
   if name_key=any(names) then raise exception 'Duplicate item in stage' using errcode='22023';end if;
   names=array_append(names,name_key);
   items=items||jsonb_build_array(jsonb_build_object('id',i->>'id','kind',i->>'kind',
    'title',private.company_settings_js_trim(i->>'title'),'days',(i->>'days')::integer,
    'guideText',private.company_settings_js_trim(i->>'guideText'),'guideVideoUrl',private.company_settings_js_trim(i->>'guideVideoUrl')));
  end loop;
  result=result||jsonb_build_array(stage||jsonb_build_object('items',items));
 end loop;
 if octet_length(result::text)>300000 then raise exception 'Workflow is too large' using errcode='22023';end if;
 return result;
end $$;
create function private.company_settings_branding_input(p_org uuid,p_target jsonb,p_values jsonb) returns jsonb
 language plpgsql stable security definer set search_path='' as $$
declare brand public.organization_quotation_settings%rowtype;identity private.organization_identity_settings%rowtype;
 profile private.gst_business_profiles%rowtype;organization public.organizations%rowtype;
 branding jsonb;address jsonb;k text;limit_value integer;
begin
 select * into brand from public.organization_quotation_settings where organization_id=p_org;
 select * into identity from private.organization_identity_settings where organization_id=p_org;
 select * into profile from private.gst_business_profiles where organization_id=p_org;
 select * into organization from public.organizations where id=p_org;
 if p_values->>'prefix' !~ '^[A-Z][A-Z0-9-]{0,15}$'
  or p_values->>'validityDays' !~ '^[0-9]{1,3}$' or (p_values->>'validityDays')::integer not between 1 and 365
  or length(p_values->>'defaultTerms')>10000 or length(p_values->>'defaultCustomerNotes')>10000
  or p_values->>'accent' !~ '^#[0-9a-fA-F]{6}$' then raise exception 'Invalid quotation defaults' using errcode='22023';end if;
 foreach k in array array['logoDataUri','coverImageDataUri','detailImageDataUri','materialsImageDataUri'] loop
  limit_value=case k when 'logoDataUri' then 180000 when 'coverImageDataUri' then 85000 when 'detailImageDataUri' then 55000 else 60000 end;
  if length(p_values->>k)>limit_value or (p_values->>k<>'' and p_values->>k !~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$')
   then raise exception 'Invalid quotation image' using errcode='22023';end if;
 end loop;
 address=jsonb_build_object('line1',coalesce(nullif(identity.address,''),brand.branding#>>'{address,line1}',''),
  'line2',coalesce(brand.branding#>>'{address,line2}',''),
  'city',coalesce(nullif(identity.city,''),brand.branding#>>'{address,city}',''),
  'region',coalesce(nullif(identity.state,''),brand.branding#>>'{address,region}',''),
  'postal_code',coalesce(nullif(identity.pin,''),brand.branding#>>'{address,postal_code}',''),'country_code','IN');
 branding=jsonb_build_object('name',coalesce(nullif(identity.trade_name,''),organization.name),
  'address',address,'phone',coalesce(nullif(identity.phone,''),brand.branding->>'phone',''),
  'email',coalesce(nullif(identity.email,''),brand.branding->>'email',''),
  'tax_identifier',coalesce(profile.gstin,brand.branding->>'tax_identifier',''),
  'accent',p_values->>'accent','logo_data_uri',p_values->>'logoDataUri',
  'cover_image_data_uri',p_values->>'coverImageDataUri','detail_image_data_uri',p_values->>'detailImageDataUri',
  'materials_image_data_uri',p_values->>'materialsImageDataUri');
 if octet_length(branding::text)>190000 or length(branding->>'name') not between 1 and 200
  or length(address->>'line1')>200 or length(address->>'line2')>200
  or length(address->>'city')>200 or length(address->>'region')>200 or length(address->>'postal_code')>40
  or length(branding->>'phone')>40 or length(branding->>'email')>254 or length(branding->>'tax_identifier')>80
  or (branding->>'email'<>'' and branding->>'email' !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')
  then raise exception 'Company quotation identity or images exceed the saved branding limits' using errcode='22023';end if;
 return jsonb_build_object('id',p_target->>'recordId','organization_id',p_org,'version',coalesce(brand.version,1),
  'prefix',p_values->>'prefix','validity_days',(p_values->>'validityDays')::integer,
  'default_terms',p_values->>'defaultTerms','default_customer_notes',p_values->>'defaultCustomerNotes',
  'show_quantity',p_values->'showQuantity','show_unit_rate',p_values->'showUnitRate',
  'show_specifications',p_values->'showSpecifications','branding',branding);
end $$;
create function public.company_settings_receipt_read(p_org uuid,p_submission uuid,p_target jsonb,p_values jsonb) returns jsonb
 language plpgsql stable security definer set search_path='' as $$
declare receipt private.company_settings_receipts%rowtype;
begin
 perform private.company_settings_request_shape(p_target,p_values);
 if p_submission is null or not private.company_settings_readable(p_org,p_target->>'section')
  then raise exception 'Forbidden' using errcode='42501';end if;
 select * into receipt from private.company_settings_receipts where organization_id=p_org
  and actor_id=(select auth.uid()) and submission_id=p_submission;
 if not found then return null;end if;
 if receipt.target is distinct from p_target or receipt.original_values is distinct from p_values
  then raise exception 'Submission belongs to different original settings' using errcode='40001';end if;
 if receipt.result is null then return null;end if;
 return jsonb_build_object('organization_id',p_org,'submission_id',p_submission,
  'target',receipt.target,'values',receipt.original_values,'result',receipt.result);
end $$;
create function public.company_settings_commit(p_org uuid,p_submission uuid,p_target jsonb,p_values jsonb) returns jsonb
 language plpgsql security definer set search_path='' as $$
declare receipt jsonb;source jsonb;v_section text;canonical jsonb;style jsonb;record_id uuid;
 v_actor uuid=(select auth.uid());v_version integer;draft_version integer;after_version integer;k text;
begin
 perform private.company_settings_request_shape(p_target,p_values);
 if p_submission is null or v_actor is null or not private.company_settings_readable(p_org,p_target->>'section')
  then raise exception 'Forbidden' using errcode='42501';end if;
 -- Original receipt precedes new-write permission and source checks. Recovery
 -- never calls a business writer and survives newer settings/issued documents.
 receipt=public.company_settings_receipt_read(p_org,p_submission,p_target,p_values);
 if receipt is not null then return receipt;end if;
 -- Catalog first, company second, receipt FK third. Both ordinary website
 -- changes and permission/catalog writers share these serialization points.
 perform 1 from private.company_settings_global where id for share;
 perform 1 from public.organizations where id=p_org for update;
 if not found then raise exception 'Forbidden' using errcode='42501';end if;
 receipt=public.company_settings_receipt_read(p_org,p_submission,p_target,p_values);
 if receipt is not null then return receipt;end if;
 v_section=p_target->>'section';
 source=private.company_settings_source(p_org,v_section,p_target->>'key');
 if source is null or source->'target' is distinct from p_target then
  raise exception 'Settings source changed. Review the saved form against the current company settings.' using errcode='40001';end if;
 if source->'submit' is distinct from 'true'::jsonb then raise exception 'Current access cannot save these settings' using errcode='42501';end if;
 v_version=(p_target->>'version')::integer;
 record_id=(p_target->>'recordId')::uuid;
 insert into private.company_settings_receipts(organization_id,actor_id,submission_id,target,original_values)
  values(p_org,v_actor,p_submission,p_target,p_values);
 if v_section='company' then
  select jsonb_object_agg(key,case when jsonb_typeof(value)='string' then to_jsonb(btrim(value#>>'{}')) else value end)
   into canonical from jsonb_each(p_values);
  foreach k in array array['pan','cin','bankIfsc'] loop
   canonical=jsonb_set(canonical,array[k],to_jsonb(upper(canonical->>k)));
  end loop;
  if (canonical->>'pan'<>'' and canonical->>'pan' !~ '^[A-Z]{5}[0-9]{4}[A-Z]$')
   or (canonical->>'pin'<>'' and canonical->>'pin' !~ '^[0-9]{6}$')
   or (canonical->>'bankIfsc'<>'' and canonical->>'bankIfsc' !~ '^[A-Z]{4}0[A-Z0-9]{6}$')
   or (canonical->>'website'<>'' and canonical->>'website' !~ '^https://[^[:space:]]+$')
   then raise exception 'Invalid company identity' using errcode='22023';end if;
  perform public.organization_identity_settings_save(p_org,canonical);
 elsif v_section='billing' then
  canonical=jsonb_build_object('legalName',btrim(p_values->>'legalName'),'address',btrim(p_values->>'address'),
   'stateCode',p_values->>'stateCode','gstin',upper(btrim(p_values->>'gstin')),
   'authorizedSignatory',btrim(p_values->>'authorizedSignatory'));
  perform public.gst_profile_save(p_org,canonical);
 elsif v_section='branding' then
  canonical=private.company_settings_branding_input(p_org,p_target,p_values);
  if public.save_commercial_entity(p_org,'organization_quotation_settings',canonical) is distinct from record_id
   then raise exception 'Branding save was not acknowledged' using errcode='40001';end if;
 elsif v_section='invoice_template' then
  if p_values->>'templateId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or p_values->>'mode' not in ('preset','custom') then raise exception 'Choose a valid invoice template' using errcode='22023';end if;
  record_id=(p_values->>'templateId')::uuid;
  if p_values->>'mode'='custom' then
   if p_values->>'blankRows' !~ '^[0-9]{1,2}$' or (p_values->>'blankRows')::integer not between 1 and 10
    then raise exception 'Invalid invoice blank rows' using errcode='22023';end if;
   style=jsonb_build_object('layout',p_values->>'layout','accent',p_values->>'accent','subtitle',p_values->>'subtitle',
    'footer',p_values->>'footer','showUnit',p_values->'showUnit','showDiscount',p_values->'showDiscount',
    'blankRows',(p_values->>'blankRows')::integer);
  end if;
  perform public.gst_company_template_select(p_org,record_id,style);
 elsif v_section='workflow' then
  canonical=private.company_settings_workflow_input(p_values);
  if p_target->>'key'='workflow:__new__' and (p_values->>'industryKey' in ('construction','interior')
   or exists(select 1 from private.organization_construction_payment_defaults where organization_id=p_org and industry_workflows ? (p_values->>'industryKey')))
   then raise exception 'This industry already has a workflow. Review its existing source.' using errcode='40001';end if;
  perform public.organization_industry_workflow_save(p_org,p_values->>'industryKey',canonical);
 elsif v_section='draft_branding' then
  if p_values->'apply'<>'true' then raise exception 'Confirm applying saved branding to this draft' using errcode='22023';end if;
  select version into draft_version from public.quotation_revisions where organization_id=p_org and id=record_id;
  if public.quotation_refresh_draft_branding(p_org,record_id,draft_version) is distinct from draft_version+1
   then raise exception 'Draft branding was not acknowledged' using errcode='40001';end if;
 end if;
 if v_section='draft_branding' then
  select version into after_version from private.company_settings_draft_sources where organization_id=p_org and revision_id=record_id;
 else select e.version into after_version from private.company_settings_sources e where e.organization_id=p_org and e.section=v_section;end if;
 if after_version is distinct from v_version+1 then raise exception 'Settings source acknowledgment changed' using errcode='40001';end if;
 update private.company_settings_receipts set result=jsonb_build_object('saved',true,'recordId',record_id,'version',after_version)
  where organization_id=p_org and actor_id=v_actor and submission_id=p_submission;
 return public.company_settings_receipt_read(p_org,p_submission,p_target,p_values);
end $$;
-- Only per-quotation preparation sources follow the guarded owner's existing
-- operational reset. Company settings and original settings receipts survive.
do $settings_reset$
declare entries text;targets regclass[];
begin
 targets=private.test_reset_targets()||array['private.company_settings_draft_sources'::regclass];
 select string_agg(quote_literal(format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord) into entries
 from unnest(targets) with ordinality t(target,ord) join pg_class c on c.oid=t.target join pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[]
  language sql stable set search_path='' as $function$select array[%s]::regclass[]$function$$def$,entries);
end $settings_reset$;
-- The legacy draft-only action keeps its canonical signature and all checks;
-- its lock now precedes the revision lock just like every commercial writer.
do $$
declare definition text;changed text;
begin
 definition=pg_get_functiondef('public.quotation_refresh_draft_branding(uuid,uuid,integer)'::regprocedure);
 changed=replace(definition,E'begin\n  if auth.uid()',E'begin\n  perform 1 from public.organizations where id=p_organization_id for update;\n  if auth.uid()');
 if changed=definition then raise exception 'Draft branding canonical lock insertion did not match';end if;
 execute changed;
end $$;
revoke all on function public.company_settings_context(uuid),
 public.company_settings_commit(uuid,uuid,jsonb,jsonb),
 public.company_settings_receipt_read(uuid,uuid,jsonb,jsonb) from public,anon;
grant execute on function public.company_settings_context(uuid),
 public.company_settings_commit(uuid,uuid,jsonb,jsonb),
 public.company_settings_receipt_read(uuid,uuid,jsonb,jsonb) to authenticated;
do $$
declare f record;
begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and p.proname like 'company_settings_%' loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
 end loop;
end $$;
commit;
