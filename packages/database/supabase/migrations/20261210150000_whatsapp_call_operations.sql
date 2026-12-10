begin;

create table public.whatsapp_calls (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  connection_id uuid not null,
  provider_call_id text not null check (length(provider_call_id) between 5 and 256),
  direction text not null check (direction in ('USER_INITIATED','BUSINESS_INITIATED')),
  customer_wa_id text not null default '' check (customer_wa_id = '' or customer_wa_id ~ '^[0-9]{5,32}$'),
  signaling text not null default 'graph' check (signaling in ('graph','sip')),
  status text not null default 'ringing' check (
    status in ('ringing','dialing','claimed','connected','declined','missed','failed','ended')
  ),
  last_event text not null default '',
  assigned_user_id uuid references public.profiles(id) on delete set null,
  claimed_at timestamptz,
  started_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer not null default 0 check (duration_seconds between 0 and 86400),
  disposition text not null default '' check (length(disposition) <= 80),
  notes text not null default '' check (length(notes) <= 2000),
  push_notified_at timestamptz,
  metadata jsonb not null default '{}'::jsonb check (
    jsonb_typeof(metadata) = 'object' and octet_length(metadata::text) <= 16000
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, connection_id, provider_call_id),
  foreign key (organization_id, connection_id)
    references public.whatsapp_business_connections(organization_id, id) on delete cascade
);

create index whatsapp_calls_history
  on public.whatsapp_calls(organization_id, connection_id, started_at desc, id);
create index whatsapp_calls_queue
  on public.whatsapp_calls(organization_id, connection_id, status, started_at desc)
  where ended_at is null;

create table public.whatsapp_call_agent_presence (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  connection_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'available' check (status in ('available','busy','offline')),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, connection_id, user_id),
  foreign key (organization_id, connection_id)
    references public.whatsapp_business_connections(organization_id, id) on delete cascade,
  foreign key (organization_id, user_id)
    references public.organization_memberships(organization_id, user_id) on delete cascade
);

create index whatsapp_call_agents_live
  on public.whatsapp_call_agent_presence(organization_id, connection_id, status, last_seen_at desc);

create table public.whatsapp_call_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  connection_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null check (length(endpoint) between 20 and 2048),
  p256dh text not null check (length(p256dh) between 40 and 512),
  auth_secret text not null check (length(auth_secret) between 8 and 256),
  user_agent text not null default '' check (length(user_agent) <= 500),
  expires_at timestamptz,
  last_success_at timestamptz,
  last_failure_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, connection_id, endpoint),
  foreign key (organization_id, connection_id)
    references public.whatsapp_business_connections(organization_id, id) on delete cascade,
  foreign key (organization_id, user_id)
    references public.organization_memberships(organization_id, user_id) on delete cascade
);

create index whatsapp_call_push_delivery
  on public.whatsapp_call_push_subscriptions(organization_id, connection_id, updated_at desc);

