-- Keep WhatsApp Calling RPCs compatible with PostgREST and PostgreSQL regex limits.
-- Permission checks may write audit data, so queue/history cannot be declared STABLE.
-- PostgreSQL rejects repetition bounds above 255; split the final optional character
-- to retain the intended 5..256 Meta opaque Base64 call-ID validation.
begin;

alter function public.whatsapp_call_queue(uuid,uuid) volatile;
alter function public.whatsapp_call_history(uuid,uuid,integer) volatile;

do $$
declare
  fn regprocedure;
  definition text;
  old_pattern constant text := '^[A-Za-z0-9._:+/=-]{5,256}$';
  new_pattern constant text := '^[-A-Za-z0-9._:+/=]{5,255}[-A-Za-z0-9._:+/=]?$';
begin
  foreach fn in array array[
    'public.whatsapp_call_event_ingest(uuid,uuid,jsonb,text)'::regprocedure,
    'public.whatsapp_call_claim(uuid,uuid,text)'::regprocedure
  ] loop
    select pg_get_functiondef(fn::oid) into definition;
    if position(old_pattern in definition) = 0 then
      raise exception '% does not contain the expected call ID validator', fn;
    end if;
    execute replace(definition, old_pattern, new_pattern);
  end loop;
end $$;

commit;
