-- Private per-user numbers. Never write to marketing permissions on import.
create table private.wa_phonebook (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 phone text not null check(phone ~ '^[1-9][0-9]{7,14}$'),
 name text not null check(char_length(name) between 1 and 120),
 primary key(organization_id,user_id,phone)
);
create table private.wa_recording_options (
 organization_id uuid not null,
 connection_id uuid not null,
 enabled boolean not null,
 changed_by uuid not null,
 changed_at timestamptz not null default now(),
 primary key(organization_id,connection_id),
 foreign key(organization_id,connection_id) references public.whatsapp_business_connections(organization_id,id) on delete cascade
);
alter table private.wa_phonebook enable row level security;
alter table private.wa_recording_options enable row level security;
revoke all on private.wa_phonebook,private.wa_recording_options from public,anon,authenticated;

create function public.whatsapp_phonebook(p_org uuid,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare person uuid:=auth.uid(); q text:=lower(trim(left(p_payload->>'search',120)));
begin
 if not (private.wa_manager(p_org,person) or private.wa_shared_line(p_org,person) is not null)
 then raise insufficient_privilege; end if;
 if p_payload ? 'items' then
    if jsonb_typeof(p_payload->'items') is distinct from 'array' or jsonb_array_length(p_payload->'items')>200
    then raise exception 'Invalid batch'; end if;
    insert into private.wa_phonebook(organization_id,user_id,phone,name)
    select distinct on (r.phone) p_org,person,r.phone,btrim(r.name)
    from jsonb_to_recordset(p_payload->'items') r(phone text,name text)
    on conflict(organization_id,user_id,phone) do update set name=excluded.name;
    return jsonb_build_object('saved',true);
 end if;
 return jsonb_build_object('contacts',coalesce((select jsonb_agg(t) from (
    select phone,name from private.wa_phonebook
    where organization_id=p_org and user_id=person
      and (q='' or strpos(lower(name),q)>0 or strpos(phone,q)>0)
    order by name,phone limit 50
 ) t),'[]'::jsonb));
end $$;

-- A customer can authorize the next call with an explicit inbound text.
-- An opt-in to messages is never consent to record audio.
create function public.whatsapp_recording_policy(p_org uuid,p_line uuid,p_options jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare person uuid:=auth.uid(); allowed boolean:=false; agreed boolean:=false;
begin
 if not private.wa_allowed(p_org,p_line) or not exists(
  select 1 from public.whatsapp_business_connections where organization_id=p_org and id=p_line and status='connected'
 ) then raise insufficient_privilege; end if;
 if p_options ? 'enabled' then
    if not private.wa_manager(p_org,person) or jsonb_typeof(p_options->'enabled') is distinct from 'boolean'
    then raise insufficient_privilege; end if;
    perform 1 from public.whatsapp_business_connections where organization_id=p_org and id=p_line and status='connected' for update;
    if not found then raise insufficient_privilege; end if;
    insert into private.wa_recording_options(organization_id,connection_id,enabled,changed_by)
    values(p_org,p_line,(p_options->>'enabled')::boolean,person)
    on conflict(organization_id,connection_id) do update set enabled=excluded.enabled,changed_by=person,changed_at=now();
 end if;
 select enabled into allowed from private.wa_recording_options where organization_id=p_org and connection_id=p_line;
 if allowed and p_options ? 'call' then
    select exists (
      select 1 from public.whatsapp_calls c
      join public.whatsapp_contacts w on w.organization_id=c.organization_id and w.connection_id=c.connection_id
        and w.wa_id=c.customer_wa_id
      join lateral (
        select m.body,m.occurred_at from public.whatsapp_messages m
        where m.organization_id=p_org and m.connection_id=p_line and m.contact_id=w.id
          and m.direction='inbound'
        order by m.occurred_at desc,m.created_at desc,m.id desc limit 1
      ) last_reply on true
      where c.organization_id=p_org and c.connection_id=p_line and c.assigned_user_id=person
        and c.provider_call_id=p_options->>'call' and c.ended_at is null
        and lower(trim(last_reply.body))='i agree to record and store this call'
        and last_reply.occurred_at between c.created_at-interval '30 minutes' and c.created_at
        and not exists(select 1 from public.whatsapp_calls prior where prior.organization_id=p_org
          and prior.connection_id=p_line and prior.customer_wa_id=c.customer_wa_id and prior.id<>c.id
          and prior.created_at between last_reply.occurred_at and c.created_at)
    ) into agreed;
 end if;
 return jsonb_build_object('record',coalesce(allowed,false),'autoStart',agreed);
end $$;

create function private.wa_stop_recording() returns trigger language plpgsql security definer set search_path='' as $$
begin
 delete from private.wa_recording_options where organization_id=old.organization_id and connection_id=old.id;
 return new;
end $$;
revoke all on function private.wa_stop_recording() from public,anon,authenticated;
create trigger wa_disable_recording after update of status on public.whatsapp_business_connections
 for each row when (new.status <> 'connected') execute function private.wa_stop_recording();
revoke all on function public.whatsapp_phonebook(uuid,jsonb),public.whatsapp_recording_policy(uuid,uuid,jsonb) from public,anon;
grant execute on function public.whatsapp_phonebook(uuid,jsonb),public.whatsapp_recording_policy(uuid,uuid,jsonb) to authenticated;
