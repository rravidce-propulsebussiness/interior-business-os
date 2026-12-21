-- Scope each quoted message to the original business, line and contact.
begin;
alter table public.whatsapp_messages add column if not exists reply_to_provider_id text;
CREATE OR REPLACE FUNCTION private.whatsapp_incoming_content(m jsonb)
 RETURNS TABLE(kind text, content text)
 LANGUAGE plpgsql
 IMMUTABLE STRICT
 SET search_path TO ''
AS $function$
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
    foreach item in array array['template','hsm','interactive','text','image','video','audio','document','sticker',
      'location','contacts','button','reaction','order','system'] loop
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
  if kind='hsm' and jsonb_typeof(part)='object' and part ?| array['body','components','buttons','text'] then
    kind := 'template';
  end if;
  marker := kind;
  -- Handle rendered business cards with adjacent actions.
  if kind in ('unknown','unsupported') and jsonb_typeof(envelope->'components')='array'
    and envelope->'components'<>'[]'::jsonb then
    kind := 'template';
    marker := kind;
    part := jsonb_strip_nulls(jsonb_build_object(
      'components',envelope->'components','body',envelope->'body',
      'footer',envelope->'footer','buttons',envelope->'buttons'));
  elsif kind in ('unknown','unsupported','text') and
    jsonb_typeof(envelope->'buttons')='array' and envelope->'buttons'<>'[]'::jsonb then
    kind := 'template';
    marker := kind;
    part := jsonb_strip_nulls(jsonb_build_object(
      'body',coalesce(envelope#>'{text,body}',envelope->'body',part->'body',envelope->'text'),
      'footer',envelope->'footer','buttons',envelope->'buttons'));
  end if;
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
end $function$;
CREATE OR REPLACE FUNCTION public.whatsapp_message_ingest(p_organization_id uuid, p_connection_id uuid, p_change jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  value jsonb;
  m jsonb;
  s jsonb;
  wa text;
  msg_id text;
  incoming_contact_id uuid;
  profile_name text;
  incoming_body text;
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

    select d.kind,d.content into msg_type,incoming_body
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
    returning id into incoming_contact_id;

    insert into public.whatsapp_messages as stored(
      organization_id,connection_id,contact_id,provider_message_id,direction,
      message_type,body,status,occurred_at,reply_to_provider_id
    )
    values(
      p_organization_id,p_connection_id,incoming_contact_id,msg_id,'inbound',
      msg_type,incoming_body,'received',at_time,
      case when length(m#>>'{context,id}') between 1 and 512 and m#>>'{context,id}'<>msg_id
        then m#>>'{context,id}' end
    )
    on conflict(connection_id,provider_message_id) do nothing;
    if found then
      count_added := count_added + 1;
    elsif msg_type in ('template','interactive','text') and nullif(btrim(incoming_body),'') is not null then
      -- A more complete delivery can fill a missing card. Never replace a
      -- real message, or count an update as a new message for notifications.
      update public.whatsapp_messages as original
      set message_type=msg_type, body=incoming_body,
        reply_to_provider_id=coalesce(original.reply_to_provider_id,
          case when length(m#>>'{context,id}') between 1 and 512 and m#>>'{context,id}'<>msg_id
            then m#>>'{context,id}' end)
      where original.organization_id=p_organization_id and original.connection_id=p_connection_id
        and original.contact_id=incoming_contact_id and original.provider_message_id=msg_id
        and original.direction='inbound' and original.message_type in ('unsupported','unknown')
        and private.whatsapp_compact_missing_body(original.body) in ('[unsupported message]','[unknown message]');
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
end $function$;

create or replace function public.whatsapp_log_quoted_reply(
  p_organization_id uuid, p_connection_id uuid, p_to text, p_provider_id text,
  p_body text, p_type text, p_parent_id uuid
) returns uuid language plpgsql security definer set search_path = '' as $reply$
declare parent_provider text; saved uuid; recipient uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Forbidden' using errcode='42501';
  end if;
  select m.provider_message_id,c.id into parent_provider,recipient
    from public.whatsapp_messages m
    join public.whatsapp_contacts c on c.id=m.contact_id and c.connection_id=m.connection_id
      and c.organization_id=m.organization_id
    where m.organization_id=p_organization_id and m.connection_id=p_connection_id
      and m.id=p_parent_id and c.wa_id=p_to and m.status<>'failed'
      and m.provider_message_id<>p_provider_id;
  if coalesce(parent_provider,'')='' then raise exception 'Reply target unavailable' using errcode='P0002'; end if;
  saved := public.whatsapp_message_log_outbound(p_organization_id,p_connection_id,p_to,
    p_provider_id,left(p_body,4000),p_type);
  update public.whatsapp_messages m set reply_to_provider_id=parent_provider
    where m.id=saved and m.organization_id=p_organization_id and m.connection_id=p_connection_id
    and m.direction='outbound' and m.contact_id=recipient
    and (m.reply_to_provider_id is null or m.reply_to_provider_id=parent_provider);
  if not found then raise exception 'Reply target mismatch' using errcode='22023'; end if;
  return saved;
end $reply$;
revoke all on function public.whatsapp_log_quoted_reply(uuid,uuid,text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.whatsapp_log_quoted_reply(uuid,uuid,text,text,text,text,uuid) to service_role;

create or replace function private.whatsapp_quote(p_id text,p_org uuid,p_line uuid,p_wa text)
returns jsonb language sql stable set search_path = '' as $quote$
  select jsonb_build_object('reply_to',jsonb_build_object(
      'id',parent.id,'direction',parent.direction,'type',parent.message_type,
      'body',case when parent.message_type in ('unsupported','unknown') then private.whatsapp_compact_missing_body(parent.body)
        when parent.message_type='text' then left(parent.body,320) else parent.body end))
  from public.whatsapp_messages m
  join public.whatsapp_contacts c on c.id=m.contact_id and c.organization_id=m.organization_id
    and c.connection_id=m.connection_id and c.wa_id=p_wa
  join public.whatsapp_messages parent on parent.organization_id=m.organization_id
    and parent.connection_id=m.connection_id and parent.contact_id=m.contact_id
    and parent.provider_message_id=m.reply_to_provider_id and parent.id<>m.id
  where m.id=case when p_id ~ '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' then p_id::uuid end
    and m.organization_id=p_org and (p_line is null or m.connection_id=p_line);
$quote$;
revoke all on function private.whatsapp_quote(text,uuid,uuid,text) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.whatsapp_workspace_read(p_organization_id uuid, p_section text DEFAULT 'inbox'::text, p_connection_id uuid DEFAULT NULL::uuid, p_wa_id text DEFAULT NULL::text, p_search text DEFAULT ''::text, p_page integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
  if auth.uid() is null or not private.has_permission(p_organization_id,'automation.view') then
    raise exception 'Forbidden' using errcode='42501';
  end if;
  if p_section is null or p_section not in ('inbox','contacts','thread','automations')
    or p_page is null or p_page not between 1 and 10000 then
    raise exception 'Invalid WhatsApp workspace query' using errcode='22023';
  end if;
  if p_section='thread' then
    if p_wa_id is null or p_wa_id !~ '^[0-9]{5,32}$' then
      raise exception 'Invalid contact' using errcode='22023';
    end if;
    select jsonb_build_object(
      'contact',(select jsonb_build_object(
        'id',c.id,'wa_id',c.wa_id,'name',c.display_name,
        'opted_out',c.opted_out_at is not null,
        'template_opted_in_at',c.template_opted_in_at,'template_opt_in_source',c.template_opt_in_source,
        'last_message_at',c.last_message_at,'conversation_updated_at',c.updated_at
      ) from public.whatsapp_contacts c
        where c.organization_id=p_organization_id and c.wa_id=p_wa_id
          and (p_connection_id is null or c.connection_id=p_connection_id)
        order by c.last_message_at desc,c.id limit 1),
      'rows',coalesce((select jsonb_agg(to_jsonb(e) || coalesce(private.whatsapp_quote(e.id,p_organization_id,p_connection_id,p_wa_id),'{}'::jsonb) order by e.occurred_at,e.id)
        from (select * from private.whatsapp_conversation_events(p_organization_id,p_connection_id,p_wa_id)
          order by occurred_at desc,id desc limit 100) e),'[]'::jsonb)
    ) into result;
  elsif p_section='automations' then
    select jsonb_build_object('rows',coalesce(jsonb_agg(jsonb_build_object(
      'id',r.id,'version',r.version,'connection_id',r.connection_id,'name',r.name,
      'trigger_type',r.trigger_type,'keyword',r.keyword,'reply_text',r.reply_text,
      'status',r.status,'created_at',r.created_at,'updated_at',r.updated_at
    ) order by r.updated_at desc),'[]'::jsonb)) into result
    from public.whatsapp_automation_rules r
    where r.organization_id=p_organization_id and (p_connection_id is null or r.connection_id=p_connection_id);
  else
    select jsonb_build_object(
      'rows',coalesce((select jsonb_agg(jsonb_build_object(
        'id',c.id,'wa_id',c.wa_id,'name',c.display_name,'opted_out',c.opted_out_at is not null,
        'template_opted_in_at',c.template_opted_in_at,'template_opt_in_source',c.template_opt_in_source,
        'last_message_at',c.last_message_at,'conversation_updated_at',c.updated_at,'last_read_at',c.last_read_at,
        'unread',coalesce(last_in.direction='inbound' and last_in.occurred_at>coalesce(c.last_read_at,'-infinity'::timestamptz),false),
        'last_message',coalesce(last_in.body,''),'last_direction',coalesce(last_in.direction,''),
        'last_status',coalesce(last_in.status,''),'last_type',coalesce(last_in.type,''),'last_call',last_in.call
      ) order by c.last_message_at desc,c.id)
      from (select c.* from public.whatsapp_contacts c
        where c.organization_id=p_organization_id and (p_connection_id is null or c.connection_id=p_connection_id)
          and (p_section <> 'inbox' or exists(select 1 from public.whatsapp_messages m
            where m.organization_id=c.organization_id and m.connection_id=c.connection_id and m.contact_id=c.id)
            or exists(select 1 from public.whatsapp_calls k where k.organization_id=c.organization_id
              and k.connection_id=c.connection_id and k.customer_wa_id=c.wa_id))
          and (p_search='' or c.wa_id ilike '%'||p_search||'%' or c.display_name ilike '%'||p_search||'%')
        order by c.last_message_at desc,c.id limit 25 offset ((p_page-1)*25)) c
      left join lateral (
        select * from private.whatsapp_conversation_events(c.organization_id,c.connection_id,c.wa_id)
        order by occurred_at desc,id desc limit 1
      ) last_in on true),'[]'::jsonb),
      'total',(select count(*) from public.whatsapp_contacts c
        where c.organization_id=p_organization_id and (p_connection_id is null or c.connection_id=p_connection_id)
          and (p_section <> 'inbox' or exists(select 1 from public.whatsapp_messages m
            where m.organization_id=c.organization_id and m.connection_id=c.connection_id and m.contact_id=c.id)
            or exists(select 1 from public.whatsapp_calls k where k.organization_id=c.organization_id
              and k.connection_id=c.connection_id and k.customer_wa_id=c.wa_id))
          and (p_search='' or c.wa_id ilike '%'||p_search||'%' or c.display_name ilike '%'||p_search||'%')),
      'unread',(select count(*) from public.whatsapp_contacts c
        where c.organization_id=p_organization_id and (p_connection_id is null or c.connection_id=p_connection_id)
          and (exists(select 1 from public.whatsapp_messages m where m.organization_id=c.organization_id
            and m.connection_id=c.connection_id and m.contact_id=c.id and m.direction='inbound'
            and m.occurred_at>coalesce(c.last_read_at,'-infinity'::timestamptz))
            or exists(select 1 from public.whatsapp_calls k where k.organization_id=c.organization_id
              and k.connection_id=c.connection_id and k.customer_wa_id=c.wa_id and k.direction='USER_INITIATED'
              and k.started_at>coalesce(c.last_read_at,'-infinity'::timestamptz))))
    ) into result;
  end if;
  return coalesce(result,jsonb_build_object('rows','[]'::jsonb,'total',0,'unread',0));
end $function$;

CREATE OR REPLACE FUNCTION public.whatsapp_conversation_history(p_organization_id uuid, p_connection_id uuid, p_wa_id text, p_before text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  contact jsonb;
  anchor_time timestamptz;
  cursor_id text := lower(nullif(p_before,''));
  result jsonb;
begin
  if auth.uid() is null or not private.has_permission(p_organization_id,'automation.view') then
    raise exception 'Forbidden' using errcode='42501';
  end if;
  if p_connection_id is null or p_wa_id is null or p_wa_id !~ '^[0-9]{5,32}$'
    or (cursor_id is not null and cursor_id !~ '^(call:)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') then
    raise exception 'Invalid conversation query' using errcode='22023';
  end if;
  select jsonb_build_object('wa_id',c.wa_id,'name',c.display_name)
    into contact from public.whatsapp_contacts c
    where c.organization_id=p_organization_id and c.connection_id=p_connection_id and c.wa_id=p_wa_id;
  if contact is null then raise exception 'Contact not found' using errcode='P0002'; end if;
  if cursor_id is not null then
    select e.occurred_at into anchor_time
    from private.whatsapp_conversation_events(p_organization_id,p_connection_id,p_wa_id) e
    where e.id=cursor_id;
    if anchor_time is null then raise exception 'Event not found' using errcode='P0002'; end if;
  end if;
  with page as materialized (
    select e.* from private.whatsapp_conversation_events(p_organization_id,p_connection_id,p_wa_id) e
    where cursor_id is null or (e.occurred_at,e.id)<(anchor_time,cursor_id)
    order by e.occurred_at desc,e.id desc limit 101
  ), visible as (
    select * from page order by occurred_at desc,id desc limit 100
  )
  select jsonb_build_object(
    'contact',contact,
    'rows',coalesce((select jsonb_agg(to_jsonb(v) || coalesce(private.whatsapp_quote(v.id,p_organization_id,p_connection_id,p_wa_id),'{}'::jsonb) order by v.occurred_at,v.id) from visible v),'[]'::jsonb),
    'older',case when (select count(*) from page)>100 then
      (select id from visible order by occurred_at,id limit 1) else '' end
  ) into result;
  return result;
end $function$;

-- Recover references present in retained events for that same sender.
with links as (
  select distinct on (m.id) m.id, item.v#>>'{context,id}' as provider
  from public.whatsapp_webhook_events e
  join public.whatsapp_business_connections l on l.organization_id=e.organization_id and l.waba_id=e.waba_id
    and l.phone_number_id=e.payload#>>'{change,value,metadata,phone_number_id}'
  cross join lateral jsonb_array_elements(case when jsonb_typeof(e.payload#>'{change,value,messages}')='array'
    then e.payload#>'{change,value,messages}' else '[]'::jsonb end) item(v)
  join public.whatsapp_messages m on m.organization_id=l.organization_id and m.connection_id=l.id
    and m.provider_message_id=item.v->>'id' and m.direction='inbound' and m.reply_to_provider_id is null
  join public.whatsapp_contacts c on c.organization_id=l.organization_id and c.connection_id=l.id
    and c.id=m.contact_id and c.wa_id=item.v->>'from'
  join public.whatsapp_messages parent on parent.organization_id=m.organization_id
    and parent.connection_id=l.id and parent.contact_id=c.id and parent.id<>m.id
    and parent.provider_message_id=item.v#>>'{context,id}'
  where e.expires_at>now() and length(item.v#>>'{context,id}') between 1 and 512
  order by m.id,e.received_at desc,e.id
)
update public.whatsapp_messages m set reply_to_provider_id=links.provider
from links where m.id=links.id and m.reply_to_provider_id is null;
commit;
