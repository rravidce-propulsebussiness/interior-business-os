-- Exercise real payload shapes without contacting WhatsApp or creating customer records.
begin;
do $test$
declare
  item jsonb;
  parsed record;
  decoded jsonb;
  kind_name text;
begin
  if has_function_privilege('authenticated','private.whatsapp_incoming_content(jsonb)','EXECUTE')
    or has_function_privilege('anon','private.whatsapp_incoming_content(jsonb)','EXECUTE') then
    raise exception 'The decoder must not become a public endpoint';
  end if;
  foreach kind_name in array array['sticker','image','audio','video','document'] loop
    select * into parsed from private.whatsapp_incoming_content(jsonb_build_object(
      'type',kind_name,kind_name,jsonb_build_object('id','abc_123','caption','Site')));
    if parsed.content is distinct from '[[WA_MEDIA:abc_123:'||kind_name||']]'||chr(10)||'Site' then
      raise exception 'Lost media for %',kind_name;
    end if;
  end loop;
  for item in select value from jsonb_array_elements('[
    {"type":"contacts","contacts":[{"name":{"formatted_name":"Test"}}]},
    {"type":"location","location":{"latitude":0,"longitude":0}},
    {"type":"interactive","interactive":{"type":"call_permission_reply","call_permission_reply":{"response":"accept"}}},
    {"type":"reaction","reaction":{"emoji":"👍"}},
    {"type":"order","order":{"product_items":[{"quantity":2}]}},
    {"type":"button","button":{"text":"Confirm","payload":"confirm"}},
    {"type":"future_v2","future_v2":{"title":"Customer response"}}
  ]'::jsonb) loop
    select * into parsed from private.whatsapp_incoming_content(item || '{"from_user_id":"private"}');
    decoded := split_part(parsed.content,chr(10),2)::jsonb;
    if decoded is distinct from item then raise exception 'Structured message mismatch for %',item->>'type'; end if;
  end loop;
  select * into parsed from private.whatsapp_incoming_content(
    '{"type":"unsupported","unsupported":{"type":"unknown","raw_type":"unknown"},"errors":[{"code":131051,"title":"Message type unknown"}]}');
  if parsed.kind is distinct from 'unsupported' or parsed.content not like '%131051%' then
    raise exception 'Missing provider status';
  end if;
  select * into parsed from private.whatsapp_incoming_content(
    '{"type":"unsupported","image":{"id":"img_1","caption":"Delivered"}}');
  if parsed.kind is distinct from 'image' or parsed.content is distinct from '[[WA_MEDIA:img_1:image]]'||chr(10)||'Delivered' then
    raise exception 'Available image lost';
  end if;
  select * into parsed from private.whatsapp_incoming_content(
    jsonb_build_object('type','interactive','interactive',jsonb_build_object('nfm_reply',jsonb_build_object(
      'response_json',jsonb_build_object('flow_token','private','city','Sample')::text))));
  if parsed.content like '%private%' or parsed.content not like '%Sample%' then
    raise exception 'Flow result missing or private token exposed';
  end if;
  select * into parsed from private.whatsapp_incoming_content(
    '{"type":"interactive","interactive":{"nfm_reply":{"response_json":"{broken","body":"Response received"}}}');
  if parsed.content not like '%Response received%' then raise exception 'Malformed Flow reply lost its body'; end if;
end $test$;
rollback;
