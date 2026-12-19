begin;

-- Calls remain the authoritative records. Contacts are only the conversation
-- index: creating one here does not record a message or grant template opt-in.
create index whatsapp_calls_conversation
  on public.whatsapp_calls(organization_id, connection_id, customer_wa_id, started_at desc, id desc)
  where customer_wa_id <> '';

create function private.whatsapp_call_contact_sync()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.customer_wa_id !~ '^[0-9]{5,32}$' then return new; end if;
  if tg_op = 'UPDATE' and
    (new.organization_id, new.connection_id, new.customer_wa_id, new.direction,
     new.status, new.started_at, new.answered_at, new.ended_at, new.duration_seconds)
    is not distinct from
    (old.organization_id, old.connection_id, old.customer_wa_id, old.direction,
     old.status, old.started_at, old.answered_at, old.ended_at, old.duration_seconds)
  then return new; end if;

  insert into public.whatsapp_contacts(
    organization_id, connection_id, wa_id, last_message_at, updated_at
  ) values (
    new.organization_id, new.connection_id, new.customer_wa_id,
    greatest(new.started_at, new.answered_at, new.ended_at), now()
  )
  on conflict (organization_id, connection_id, wa_id) do update set
    last_message_at = greatest(whatsapp_contacts.last_message_at, excluded.last_message_at),
    updated_at = now();
  return new;
end $$;

revoke all on function private.whatsapp_call_contact_sync() from public, anon, authenticated;
create trigger whatsapp_call_contact_sync
  after insert or update on public.whatsapp_calls
  for each row execute function private.whatsapp_call_contact_sync();

-- Restore call-only conversations, including historical missed calls. The
-- scoped unique key prevents duplicate contacts; existing names and consent
-- fields are deliberately preserved. Call rows themselves are never copied.
create function private.whatsapp_call_contacts_backfill()
returns void language sql set search_path = '' as $$
insert into public.whatsapp_contacts(
  organization_id, connection_id, wa_id, last_message_at, updated_at
)
select organization_id, connection_id, customer_wa_id,
  max(greatest(started_at, answered_at, ended_at)), now()
from public.whatsapp_calls
where customer_wa_id ~ '^[0-9]{5,32}$'
group by organization_id, connection_id, customer_wa_id
on conflict (organization_id, connection_id, wa_id) do update set
  last_message_at = greatest(whatsapp_contacts.last_message_at, excluded.last_message_at),
  updated_at = now();
$$;
revoke all on function private.whatsapp_call_contacts_backfill() from public, anon, authenticated;
select private.whatsapp_call_contacts_backfill();

-- Internal projection only. The public read RPCs below authorize the caller;
-- neither this helper nor raw call metadata is exposed to application roles.
create function private.whatsapp_conversation_events(
  p_organization_id uuid, p_connection_id uuid, p_wa_id text
) returns table(
  id text, provider_id text, direction text, type text, body text, status text,
  error_code text, occurred_at timestamptz, call jsonb
)
language sql stable set search_path = '' as $$
  select m.id::text, m.provider_message_id, m.direction, m.message_type,
    m.body, m.status, m.error_code, m.occurred_at, null::jsonb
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
$$;
revoke all on function private.whatsapp_conversation_events(uuid,uuid,text) from public, anon, authenticated;

create function public.whatsapp_conversation_history(
  p_organization_id uuid,
  p_connection_id uuid,
  p_wa_id text,
  p_before text default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
    'rows',coalesce((select jsonb_agg(to_jsonb(v) order by v.occurred_at,v.id) from visible v),'[]'::jsonb),
    'older',case when (select count(*) from page)>100 then
      (select id from visible order by occurred_at,id limit 1) else '' end
  ) into result;
  return result;
end $$;
revoke all on function public.whatsapp_conversation_history(uuid,uuid,text,text) from public, anon;
grant execute on function public.whatsapp_conversation_history(uuid,uuid,text,text) to authenticated;

