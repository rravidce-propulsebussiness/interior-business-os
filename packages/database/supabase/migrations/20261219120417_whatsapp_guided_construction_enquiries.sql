begin;

create table private.whatsapp_construction_enquiry_steps (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  connection_id uuid not null references public.whatsapp_business_connections(id) on delete cascade,
  wa_id text not null,
  message_id text not null,
  rule_id uuid not null references public.whatsapp_automation_rules(id) on delete cascade,
  step text not null check (step in ('floors','plot','location','built_up','closed')),
  details jsonb not null,
  reply jsonb,
  delivered integer not null default 0,
  lease_until timestamptz,
  created_at timestamptz not null default now(),
  unique (connection_id, message_id)
);
create index whatsapp_construction_enquiry_latest
  on private.whatsapp_construction_enquiry_steps (organization_id,connection_id,wa_id,id desc);
alter table private.whatsapp_construction_enquiry_steps enable row level security;

-- Length and width always mean feet. A bare number is square feet.
create function private.whatsapp_construction_area(p_text text)
returns numeric language plpgsql immutable set search_path='' as $$
declare
  answer text := replace(lower(btrim(p_text)), ',', '');
  number_pattern constant text := '[0-9]{1,6}(?:[.][0-9]{1,2})?';
  parts text[];
  sqft numeric;
begin
  parts := regexp_match(answer, '^(' || number_pattern || ')[[:blank:]]*(?:ft|feet)?[[:blank:]]*[x×*][[:blank:]]*('
    || number_pattern || ')[[:blank:]]*(?:ft|feet)?$');
  if parts is not null then
    sqft := parts[1]::numeric * parts[2]::numeric;
  else
    parts := regexp_match(answer, '^(' || number_pattern || ')[[:blank:]]*(sq[.]?[[:blank:]]*(?:ft|feet|yds?|yards?)|sqft|sft|sqyds?|square[[:blank:]]+(?:feet|yards?)|ft²|yd²)?$');
    if parts is null then return null; end if;
    sqft := parts[1]::numeric * case when parts[2] ~ '(yd|yard)' then 9 else 1 end;
  end if;
  if sqft between 100 and 100000 then return round(sqft,2); end if;
  return null;
end $$;

