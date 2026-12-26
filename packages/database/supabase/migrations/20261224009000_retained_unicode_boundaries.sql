-- Raw storage counts UTF-16 code units; canonical business text retains the
-- established PostgreSQL/code-point limits. These guards never transform the
-- immutable raw original or the canonical writer's existing trim behavior.
begin;

do $migration$
declare change record;definition text;updated text;
begin
 for change in select * from (values
  ('public.operation_request_commit(uuid,uuid,text,jsonb,jsonb,uuid)',
   'private.project_stage_field_utf16(p_values->>''reason'')>10000',
   'length(p_values->>''reason'')>10000'),
  ('public.operation_handover_commit(uuid,uuid,text,jsonb,jsonb,uuid)',
   'private.project_stage_field_utf16(p_values->>key)>10000',
   'length(p_values->>key)>10000'),
  ('public.operation_handover_commit(uuid,uuid,text,jsonb,jsonb,uuid)',
   'private.project_stage_field_utf16(item->>''note'')>3000',
   'length(item->>''note'')>3000'),
  ('public.operation_plan_commit(uuid,uuid,text,jsonb,jsonb,uuid)',
   'private.project_stage_field_utf16(p_values->>key)>10000',
   'length(p_values->>key)>10000'),
  ('private.operation_structure_input(uuid,text,jsonb,jsonb)',
   'private.project_stage_field_utf16(value)>10000',
   'length(value)>10000'),
  ('private.project_stage_field_payload(jsonb,jsonb,uuid)',
   'private.project_stage_field_utf16(p_values->>''note'')>2000',
   'length(p_values->>''note'')>2000'),
  ('private.project_stage_field_payload(jsonb,jsonb,uuid)',
   'private.project_stage_field_utf16(note)>2000', 'length(note)>2000'),
  ('private.project_stage_field_payload(jsonb,jsonb,uuid)',
   'private.project_stage_field_utf16(label) not between 2 and 80', 'length(label) not between 2 and 80'),
  ('private.project_stage_field_payload(jsonb,jsonb,uuid)',
   'private.project_stage_field_utf16(crew)>120', 'length(crew)>120'),
  ('private.project_stage_field_payload(jsonb,jsonb,uuid)',
   'private.project_stage_field_utf16(reason) not between 10 and 1000', 'length(reason) not between 10 and 1000'),
  ('private.project_stage_field_payload(jsonb,jsonb,uuid)',
   'private.project_stage_field_utf16(name) not between 3 and 200', 'length(name) not between 3 and 200'),
  ('private.project_material_transition_payload(jsonb,jsonb)',
   'private.project_stage_field_utf16(note) not between 3 and 1000', 'length(note) not between 3 and 1000'),
  ('private.project_material_transition_payload(jsonb,jsonb)',
   'private.project_stage_field_utf16(reference) not between 3 and 500', 'length(reference) not between 3 and 500'),
  ('public.project_stage_field_receipt_read(uuid,uuid,jsonb,jsonb,uuid)',
   E' perform private.project_stage_field_payload(p_target,p_values);\n', ''),
  ('private.project_material_transition_input(uuid,jsonb,jsonb,uuid)',
   'perform private.project_material_transition_payload(p_target,p_values);',
   'if p_values->>''action'' not in (''approve'',''reject'',''place_outside_order'',''update_eta'',''confirm_received'',''order_amount'') then raise exception ''Invalid original material action'' using errcode=''22023'';end if;')
 ) as changes(signature,old_text,new_text) loop
  definition=pg_get_functiondef(change.signature::regprocedure);
  if (length(definition)-length(replace(definition,change.old_text,'')))/length(change.old_text)<>1 then
   raise exception 'Expected one retained text boundary in %',change.signature;
  end if;
  updated=replace(definition,change.old_text,change.new_text);
  execute updated;
 end loop;
end$migration$;

