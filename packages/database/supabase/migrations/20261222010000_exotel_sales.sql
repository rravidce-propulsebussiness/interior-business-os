-- A cloud line belongs to a single business inbox. Phone API credentials
-- are sealed on the server. There is no direct client access to this table.
create table private.exotel_lines (
 organization_id uuid not null,
 connection_id uuid not null,
 route uuid not null unique default gen_random_uuid(),
 sealed text not null,
 phone text not null check(phone ~ '^[1-9][0-9]{7,14}$'),
 agents jsonb not null default '{}',
 enabled boolean not null default false,
 last_attempt timestamptz,
 changed_by uuid not null,
 primary key (organization_id,connection_id),
 foreign key (organization_id,connection_id) references public.whatsapp_business_connections(organization_id,id) on delete cascade
);
alter table private.exotel_lines enable row level security;
revoke all on private.exotel_lines from public,anon,authenticated;
create function private.exotel_unlink() returns trigger language plpgsql security definer set search_path='' as $$
begin
 delete from private.exotel_lines where organization_id=old.organization_id and connection_id=old.id;
 return new;
end $$;
revoke all on function private.exotel_unlink() from public,anon,authenticated;
create trigger exotel_unlink after update of status on public.whatsapp_business_connections
 for each row when (new.status <> 'connected') execute function private.exotel_unlink();

create function public.exotel_sales(p_request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 op text:=p_request->>'op';
 org uuid:=(p_request->>'org')::uuid;
 line uuid:=(p_request->>'line')::uuid;
 person uuid:=(p_request->>'person')::uuid;
 permitted uuid[];
 manager boolean;
 cfg private.exotel_lines%rowtype;
 recording boolean;
begin
 -- A passthru request may only read a branch choice. Never disclose
 -- agent numbers or API credentials to the inbound flow.
 if op='incoming' then
   return jsonb_build_object('record',exists(
     select 1 from private.exotel_lines e
     join private.wa_recording_options r using(organization_id,connection_id)
     join public.whatsapp_business_connections c on c.organization_id=e.organization_id and c.id=e.connection_id
     join public.organizations o on o.id=c.organization_id
     where e.route=(p_request->>'route')::uuid and e.phone=p_request->>'phone'
     and e.enabled and r.enabled and c.status='connected' and o.status in ('active','trial')
   ));
 end if;
 permitted:=public.whatsapp_push_recipients(org,line);
 manager:=private.wa_manager(org,person);
 if person is null or not (person=any(permitted)) or not exists (
   select 1 from public.whatsapp_business_connections c where c.organization_id=org and c.id=line and c.status='connected'
 ) then raise insufficient_privilege; end if;
 if op in ('link','team','unlink','settings') and not manager then raise insufficient_privilege; end if;
 if op in ('link','team','unlink','dial') then
    perform 1 from public.whatsapp_business_connections c where c.organization_id=org and c.id=line and c.status='connected' for update;
    if not found then raise insufficient_privilege; end if;
 end if;
 if op='link' then
   insert into private.exotel_lines(organization_id,connection_id,sealed,phone,changed_by)
   values(org,line,p_request->>'sealed',p_request->>'phone',person)
   on conflict (organization_id,connection_id) do update set
     sealed=excluded.sealed,phone=excluded.phone,changed_by=person,enabled=false,agents='{}',route=gen_random_uuid();
 elsif op='unlink' then
   delete from private.exotel_lines where organization_id=org and connection_id=line;
 elsif op='team' then
   if jsonb_typeof(p_request->'agents') is distinct from 'object' or exists(
     select 1 from jsonb_each_text(p_request->'agents') a where not (a.key::uuid=any(permitted))
     or a.value is null or a.value !~ '^91[6-9][0-9]{9}$'
   ) then raise insufficient_privilege; end if;
   update private.exotel_lines set agents=p_request->'agents',enabled=(p_request->>'enabled')::boolean,changed_by=person
    where organization_id=org and connection_id=line and route=(p_request->>'route')::uuid;
   if not found then raise insufficient_privilege; end if;
 end if;
 select * into cfg from private.exotel_lines where organization_id=org and connection_id=line;
 select coalesce((select enabled from private.wa_recording_options where organization_id=org and connection_id=line),false) into recording;
 if op='dial' then
   if cfg.enabled is not true or (cfg.agents->>person::text) is null or
    not exists(select 1 from public.whatsapp_contacts w where w.organization_id=org and w.connection_id=line
    and w.wa_id=p_request->>'to' and w.opted_out_at is null)
    then raise insufficient_privilege; end if;
   -- Serialize chargeable calls and do not repeat an ambiguous provider response.
   if cfg.last_attempt > clock_timestamp()-interval '15 seconds' then return '{"busy":true}'::jsonb; end if;
   update private.exotel_lines set last_attempt=clock_timestamp() where organization_id=org and connection_id=line;
   return jsonb_build_object('sealed',cfg.sealed,'from',cfg.agents->>person::text,'phone',cfg.phone,'record',recording);
 elsif op='status' then
   return jsonb_build_object('available',coalesce(cfg.enabled and (cfg.agents ? person::text),false),'record',recording);
 elsif op in ('settings','link','team','unlink') then
   return jsonb_build_object('phone',cfg.phone,'route',cfg.route,'enabled',coalesce(cfg.enabled,false),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name,'phone',cfg.agents->>p.id::text) order by p.full_name,p.id)
       from public.profiles p where p.id=any(permitted)),'[]'::jsonb));
 end if;
 raise insufficient_privilege;
end $$;
revoke all on function public.exotel_sales(jsonb) from public,anon,authenticated;
grant execute on function public.exotel_sales(jsonb) to service_role;