-- Service-only entry point. Record the state transition and its replies once
-- per inbound message. The webhook checkpoints each accepted outbound send.
create function public.whatsapp_construction_enquiry(
  p_organization_id uuid, p_connection_id uuid, p_message_id text,
  p_wa_id text, p_text text, p_checkpoint integer default null
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  current_step private.whatsapp_construction_enquiry_steps;
  previous_step private.whatsapp_construction_enquiry_steps;
  answer text := btrim(coalesce(p_text,''));
  command text := lower(answer);
  option_key text;
  menu_rule uuid;
  selected_rule uuid;
  details jsonb;
  next_step text;
  reply jsonb;
  sqft numeric;
  floors integer;
  declared_total boolean;
  packages jsonb;
begin
  if p_wa_id !~ '^[0-9]{5,32}$' or p_message_id is null
     or length(p_message_id) not between 1 and 300 or length(answer)>4000 then return null; end if;

  if p_checkpoint is not null then
    update private.whatsapp_construction_enquiry_steps s
      set delivered = greatest(s.delivered,p_checkpoint),
          lease_until = case when p_checkpoint = 1 and s.reply->>'step'='estimate'
                             then now() + interval '90 seconds' end
      where s.organization_id=p_organization_id and s.connection_id=p_connection_id
        and s.wa_id=p_wa_id and s.message_id=p_message_id and p_checkpoint between -1 and 2;
    return null;
  end if;

  if not exists (
    select 1 from public.whatsapp_contacts c
    where c.organization_id=p_organization_id and c.connection_id=p_connection_id
      and c.wa_id=p_wa_id and c.opted_out_at is null
  ) then return null; end if;

  perform pg_advisory_xact_lock(hashtextextended(
    concat_ws(':',p_organization_id,p_connection_id,p_wa_id),0));
  select * into current_step from private.whatsapp_construction_enquiry_steps s
  where s.organization_id=p_organization_id and s.connection_id=p_connection_id
    and s.wa_id=p_wa_id and s.message_id=p_message_id;
  if found then
    if current_step.reply is null then return null; end if;
    if current_step.created_at < now() - interval '24 hours'
       or current_step.delivered >= (case when current_step.reply->>'step'='estimate' then 2 else 1 end)
       or current_step.lease_until > now() then return jsonb_build_object('handled',true); end if;
    update private.whatsapp_construction_enquiry_steps
       set lease_until=now() + interval '90 seconds' where id=current_step.id;
    return current_step.reply || jsonb_build_object('delivered',current_step.delivered);
  end if;

  select * into previous_step from private.whatsapp_construction_enquiry_steps s
  where s.organization_id=p_organization_id and s.connection_id=p_connection_id
    and s.wa_id=p_wa_id and s.created_at > now() - interval '24 hours'
  order by s.id desc limit 1;
  if previous_step.step='closed' or not exists (
    select 1 from public.whatsapp_automation_rules r
    where r.id=previous_step.rule_id and r.status='active' and r.trigger_type='menu'
      and r.menu @> '[{"flow":"construction_estimate"}]'::jsonb
  ) then previous_step := null; end if;

  if command ~ '^menu:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,2}$' then
    menu_rule := split_part(command,':',2)::uuid;
    option_key := split_part(command,':',3);
  elsif previous_step.id is null and command ~ '^[0-9]{1,2}$' then
    option_key := command;
  end if;
  if option_key is not null then
    -- The customer must first have received the selected menu on this number.
    select r.id into selected_rule
      from public.whatsapp_automation_rules r
      join public.whatsapp_automation_runs m on m.rule_id=r.id
        and m.organization_id=r.organization_id and m.connection_id=r.connection_id
      where r.organization_id=p_organization_id and r.connection_id=p_connection_id
        and r.status='active' and r.trigger_type='menu'
        and (menu_rule is null or r.id=menu_rule)
        and m.contact_wa_id=p_wa_id and m.kind='menu' and m.status in ('sending','sent')
        and m.created_at > now() - interval '24 hours'
      order by m.created_at desc limit 1;
    if not exists (
      select 1 from public.whatsapp_automation_rules r
      where r.id=selected_rule
        and r.menu @> jsonb_build_array(jsonb_build_object('key',option_key,'flow','construction_estimate'))
    ) then selected_rule := null; end if;
  end if;

  if selected_rule is not null then
    next_step := 'floors';
    select jsonb_build_object('brochure_brand',left(btrim(opt->>'brochure_brand'),80))
      into details
      from public.whatsapp_automation_rules r cross join lateral jsonb_array_elements(r.menu) opt
      where r.id=selected_rule and opt->>'key'=option_key;
  elsif previous_step.id is null then
    return null;
  elsif command in ('menu','0','start menu') or menu_rule is not null then
    next_step := 'closed';
    details := '{}'::jsonb;
  else
    next_step := previous_step.step;
    details := previous_step.details;
    case previous_step.step
      when 'floors' then
        floors := private.meta_lead_exact_floors(regexp_replace(command,'^construction:floors:',''));
        if floors is not null then
          details := details || jsonb_build_object('floors',floors);
          next_step := 'plot';
        elsif command='construction:floors:other' then
          reply := jsonb_build_object('step','floors_manual');
        end if;
      when 'plot' then
        sqft := private.whatsapp_construction_area(command);
        if sqft is not null then
          details := details || jsonb_build_object('plot_sqft',sqft);
          next_step := 'location';
        end if;
      when 'location' then
        if length(answer) between 2 and 160 and answer ~ '[[:alpha:]]'
          and answer !~ '(^[a-z_]+:|https?://|[[:cntrl:]])' then
          details := details || jsonb_build_object('location',answer);
          next_step := 'built_up';
        end if;
      when 'built_up' then
        floors := (details->>'floors')::integer;
        if command='construction:built_up:plot' then
          sqft := (details->>'plot_sqft')::numeric * floors;
          declared_total := false;
        else
          sqft := private.whatsapp_construction_area(command);
          declared_total := command !~ '[0-9][[:blank:]]*(?:ft|feet)?[[:blank:]]*[x×*]';
          if not declared_total then sqft := sqft * floors; end if;
        end if;
        if sqft between 100 and 100000 then
          next_step := 'closed';
          select coalesce(jsonb_agg(to_jsonb(p) order by p.rate_per_sqft,p.name),'[]'::jsonb)
          into packages
          from (
            select name,rate_per_sqft from private.construction_quote_packages
            where organization_id=p_organization_id and status='active'
            order by rate_per_sqft,name limit 8
          ) p;
          reply := details || jsonb_build_object(
            'step','estimate','built_up_sqft',sqft,'same_each_floor',not declared_total,
            'packages',packages,'company_name',coalesce(nullif(details->>'brochure_brand',''),
              (select name from public.organizations where id=p_organization_id)));
        end if;
    end case;
  end if;

  if next_step <> 'closed' then
    reply := coalesce(reply,jsonb_build_object('step',next_step,'plot_sqft',details->'plot_sqft'));
  end if;
  insert into private.whatsapp_construction_enquiry_steps
    (organization_id,connection_id,wa_id,message_id,rule_id,step,details,reply,lease_until) values
    (p_organization_id,p_connection_id,p_wa_id,p_message_id,
      coalesce(selected_rule,previous_step.rule_id),next_step,details,reply,
      case when reply is not null then now() + interval '90 seconds' end);
  return reply;
end $$;

revoke all on function public.whatsapp_construction_enquiry(uuid,uuid,text,text,text,integer)
  from public, anon, authenticated;
grant execute on function public.whatsapp_construction_enquiry(uuid,uuid,text,text,text,integer)
  to service_role;

commit;