-- Shape-only receipt lookup must remain possible for an older command that
-- used a UTF-16 minimum and was already attempted. The canonical writers have
-- always counted code points. A new cash write validates its business payload
-- after the exact original receipt lookup and before any lock/receipt insert.
create function private.project_material_cash_payload(p_values jsonb)
returns void language plpgsql immutable security definer set search_path='' as $$
declare value text;day date;
begin
 perform private.project_material_transition_number(p_values->>'amount',2,false);
 if length(private.project_stage_field_trim(p_values->>'supplier')) not between 2 and 200
  or length(private.project_stage_field_trim(p_values->>'reference'))>200
  or length(private.project_stage_field_trim(p_values->>'note')) not between 3 and 1500
 then raise exception 'Enter a valid supplier, reference and cash evidence note' using errcode='22023';end if;
 value=p_values->>'paid_date';
 if value!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(value,4)='0000' then raise exception 'Invalid original cash date' using errcode='22023';end if;
 begin day=value::date;exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Invalid original cash date' using errcode='22023';end;
 if not isfinite(day) or to_char(day,'YYYY-MM-DD')<>value then raise exception 'Invalid original cash date' using errcode='22023';end if;
end$$;
revoke all on function private.project_material_cash_payload(jsonb) from public,anon,authenticated;

do $migration$
declare definition text;needle text;
begin
 definition=pg_get_functiondef('private.project_material_cash_input(uuid,jsonb,jsonb,uuid)'::regprocedure);
 needle=$old$ perform private.project_material_transition_number(p_values->>'amount',2,false);
 if private.project_stage_field_utf16(private.project_stage_field_trim(p_values->>'supplier')) not between 2 and 200
  or private.project_stage_field_utf16(private.project_stage_field_trim(p_values->>'reference'))>200
  or private.project_stage_field_utf16(private.project_stage_field_trim(p_values->>'note')) not between 3 and 1500
 then raise exception 'Enter a valid supplier, reference and cash evidence note' using errcode='22023';end if;
 value=p_values->>'paid_date';
 if value!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(value,4)='0000' then raise exception 'Invalid original cash date' using errcode='22023';end if;
 begin day=value::date;exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Invalid original cash date' using errcode='22023';end;
 if not isfinite(day) or to_char(day,'YYYY-MM-DD')<>value then raise exception 'Invalid original cash date' using errcode='22023';end if;
$old$;
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
  raise exception 'Expected one cash business payload in original input';
 end if;
 execute replace(definition,needle,'');
 definition=pg_get_functiondef('public.project_material_cash_commit(uuid,uuid,jsonb,jsonb,uuid)'::regprocedure);
 needle=' if prior is not null then return prior;end if;';
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
  raise exception 'Expected one cash new-write boundary after original receipt lookup';
 end if;
 execute replace(definition,needle,needle||E'\n perform private.project_material_cash_payload(p_values);');
end$migration$;

-- The earlier Settings request/source envelope counted code points. Keep it
-- for exact historical reads and original-receipt lookup. Only a new write must
-- fit the raw UTF-16 budgets already enforced by native storage and HTML inputs.
create function private.company_settings_raw_units(p_value jsonb,p_key text default '')
returns boolean language plpgsql immutable strict security definer set search_path='' as $$
declare entry record;item jsonb;bound integer;
begin
 if jsonb_typeof(p_value)='string' then
  bound=case p_key
   when 'logoDataUri' then 240000 when 'coverImageDataUri' then 120000
   when 'detailImageDataUri' then 80000 when 'materialsImageDataUri' then 90000
   when 'categories' then 200
   else case when p_key=any(array['pan','cin','pin','bankAccount','bankIfsc','prefix','validityDays',
    'accent','stateCode','gstin','templateId','mode','layout','blankRows','industryKey','id','kind','days','percent'])
    then 128 else 16000 end end;
  return private.project_stage_field_utf16(p_value#>>'{}')<=bound;
 elsif jsonb_typeof(p_value)='array' then
  for item in select jsonb_array_elements(p_value) loop
   if not private.company_settings_raw_units(item,p_key) then return false;end if;
  end loop;
 elsif jsonb_typeof(p_value)='object' then
  for entry in select * from jsonb_each(p_value) loop
   if not private.company_settings_raw_units(entry.value,entry.key) then return false;end if;
  end loop;
 end if;
 return true;
end$$;
revoke all on function private.company_settings_raw_units(jsonb,text) from public,anon,authenticated;

do $migration$
declare definition text=pg_get_functiondef('public.company_settings_commit(uuid,uuid,jsonb,jsonb)'::regprocedure);
 needle text=E' v_section=p_target->>''section'';';
begin
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
  raise exception 'Expected one new-write Settings boundary after original receipt lookup';
 end if;
 execute replace(definition,needle,E' if not private.company_settings_raw_units(p_values) then\n  raise exception ''This new settings preparation exceeds the phone text limit; the original remains readable'' using errcode=''22023'';\n end if;\n'||needle);
end$migration$;

commit;
