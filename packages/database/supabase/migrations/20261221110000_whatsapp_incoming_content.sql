-- Use the same decoder for new deliveries and for exact placeholder repairs.
-- Keep transport metadata and Flow credentials out of the conversation body.
begin;

create schema if not exists private;
create or replace function private.whatsapp_incoming_content(m jsonb)
returns table(kind text, content text)
language plpgsql immutable strict set search_path = '' as $decode$
declare
  envelope jsonb := m;
  part jsonb;
  payload jsonb;
  item text;
  media_id text;
  caption text;
  answers jsonb;
  marker text;
  reason jsonb;
begin
  if jsonb_typeof(m) <> 'object' then return; end if;
  kind := coalesce(nullif(m->>'type',''),'unknown');
  if kind !~ '^[a-z][a-z0-9_]{0,63}$' then kind := 'unknown'; end if;
  -- Only unwrap actual content. An unsupported.raw_type hint alone is
  -- never evidence of a picture, document, text or a reply.
  if kind in ('unsupported','unknown') then
    if jsonb_typeof(m->kind) = 'object' then
      envelope := (m->kind) || m;
    end if;
    foreach item in array array['text','image','video','audio','document','sticker',
      'location','contacts','interactive','button','reaction','order','system'] loop
      part := envelope->item;
      if (item='text' and nullif(part->>'body','') is not null)
        or (item='contacts' and jsonb_typeof(part)='array' and part <> '[]'::jsonb)
        or (item not in ('text','contacts') and jsonb_typeof(part)='object' and part <> '{}'::jsonb)
      then
        kind := item;
        exit;
      end if;
    end loop;
  end if;
  part := envelope->kind;
  marker := kind;
  if kind = 'text' and jsonb_typeof(part->'body')='string' then
    content := part->>'body';
    return next; return;
  end if;
  if kind in ('image','video','audio','document','sticker') then
    media_id := part->>'id';
    caption := coalesce(nullif(part->>'caption',''),nullif(part->>'filename',''));
    if media_id ~ '^[A-Za-z0-9._-]{1,200}$' then
      content := '[[WA_MEDIA:' || media_id || ':' || kind || ']]'
        || coalesce(chr(10) || caption,'');
      return next; return;
    end if;
  end if;
  if kind='interactive' and part#>'{nfm_reply,response_json}' is not null then
    begin
      answers := (part#>>'{nfm_reply,response_json}')::jsonb;
      if jsonb_typeof(answers)='object' then
        part := jsonb_set(part,'{nfm_reply,response_json}',answers - 'flow_token');
      else
        part := part #- '{nfm_reply,response_json}';
      end if;
    exception when invalid_text_representation or numeric_value_out_of_range or untranslatable_character then
      part := part #- '{nfm_reply,response_json}';
    end;
  end if;
  if kind in ('unknown','unsupported') then
    reason := jsonb_strip_nulls(jsonb_build_object(
      'code',left(m#>>'{errors,0,code}',12),
      'title',left(coalesce(m#>>'{errors,0,title}',m#>>'{errors,0,message}'),180),
      'details',left(m#>>'{errors,0,error_data,details}',300)));
    part := jsonb_strip_nulls(jsonb_build_object(
      'body',coalesce(nullif(part->>'body',''),nullif(part->>'caption',''),
        case when jsonb_typeof(part->'text')='string' then part->>'text' end,
        nullif(part->>'message',''), nullif(m->>'body',''),nullif(m->>'caption',''),
        case when jsonb_typeof(m->'text')='string' then m->>'text' end),
      'title',part->>'title','raw_type',left(part->>'raw_type',64)));
  end if;
  if part is null or part='null'::jsonb then
    part := jsonb_strip_nulls(jsonb_build_object(
      'body',coalesce(m#>>'{text,body}',m->>'body',m->>'caption'),
      'title',m->>'title','description',m->>'description'));
  end if;
  payload := jsonb_build_object('type',kind,marker,part);
  if reason is not null and reason<>'{}'::jsonb then
    payload := payload || jsonb_build_object('errors',jsonb_build_array(reason));
  end if;
  -- Never truncate serialized JSON in the middle of an answer.
  if octet_length(payload::text)>65536 then
    payload := jsonb_build_object('type',kind,marker,jsonb_build_object(
      'body',left(coalesce(part->>'body',part->>'caption',part->>'text',part->>'title',''),2000),
      'truncated',true));
  end if;
  content := '[[WA_JSON:' || marker || ']]' || chr(10) || payload::text;
  return next;
end $decode$;
revoke all on function private.whatsapp_incoming_content(jsonb) from public,anon,authenticated,service_role;

create or replace function public.whatsapp_message_ingest(
  p_organization_id uuid, p_connection_id uuid, p_change jsonb
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  value jsonb;
  m jsonb;
  s jsonb;
  wa text;
  msg_id text;
  contact_id uuid;
  profile_name text;
  body text;
  msg_type text;
  at_time timestamptz;
  count_added integer := 0;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Forbidden' using errcode='42501';
  end if;
  if not exists (
    select 1 from public.whatsapp_business_connections c
    where c.organization_id=p_organization_id
      and c.id=p_connection_id
      and c.status='connected'
  ) then
    raise exception 'Connection not found' using errcode='P0002';
  end if;

  value := coalesce(p_change->'value','{}'::jsonb);
  for m in
    select e.value
    from jsonb_array_elements(coalesce(value->'messages','[]'::jsonb)) as e(value)
  loop
    wa := m->>'from';
    msg_id := m->>'id';
    if coalesce(wa,'') !~ '^[0-9]{5,32}$' or coalesce(msg_id,'')='' then
      continue;
    end if;

    select coalesce(c.value->'profile'->>'name','')
    into profile_name
    from jsonb_array_elements(coalesce(value->'contacts','[]'::jsonb)) as c(value)
    where c.value->>'wa_id'=wa
    limit 1;

    select d.kind,d.content into msg_type,body
    from private.whatsapp_incoming_content(m) d;
    if not found then continue; end if;

    at_time := to_timestamp(
      coalesce(nullif(m->>'timestamp','')::double precision, extract(epoch from now()))
    );

    insert into public.whatsapp_contacts(
      organization_id,connection_id,wa_id,display_name,last_message_at,updated_at
    )
    values(p_organization_id,p_connection_id,wa,coalesce(profile_name,''),at_time,now())
    on conflict(organization_id,connection_id,wa_id) do update set
      display_name = case
        when excluded.display_name <> '' then excluded.display_name
        else whatsapp_contacts.display_name
      end,
      last_message_at = greatest(whatsapp_contacts.last_message_at,excluded.last_message_at),
      updated_at = now()
    returning id into contact_id;

    insert into public.whatsapp_messages as stored(
      organization_id,connection_id,contact_id,provider_message_id,direction,
      message_type,body,status,occurred_at
    )
    values(
      p_organization_id,p_connection_id,contact_id,msg_id,'inbound',
      msg_type,body,'received',at_time
    )
    on conflict(connection_id,provider_message_id) do nothing;
    if found then
      count_added := count_added + 1;
    end if;
  end loop;

  for s in
    select e.value
    from jsonb_array_elements(coalesce(value->'statuses','[]'::jsonb)) as e(value)
  loop
    update public.whatsapp_messages
    set status = case
          when s->>'status' in ('sent','delivered','read','failed')
            then s->>'status'
          else status
        end,
        error_code = coalesce(s->'errors'->0->>'code',''),
        occurred_at = greatest(
          occurred_at,
          to_timestamp(coalesce(nullif(s->>'timestamp','')::double precision,extract(epoch from now())))
        )
    where connection_id=p_connection_id
      and provider_message_id=s->>'id'
      and direction='outbound';
  end loop;

  return count_added;
end $$;

-- Only replace generated placeholders from retained, signed events. Never
-- replay the webhook or alter timestamps, receipts, ordinary text or replies.
with matched as (
  select stored.id, decoded.kind, decoded.content, e.received_at, e.id event_id
  from public.whatsapp_webhook_events e
  join public.whatsapp_business_connections conn
    on conn.organization_id=e.organization_id and conn.waba_id=e.waba_id
   and conn.phone_number_id=e.payload#>>'{change,value,metadata,phone_number_id}'
  cross join lateral jsonb_array_elements(case
    when jsonb_typeof(e.payload#>'{change,value,messages}')='array'
      then e.payload#>'{change,value,messages}' else '[]'::jsonb end) item(message)
  join public.whatsapp_messages stored
    on stored.organization_id=conn.organization_id and stored.connection_id=conn.id
   and stored.provider_message_id=item.message->>'id'
   and stored.message_type=coalesce(item.message->>'type','unknown')
  join public.whatsapp_contacts contact
    on contact.id=stored.contact_id and contact.connection_id=conn.id
   and contact.organization_id=conn.organization_id and contact.wa_id=item.message->>'from'
  cross join lateral private.whatsapp_incoming_content(item.message) decoded
  where e.expires_at>now() and stored.direction='inbound' and stored.message_type<>'text'
    and stored.body='['||stored.message_type||' message]'
), best as (
  select distinct on(id) id,kind,content from matched
  order by id,(kind not in ('unsupported','unknown')) desc,received_at desc,event_id
)
update public.whatsapp_messages stored
set message_type=best.kind, body=best.content
from best
where stored.id=best.id and stored.direction='inbound'
  and stored.body='['||stored.message_type||' message]';

commit;