do $$ declare t text; begin
  foreach t in array array[
    'whatsapp_calls',
    'whatsapp_call_agent_presence',
    'whatsapp_call_push_subscriptions'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

create function public.whatsapp_call_event_ingest(
  p_organization_id uuid,
  p_connection_id uuid,
  p_call jsonb,
  p_signaling text default 'graph'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  provider_id text := coalesce(p_call->>'id', '');
  event_name text := lower(coalesce(p_call->>'event', p_call->>'status', ''));
  call_direction text := upper(coalesce(p_call->>'direction', ''));
  from_id text := regexp_replace(coalesce(p_call->>'from', ''), '^[+]', '');
  to_id text := regexp_replace(coalesce(p_call->>'to', ''), '^[+]', '');
  customer_id text;
  event_time timestamptz;
  next_status text;
  is_answer boolean := false;
  is_end boolean := false;
  is_terminal boolean := false;
  should_notify boolean := false;
  row_id uuid;
  duration_value integer := 0;
  session_type text := lower(coalesce(p_call->'session'->>'sdp_type', ''));
begin
  if auth.role() <> 'service_role' then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if provider_id !~ '^[A-Za-z0-9._:-]{5,256}$'
     or call_direction not in ('USER_INITIATED','BUSINESS_INITIATED')
     or p_signaling not in ('graph','sip') then
    raise exception 'Invalid WhatsApp call event' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.whatsapp_business_connections c
    where c.organization_id = p_organization_id and c.id = p_connection_id
  ) then
    raise exception 'Connection not found' using errcode = 'P0002';
  end if;

  customer_id := case when call_direction = 'USER_INITIATED' then from_id else to_id end;
  if customer_id !~ '^[0-9]{5,32}$' then customer_id := ''; end if;
  event_time := to_timestamp(case
    when coalesce(p_call->>'timestamp', '') ~ '^[0-9]+(?:\.[0-9]+)?$'
      then (p_call->>'timestamp')::double precision
    else extract(epoch from now())
  end);
  duration_value := greatest(0, least(86400,
    case when coalesce(p_call->>'duration', '') ~ '^[0-9]+$'
      then (p_call->>'duration')::integer else 0 end
  ));
  is_answer := event_name in ('accept','accepted','connected')
    or (event_name = 'connect' and call_direction = 'BUSINESS_INITIATED' and session_type = 'answer');
  is_end := event_name in ('terminate','terminated','end','ended');
  is_terminal := is_end or event_name in (
    'reject','rejected','decline','declined','failed','failure'
  );
  next_status := case
    when event_name in ('reject','rejected','decline','declined') then 'declined'
    when event_name in ('failed','failure') then 'failed'
    when is_end then 'ended'
    when is_answer then 'connected'
    when call_direction = 'BUSINESS_INITIATED' then 'dialing'
    else 'ringing'
  end;

  insert into public.whatsapp_calls (
    organization_id, connection_id, provider_call_id, direction,
    customer_wa_id, signaling, status, last_event, started_at,
    answered_at, ended_at, duration_seconds, metadata
  ) values (
    p_organization_id, p_connection_id, provider_id, call_direction,
    customer_id, p_signaling, next_status, event_name, event_time,
    case when is_answer then event_time end,
    case when is_terminal then event_time end,
    duration_value,
    jsonb_build_object('last_event', p_call)
  )
  on conflict (organization_id, connection_id, provider_call_id) do update set
    customer_wa_id = case when excluded.customer_wa_id <> '' then excluded.customer_wa_id else whatsapp_calls.customer_wa_id end,
    signaling = whatsapp_calls.signaling,
    status = case
      when whatsapp_calls.ended_at is not null then whatsapp_calls.status
      when excluded.status = 'ended' and whatsapp_calls.answered_at is null and whatsapp_calls.direction = 'USER_INITIATED' then 'missed'
      when whatsapp_calls.assigned_user_id is not null and excluded.status = 'ringing' then whatsapp_calls.status
      else excluded.status
    end,
    last_event = excluded.last_event,
    answered_at = coalesce(whatsapp_calls.answered_at, excluded.answered_at),
    ended_at = coalesce(whatsapp_calls.ended_at, excluded.ended_at),
    duration_seconds = case
      when excluded.duration_seconds > 0 then excluded.duration_seconds
      when excluded.ended_at is not null and whatsapp_calls.answered_at is not null
        then greatest(0, least(86400, extract(epoch from excluded.ended_at - whatsapp_calls.answered_at)::integer))
      else whatsapp_calls.duration_seconds
    end,
    metadata = jsonb_build_object('last_event', p_call),
    updated_at = now()
  returning id into row_id;

  if call_direction = 'USER_INITIATED'
     and event_name = 'connect'
     and not is_end then
    update public.whatsapp_calls set push_notified_at = now(), updated_at = now()
    where id = row_id and push_notified_at is null
    returning true into should_notify;
  end if;

  return jsonb_build_object('id', row_id, 'notify', coalesce(should_notify, false));
end;
$$;

create function public.whatsapp_call_claim(
  p_organization_id uuid,
  p_connection_id uuid,
  p_provider_call_id text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  perform private.require_permission(p_organization_id, 'automation.manage');
  if p_provider_call_id !~ '^[A-Za-z0-9._:-]{5,256}$' then
    raise exception 'Invalid call' using errcode = '22023';
  end if;

  update public.whatsapp_calls c set
    assigned_user_id = auth.uid(),
    claimed_at = coalesce(c.claimed_at, now()),
    status = case when c.status = 'ringing' then 'claimed' else c.status end,
    updated_at = now()
  where c.organization_id = p_organization_id
    and c.connection_id = p_connection_id
    and c.provider_call_id = p_provider_call_id
    and c.ended_at is null
    and (
      c.assigned_user_id is null
      or c.assigned_user_id = auth.uid()
      or not exists (
        select 1 from public.whatsapp_call_agent_presence p
        where p.organization_id = c.organization_id
          and p.connection_id = c.connection_id
          and p.user_id = c.assigned_user_id
          and p.status in ('available','busy')
          and p.last_seen_at > now() - interval '45 seconds'
      )
    )
  returning jsonb_build_object(
    'claimed', true,
    'callId', c.provider_call_id,
    'assignedUserId', c.assigned_user_id
  ) into result;

  if result is not null then return result; end if;
  select jsonb_build_object(
    'claimed', false,
    'callId', c.provider_call_id,
    'assignedUserId', c.assigned_user_id,
    'assignedName', coalesce(p.full_name, 'Another agent')
  ) into result
  from public.whatsapp_calls c
  left join public.profiles p on p.id = c.assigned_user_id
  where c.organization_id = p_organization_id
    and c.connection_id = p_connection_id
    and c.provider_call_id = p_provider_call_id;
  return coalesce(result, jsonb_build_object('claimed', false, 'missing', true));
end;
$$;

create function public.whatsapp_call_release(
  p_organization_id uuid,
  p_connection_id uuid,
  p_provider_call_id text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare changed integer;
begin
  perform private.require_permission(p_organization_id, 'automation.manage');
  update public.whatsapp_calls set
    assigned_user_id = null,
    claimed_at = null,
    status = case when status = 'claimed' then 'ringing' else status end,
    updated_at = now()
  where organization_id = p_organization_id
    and connection_id = p_connection_id
    and provider_call_id = p_provider_call_id
    and assigned_user_id = auth.uid()
    and answered_at is null
    and ended_at is null;
  get diagnostics changed = row_count;
  return changed = 1;
end;
$$;

create function public.whatsapp_call_agent_heartbeat(
  p_organization_id uuid,
  p_connection_id uuid,
  p_status text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_permission(p_organization_id, 'automation.manage');
  if p_status not in ('available','busy','offline') then
    raise exception 'Invalid agent status' using errcode = '22023';
  end if;
  insert into public.whatsapp_call_agent_presence(
    organization_id, connection_id, user_id, status, last_seen_at, updated_at
  ) values (
    p_organization_id, p_connection_id, auth.uid(), p_status, now(), now()
  )
  on conflict (organization_id, connection_id, user_id) do update set
    status = excluded.status,
    last_seen_at = excluded.last_seen_at,
    updated_at = now();
end;
$$;

create function public.whatsapp_call_queue(
  p_organization_id uuid,
  p_connection_id uuid
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  perform private.require_permission(p_organization_id, 'automation.manage');
  select jsonb_build_object(
    'calls', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'callId', c.provider_call_id,
        'direction', c.direction,
        'waId', c.customer_wa_id,
        'signaling', c.signaling,
        'status', c.status,
        'assignedUserId', c.assigned_user_id,
        'assignedName', coalesce(p.full_name, ''),
        'assignedToMe', c.assigned_user_id = auth.uid(),
        'startedAt', c.started_at,
        'claimedAt', c.claimed_at
      ) order by c.started_at asc)
      from public.whatsapp_calls c
      left join public.profiles p on p.id = c.assigned_user_id
      where c.organization_id = p_organization_id
        and c.connection_id = p_connection_id
        and c.ended_at is null
        and c.started_at > now() - interval '4 hours'
    ), '[]'::jsonb),
    'agents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'userId', a.user_id,
        'name', coalesce(p.full_name, 'Agent'),
        'status', case
          when a.last_seen_at <= now() - interval '45 seconds' then 'offline'
          else a.status
        end,
        'lastSeenAt', a.last_seen_at,
        'me', a.user_id = auth.uid()
      ) order by p.full_name, a.user_id)
      from public.whatsapp_call_agent_presence a
      left join public.profiles p on p.id = a.user_id
      where a.organization_id = p_organization_id
        and a.connection_id = p_connection_id
        and a.last_seen_at > now() - interval '24 hours'
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

