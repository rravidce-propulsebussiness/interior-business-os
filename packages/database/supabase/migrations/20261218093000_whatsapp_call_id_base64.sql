-- Meta call IDs are opaque Base64 tokens and may contain +, / and =.
-- Keep database validation aligned with the API validator so an inbound call
-- can be persisted and claimed before pre_accept/accept signaling.
begin;

do $$
declare
  fn regprocedure;
  definition text;
  old_pattern constant text := '^[A-Za-z0-9._:-]{5,256}$';
  new_pattern constant text := '^[A-Za-z0-9._:+/=-]{5,256}$';
begin
  foreach fn in array array[
    'public.whatsapp_call_event_ingest(uuid,uuid,jsonb,text)'::regprocedure,
    'public.whatsapp_call_claim(uuid,uuid,text)'::regprocedure
  ] loop
    select pg_get_functiondef(fn::oid) into definition;
    if position(old_pattern in definition) = 0 then
      raise exception '% no longer contains the expected call ID validator', fn;
    end if;
    execute replace(definition, old_pattern, new_pattern);
  end loop;
end $$;

commit;
