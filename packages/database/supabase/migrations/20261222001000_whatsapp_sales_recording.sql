create or replace function public.whatsapp_recording_policy(p_org uuid,p_line uuid,p_options jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare person uuid:=auth.uid(); allowed boolean:=false; eligible boolean:=false;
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

 -- Only clients that can announce recording on the outgoing audio track
 -- may auto-start. Older clients retain their explicit manual flow.
 if allowed and p_options->>'notice'='quality-v1' and p_options ? 'call' then
    select exists (
      select 1 from public.whatsapp_calls c
      where c.organization_id=p_org and c.connection_id=p_line and c.assigned_user_id=person
        and c.provider_call_id=p_options->>'call' and c.ended_at is null
        and c.status in ('claimed','dialing','connected')
    ) into eligible;
 end if;
 return jsonb_build_object('record',coalesce(allowed,false),'autoStart',eligible);
end $$;
revoke all on function public.whatsapp_recording_policy(uuid,uuid,jsonb) from public,anon;
grant execute on function public.whatsapp_recording_policy(uuid,uuid,jsonb) to authenticated;