create function public.whatsapp_call_history(
  p_organization_id uuid,
  p_connection_id uuid,
  p_limit integer default 50
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  perform private.require_permission(p_organization_id, 'automation.view');
  if p_limit not between 1 and 200 then
    raise exception 'Invalid history limit' using errcode = '22023';
  end if;
  select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id,
    'callId', x.provider_call_id,
    'direction', x.direction,
    'waId', x.customer_wa_id,
    'signaling', x.signaling,
    'status', x.status,
    'agentName', coalesce(x.agent_name, ''),
    'startedAt', x.started_at,
    'answeredAt', x.answered_at,
    'endedAt', x.ended_at,
    'durationSeconds', x.duration_seconds,
    'disposition', x.disposition,
    'notes', x.notes
  ) order by x.started_at desc), '[]'::jsonb)) into result
  from (
    select c.*, p.full_name agent_name
    from public.whatsapp_calls c
    left join public.profiles p on p.id = c.assigned_user_id
    where c.organization_id = p_organization_id
      and c.connection_id = p_connection_id
    order by c.started_at desc, c.id desc
    limit p_limit
  ) x;
  return result;
end;
$$;

create function public.whatsapp_call_disposition(
  p_organization_id uuid,
  p_connection_id uuid,
  p_provider_call_id text,
  p_disposition text,
  p_notes text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_permission(p_organization_id, 'automation.manage');
  if length(trim(p_disposition)) > 80 or length(p_notes) > 2000 then
    raise exception 'Invalid call notes' using errcode = '22023';
  end if;
  update public.whatsapp_calls set
    disposition = trim(p_disposition), notes = p_notes, updated_at = now()
  where organization_id = p_organization_id
    and connection_id = p_connection_id
    and provider_call_id = p_provider_call_id;
  if not found then raise exception 'Call not found' using errcode = 'P0002'; end if;
end;
$$;

create function public.whatsapp_call_push_save(
  p_organization_id uuid,
  p_connection_id uuid,
  p_endpoint text,
  p_p256dh text,
  p_auth_secret text,
  p_user_agent text default ''
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare result uuid;
begin
  perform private.require_permission(p_organization_id, 'automation.manage');
  if p_endpoint !~ '^https://'
     or length(p_endpoint) not between 20 and 2048
     or length(p_p256dh) not between 40 and 512
     or length(p_auth_secret) not between 8 and 256
     or length(p_user_agent) > 500 then
    raise exception 'Invalid push subscription' using errcode = '22023';
  end if;
  insert into public.whatsapp_call_push_subscriptions(
    organization_id, connection_id, user_id, endpoint, p256dh,
    auth_secret, user_agent, updated_at
  ) values (
    p_organization_id, p_connection_id, auth.uid(), p_endpoint, p_p256dh,
    p_auth_secret, p_user_agent, now()
  )
  on conflict (organization_id, connection_id, endpoint) do update set
    user_id = excluded.user_id,
    p256dh = excluded.p256dh,
    auth_secret = excluded.auth_secret,
    user_agent = excluded.user_agent,
    updated_at = now()
  returning id into result;
  return result;
end;
$$;

create function public.whatsapp_call_push_delete(
  p_organization_id uuid,
  p_endpoint text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_permission(p_organization_id, 'automation.manage');
  delete from public.whatsapp_call_push_subscriptions
  where organization_id = p_organization_id
    and user_id = auth.uid()
    and endpoint = p_endpoint;
end;
$$;

revoke all on function public.whatsapp_call_event_ingest(uuid,uuid,jsonb,text) from public, anon, authenticated;
grant execute on function public.whatsapp_call_event_ingest(uuid,uuid,jsonb,text) to service_role;

revoke all on function public.whatsapp_call_claim(uuid,uuid,text) from public, anon;
revoke all on function public.whatsapp_call_release(uuid,uuid,text) from public, anon;
revoke all on function public.whatsapp_call_agent_heartbeat(uuid,uuid,text) from public, anon;
revoke all on function public.whatsapp_call_queue(uuid,uuid) from public, anon;
revoke all on function public.whatsapp_call_history(uuid,uuid,integer) from public, anon;
revoke all on function public.whatsapp_call_disposition(uuid,uuid,text,text,text) from public, anon;
revoke all on function public.whatsapp_call_push_save(uuid,uuid,text,text,text,text) from public, anon;
revoke all on function public.whatsapp_call_push_delete(uuid,text) from public, anon;

grant execute on function public.whatsapp_call_claim(uuid,uuid,text) to authenticated;
grant execute on function public.whatsapp_call_release(uuid,uuid,text) to authenticated;
grant execute on function public.whatsapp_call_agent_heartbeat(uuid,uuid,text) to authenticated;
grant execute on function public.whatsapp_call_queue(uuid,uuid) to authenticated;
grant execute on function public.whatsapp_call_history(uuid,uuid,integer) to authenticated;
grant execute on function public.whatsapp_call_disposition(uuid,uuid,text,text,text) to authenticated;
grant execute on function public.whatsapp_call_push_save(uuid,uuid,text,text,text,text) to authenticated;
grant execute on function public.whatsapp_call_push_delete(uuid,text) to authenticated;

commit;
