-- A previously cached web client prints structured diagnostics in a preformatted
-- block. Keep those diagnostics in storage and send the compact form that both
-- clients understand. Inbox, thread and Android history share this read path.
begin;

create or replace function private.whatsapp_compact_missing_body(p_body text)
returns text language plpgsql immutable strict set search_path = '' as $compact$
declare
  message jsonb;
  compact constant text := '[unsupported message]';
begin
  if not starts_with(p_body,'[[WA_JSON:unsupported]]') and not starts_with(p_body,'[[WA_JSON:unknown]]') then
    return p_body;
  end if;
  begin
    message := substring(p_body from position(']]' in p_body)+2)::jsonb;
  exception when invalid_text_representation or numeric_value_out_of_range or untranslatable_character then
    return compact;
  end;
  -- Only remove the envelope when its contents consist entirely of metadata.
  -- Never fold a caption, body, link, or future structured answer into an error.
  if jsonb_typeof(message) is distinct from 'object' then return compact; end if;
  if coalesce(jsonb_typeof(message->'unsupported'),'object') <> 'object'
    or coalesce(jsonb_typeof(message->'unknown'),'object') <> 'object' then
    return p_body;
  end if;
  if (message - array['type','errors','unsupported','unknown','from','from_user_id','timestamp','id','context'])='{}'::jsonb
    and (coalesce(message->'unsupported','{}'::jsonb) - array['type','raw_type'])='{}'::jsonb
    and (coalesce(message->'unknown','{}'::jsonb) - array['type','raw_type'])='{}'::jsonb then
    return compact;
  end if;
  return p_body;
end $compact$;
revoke all on function private.whatsapp_compact_missing_body(text) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.whatsapp_conversation_events(p_organization_id uuid, p_connection_id uuid, p_wa_id text)
 RETURNS TABLE(id text, provider_id text, direction text, type text, body text, status text, error_code text, occurred_at timestamp with time zone, call jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select m.id::text, m.provider_message_id, m.direction, m.message_type,
    case when m.direction='inbound' and m.message_type in ('unsupported','unknown')
      then private.whatsapp_compact_missing_body(m.body) else m.body end,
    m.status, m.error_code, m.occurred_at, null::jsonb
  from public.whatsapp_messages m
  join public.whatsapp_contacts c
    on c.organization_id=m.organization_id and c.connection_id=m.connection_id and c.id=m.contact_id
  where m.organization_id=p_organization_id and c.wa_id=p_wa_id
    and (p_connection_id is null or m.connection_id=p_connection_id)
  union all
  select 'call:'||c.id::text, c.provider_call_id,
    case when c.direction='USER_INITIATED' then 'inbound' else 'outbound' end,
    'call',
    case c.status
      when 'missed' then 'Missed '
      when 'declined' then 'Declined '
      when 'failed' then 'Failed '
      else ''
    end || case when c.direction='USER_INITIATED' then 'Incoming call' else 'Outgoing call' end,
    c.status, '', c.started_at,
    jsonb_build_object(
      'id',c.id,'direction',c.direction,'status',c.status,
      'duration_seconds',c.duration_seconds,'started_at',c.started_at,
      'answered_at',c.answered_at,'ended_at',c.ended_at
    )
  from public.whatsapp_calls c
  where c.organization_id=p_organization_id and c.customer_wa_id=p_wa_id
    and (p_connection_id is null or c.connection_id=p_connection_id);
$function$;

commit;
