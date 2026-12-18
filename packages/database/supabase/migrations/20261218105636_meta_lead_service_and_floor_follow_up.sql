begin;

alter table public.meta_lead_forms
  add column lead_service text not null default ''
    check (lead_service in ('','construction','interiors','technology','both'));

alter table public.meta_lead_events
  drop constraint meta_lead_events_whatsapp_status_check;
alter table public.meta_lead_events
  add constraint meta_lead_events_whatsapp_status_check check (whatsapp_status in (
    'none','skipped','awaiting_confirmation','awaiting_service','awaiting_floors',
    'awaiting_area_method','awaiting_area_value','replied','confirmed',
    'quote_sent','brochure_sent','failed'
  ));

-- Approximate answers such as "G+3 or more" need a customer's exact count.
create function private.meta_lead_exact_floors(p_answer text)
returns integer
language sql immutable set search_path = '' as $$
  select case
    when v in ('g','ground','groundfloor','groundonly','g0','g+0') then 1
    when v ~ '^g[+]?([1-9]|1[0-7])$' then substring(v from '[0-9]+$')::integer + 1
    when v ~ '^([1-9]|1[0-8])$' then v::integer
  end
  from (select regexp_replace(lower(coalesce(p_answer,'')), '[[:space:]]+', '', 'g') as v) normalized;
$$;

create function private.meta_lead_submitted_floors(p_notes text)
returns integer
language sql immutable set search_path = '' as $$
  select private.meta_lead_exact_floors(substring(
    p_notes from '(?in)^[[:blank:]]*(?:no[.]?[[:blank:]]+of[[:blank:]]+floors|number[[:blank:]]+of[[:blank:]]+floors|floor[[:blank:]]+count|floors)[[:blank:]]*:[[:blank:]]*([^\r\n]+)'
  ));
$$;