create or replace function public.whatsapp_workspace_read(
  p_organization_id uuid,
  p_section text default 'inbox',
  p_connection_id uuid default null,
  p_wa_id text default null,
  p_search text default '',
  p_page integer default 1
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
      'rows',coalesce((select jsonb_agg(to_jsonb(e) order by e.occurred_at,e.id)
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
end $$;

-- Meta's service-window rule uses actual call initiation/acceptance, not a
-- conversation's display timestamp. Neither contact backfill nor repeated
-- delivery can reopen an expired window. Opt-out remains authoritative.
-- https://developers.facebook.com/documentation/business-messaging/whatsapp/calling/pricing
create or replace function public.whatsapp_window_open(
  p_organization_id uuid,p_connection_id uuid,p_wa_id text
) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.has_permission(p_organization_id,'automation.view') then
    raise exception 'Forbidden' using errcode='42501';
  end if;
  return exists(
    select 1 from public.whatsapp_contacts c
    where c.organization_id=p_organization_id and c.connection_id=p_connection_id
      and c.wa_id=p_wa_id and c.opted_out_at is null
      and (exists(select 1 from public.whatsapp_messages m
        where m.organization_id=c.organization_id and m.connection_id=c.connection_id and m.contact_id=c.id
          and m.direction='inbound' and m.occurred_at>now()-interval '24 hours')
        or exists(select 1 from public.whatsapp_calls k
          where k.organization_id=c.organization_id and k.connection_id=c.connection_id and k.customer_wa_id=c.wa_id
            and ((k.direction='USER_INITIATED' and k.started_at>now()-interval '24 hours')
              or (k.direction='BUSINESS_INITIATED' and k.answered_at>now()-interval '24 hours'))))
  );
end $$;

-- Keep existing call-history behavior and add the canonical contact name.
create or replace function public.whatsapp_call_history(
  p_organization_id uuid,p_connection_id uuid,p_limit integer default 50
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare result jsonb;
begin
  perform private.require_permission(p_organization_id,'automation.view');
  if p_limit not between 1 and 200 then
    raise exception 'Invalid history limit' using errcode='22023';
  end if;
  select jsonb_build_object('rows',coalesce(jsonb_agg(jsonb_build_object(
    'id',x.id,'callId',x.provider_call_id,'direction',x.direction,'waId',x.customer_wa_id,
    'customerName',coalesce(x.customer_name,''),'signaling',x.signaling,'status',x.status,
    'agentName',coalesce(x.agent_name,''),'startedAt',x.started_at,'answeredAt',x.answered_at,
    'endedAt',x.ended_at,'durationSeconds',x.duration_seconds,'disposition',x.disposition,'notes',x.notes
  ) order by x.started_at desc,x.id desc),'[]'::jsonb)) into result
  from (
    select c.*,p.full_name agent_name,contact.display_name customer_name
    from public.whatsapp_calls c
    left join public.profiles p on p.id=c.assigned_user_id
    left join public.whatsapp_contacts contact on contact.organization_id=c.organization_id
      and contact.connection_id=c.connection_id and contact.wa_id=c.customer_wa_id
    where c.organization_id=p_organization_id and c.connection_id=p_connection_id
    order by c.started_at desc,c.id desc limit p_limit
  ) x;
  return result;
end $$;

-- Queue payloads use the same canonical, tenant-scoped customer name without
-- changing the existing claim/presence logic or locking permission check.
do $$
declare
  definition text := pg_get_functiondef('public.whatsapp_call_queue(uuid,uuid)'::regprocedure);
  needle text := $needle$'waId', c.customer_wa_id,$needle$;
begin
  if position(needle in definition)=0 then
    raise exception 'Expected WhatsApp call queue customer field was not found';
  end if;
  execute replace(definition,needle,$replacement$'waId', c.customer_wa_id,
        'customerName', coalesce((select contact.display_name from public.whatsapp_contacts contact
          where contact.organization_id=c.organization_id and contact.connection_id=c.connection_id
            and contact.wa_id=c.customer_wa_id), ''),$replacement$);
end $$;

commit;