-- Keep existing ingestion, including duplicate handling and missing-phone
-- behavior. Preserve an exact submitted floor count in the CRM requirements.
do $$
declare definition text;
begin
  definition := pg_get_functiondef('public.meta_lead_ingest(uuid,uuid,text,jsonb)'::regprocedure);
  if strpos(definition, 'location, service_type, project_size, notes') = 0
     or strpos(definition, 'left(coalesce(p_input->>''notes'', ''''), 10000)') = 0 then
    raise exception 'Meta lead intake mapping changed unexpectedly';
  end if;
  execute replace(
    replace(definition, 'location, service_type, project_size, notes',
      'location, service_type, project_size, notes, requirements'),
    'left(coalesce(p_input->>''notes'', ''''), 10000)',
    'left(coalesce(p_input->>''notes'', ''''), 10000),
        jsonb_strip_nulls(jsonb_build_object(''floors'',private.meta_lead_submitted_floors(p_input->>''notes'')))'
  );
end $$;

create function private.meta_lead_service_key(p_service text)
returns text
language sql immutable set search_path = '' as $$
  select case
    when v in ('both','construction and interiors','construction + interiors') then 'both'
    when v ~ '\m(construction|construct|build|building|civil)\M'
     and v ~ '\m(interior|interiors|furnishing|fit[ -]out)\M' then 'both'
    when v ~ '\m(construction|construct|build|building|civil)\M' then 'construction'
    when v ~ '\m(interior|interiors|furnishing|fit[ -]out)\M' then 'interiors'
    when v ~ '\m(technology|tech|software|business os|whatsapp)\M' then 'technology'
  end
  from (select lower(btrim(p_service)) as v) normalized;
$$;

create or replace function public.meta_lead_reply(
  p_organization_id uuid, p_connection_id uuid, p_wa_id text, p_text text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  e public.meta_lead_events; f public.meta_lead_forms; l public.leads;
  answer text; area_mode text; floors integer; service text;
  collect_area boolean := false;
begin
  if p_wa_id is null or p_wa_id !~ '^[0-9]{8,15}$' then return null; end if;
  answer := lower(regexp_replace(btrim(coalesce(p_text,'')), '[[:space:].!]+$', ''));
  if answer in ('menu','0','start menu') then return null; end if;
  if exists (
    select 1 from public.whatsapp_contacts c where c.organization_id = p_organization_id
      and c.connection_id = p_connection_id and c.wa_id = p_wa_id and c.opted_out_at is not null
  ) then return null; end if;
  select * into e from public.meta_lead_events
    where organization_id = p_organization_id and wa_id = p_wa_id
      and whatsapp_connection_id = p_connection_id
      and whatsapp_status in ('awaiting_confirmation','awaiting_service','awaiting_floors','awaiting_area_method','awaiting_area_value')
      and confirmation_sent_at > now() - interval '7 days'
    order by confirmation_sent_at desc limit 1 for update;
  if e.leadgen_id is null then return null; end if;
  select * into f from public.meta_lead_forms
    where organization_id = p_organization_id and id = e.form_row_id and status = 'active' and confirm_enabled;
  select * into l from public.leads
    where organization_id = p_organization_id and id = e.lead_id and lifecycle <> 'archived';
  if f.id is null or l.id is null then return null; end if;

  -- Staff classification or a submitted service persists on the lead. A
  -- linked form provides a default for previously imported blank leads.
  service := coalesce(private.meta_lead_service_key(l.service_type),nullif(f.lead_service,''));
  floors := coalesce(
    private.meta_lead_exact_floors(l.requirements->>'floors'),
    private.meta_lead_exact_floors(l.requirements->>'floor_count'),
    private.meta_lead_exact_floors(l.requirements->>'number_of_floors'),
    private.meta_lead_submitted_floors(l.notes)
  );

  if e.whatsapp_status = 'awaiting_confirmation' then
    if answer in ('hi','hii','hello','hey') then return null; end if;
    if answer not in ('yes','y','ya','yeah','yep','confirm','confirmed','confirm details','confirm_details','correct','ok','okay','right','1','ha','haan','han','avunu','sari') then
      update public.meta_lead_events set whatsapp_status = 'replied' where leadgen_id = e.leadgen_id;
      perform private.crm_event(p_organization_id,l.id,'system',
        'Lead replied on WhatsApp instead of confirming their form details: ' || left(coalesce(p_text,''),1000),
        jsonb_build_object('meta_leadgen_id',e.leadgen_id));
      return jsonb_build_object('action','replied');
    end if;
    perform private.crm_event(p_organization_id,l.id,'system','Lead confirmed their form details on WhatsApp',
      jsonb_build_object('meta_leadgen_id',e.leadgen_id));
    update public.meta_lead_events set confirmed_at = now() where leadgen_id = e.leadgen_id;
    if service is null then
      update public.meta_lead_events set whatsapp_status = 'awaiting_service' where leadgen_id = e.leadgen_id;
      return jsonb_build_object('action','ask_service','leadgen_id',e.leadgen_id);
    end if;
    collect_area := true;
  elsif e.whatsapp_status = 'awaiting_service' then
    service := case
      when answer in ('lead_service:construction','construction') then 'construction'
      when answer in ('lead_service:interiors','interior','interiors','interior design') then 'interiors'
      when answer in ('lead_service:technology','technology','tech','software','business os') then 'technology'
      when answer in ('lead_service:both','both','construction and interiors','construction + interiors') then 'both'
      else null end;
    if service is null then return jsonb_build_object('action','ask_service','leadgen_id',e.leadgen_id); end if;
    update public.leads set
      service_type = case service
        when 'construction' then 'Construction' when 'interiors' then 'Interiors'
        when 'technology' then 'Technology' else 'Construction and interiors' end,
      updated_at = now(), version = version + 1
      where organization_id = p_organization_id and id = l.id;
    perform private.crm_event(p_organization_id,l.id,'system','Lead selected a service on WhatsApp',
      jsonb_build_object('meta_leadgen_id',e.leadgen_id,'service',service));
    collect_area := true;
  elsif e.whatsapp_status = 'awaiting_floors' then
    floors := private.meta_lead_exact_floors(answer);
    if floors is null then return jsonb_build_object('action','ask_floors','leadgen_id',e.leadgen_id); end if;
    update public.leads set
      requirements = jsonb_set(coalesce(requirements,'{}'::jsonb),'{floors}',to_jsonb(floors),true),
      updated_at = now(), version = version + 1
      where organization_id = p_organization_id and id = l.id;
    collect_area := true;
  end if;

  if collect_area then
    if service = 'technology' or not f.quote_enabled then
      update public.meta_lead_events set whatsapp_status = 'confirmed' where leadgen_id = e.leadgen_id;
      return jsonb_build_object('action',case
        when service = 'technology' then 'technology_confirmed'
        when e.whatsapp_status = 'awaiting_service' then 'service_confirmed'
        else 'confirmed' end,'leadgen_id',e.leadgen_id);
    end if;
    if service in ('construction','both') and floors is null then
      update public.meta_lead_events set whatsapp_status = 'awaiting_floors' where leadgen_id = e.leadgen_id;
      return jsonb_build_object('action','ask_floors','leadgen_id',e.leadgen_id);
    end if;
    update public.meta_lead_events set whatsapp_status = 'awaiting_area_method' where leadgen_id = e.leadgen_id;
    return jsonb_build_object('action','ask_area_method','leadgen_id',e.leadgen_id,
      'floor_count',case when service in ('construction','both') then floors else 1 end);
  end if;

  -- Customers already in the older measurement flow still finish through the
  -- same reply state, with classification and exact floors collected if absent.
  if service is null then
    update public.meta_lead_events set whatsapp_status = 'awaiting_service' where leadgen_id = e.leadgen_id;
    return jsonb_build_object('action','ask_service','leadgen_id',e.leadgen_id);
  end if;
  if service in ('construction','both') and floors is null then
    update public.meta_lead_events set whatsapp_status = 'awaiting_floors' where leadgen_id = e.leadgen_id;
    return jsonb_build_object('action','ask_floors','leadgen_id',e.leadgen_id);
  end if;
  if service not in ('construction','both') then floors := 1; end if;
  if e.whatsapp_status = 'awaiting_area_method' then
    area_mode := case
      when answer in ('area:length_width','length x width','length × width','1') then 'length_width'
      when answer in ('area:sqft','square feet','total square feet','sq ft','sqft','2') then 'sqft'
      when answer in ('area:sqyard','square yards','total square yards','sq yd','sqyard','3') then 'sqyard'
      else null end;
    if area_mode is null then
      return jsonb_build_object('action','ask_area_method','leadgen_id',e.leadgen_id,'floor_count',floors);
    end if;
    update public.meta_lead_events set whatsapp_status = 'awaiting_area_value', whatsapp_area_mode = area_mode
      where leadgen_id = e.leadgen_id;
    return jsonb_build_object('action','ask_area_value','leadgen_id',e.leadgen_id,'area_mode',area_mode,'floor_count',floors);
  end if;

  return jsonb_build_object('action','area_value','leadgen_id',e.leadgen_id,'area_mode',e.whatsapp_area_mode,'floor_count',floors);
end $$;

create or replace function public.meta_lead_area_confirmed(
  p_organization_id uuid, p_leadgen_id text, p_project_size text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e public.meta_lead_events; f public.meta_lead_forms; l public.leads; packages jsonb; service text;
begin
  select * into e from public.meta_lead_events where organization_id = p_organization_id
    and leadgen_id = p_leadgen_id and whatsapp_status = 'awaiting_area_value' for update;
  if e.leadgen_id is null or p_project_size !~ '^[0-9,.]+ sq ft$' then return null; end if;
  select * into f from public.meta_lead_forms where organization_id = p_organization_id and id = e.form_row_id;
  select * into l from public.leads
    where organization_id = p_organization_id and id = e.lead_id and lifecycle <> 'archived';
  if l.id is null then return null; end if;
  service := coalesce(private.meta_lead_service_key(l.service_type),nullif(f.lead_service,''));
  update public.meta_lead_events set whatsapp_status = 'confirmed' where leadgen_id = e.leadgen_id;
  update public.leads set project_size = left(p_project_size,200), updated_at = now(), version = version + 1
    where organization_id = p_organization_id and id = e.lead_id;
  perform private.crm_event(p_organization_id,e.lead_id,'system',
    'Lead provided built-up project area on WhatsApp: '||p_project_size,
    jsonb_build_object('meta_leadgen_id',e.leadgen_id));
  if not f.quote_enabled or not f.confirm_enabled or f.status <> 'active' or service = 'technology' then
    return jsonb_build_object('action','confirmed');
  end if;

  if service in ('construction','both') then
    select jsonb_agg(jsonb_build_object('name',p.name,'rate_per_sqft',p.rate_per_sqft)
      order by p.rate_per_sqft,p.name) into packages
      from private.construction_quote_packages p where p.organization_id = p_organization_id and p.status = 'active';
  elsif service = 'interiors' then
    select jsonb_agg(jsonb_build_object('name',p.name,'rate_per_sqft',p.base_price)
      order by p.base_price,p.name) into packages
      from private.quotation_packages p where p.organization_id = p_organization_id and p.status = 'active'
      and p.industry_key in ('interior','interiors','interior_design')
      and p.pricing_basis = 'per_sqft' and p.currency = 'INR';
  end if;
  return jsonb_build_object('action','send_quote','leadgen_id',e.leadgen_id,'lead_name',l.name,
    'project_size',p_project_size,'service',service,'quote_message',f.quote_message,'packages',coalesce(packages,'[]'::jsonb),
    'company_name',(select name from public.organizations where id = p_organization_id));
end $$;

commit;
