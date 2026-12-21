\set ON_ERROR_STOP on
begin;

create function pg_temp.call_assert(ok boolean,label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FAIL: %',label; end if;
  raise notice 'PASS: %',label;
end $$;
create function pg_temp.call_denied(statement text,expected text,label text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then
    if sqlstate=expected then raise notice 'PASS: %',label; return; end if;
    raise exception 'FAIL: % (unexpected %: %)',label,sqlstate,sqlerrm;
  end;
  raise exception 'FAIL: % (allowed)',label;
end $$;

-- The disposable PostgreSQL fixture supplies auth.uid(); hosted Supabase also
-- supplies auth.role(). Add only that missing local fixture, rolled back below.
do $$ begin
  if to_regprocedure('auth.role()') is null then
    execute $function$create function auth.role() returns text language sql stable as
      'select nullif(current_setting(''request.jwt.claim.role'',true),'''')'$function$;
  end if;
end $$;

insert into auth.users(id,email) values
  ('81c00000-0000-4000-8000-000000000001','call-owner-a@example.test'),
  ('81c00000-0000-4000-8000-000000000002','call-owner-b@example.test');

do $$
declare
  org_a uuid;
  org_b uuid;
  line_a uuid := gen_random_uuid();
  line_other uuid := gen_random_uuid();
  line_b uuid := gen_random_uuid();
  r jsonb;
  event_at bigint := extract(epoch from now()-interval '2 hours')::bigint;
begin
  perform set_config('request.jwt.claim.sub','81c00000-0000-4000-8000-000000000001',true);
  org_a:=public.create_organization('{"name":"Call test A","slug":"call-test-a","currency":"USD","country":"US","timezone":"UTC"}');
  perform set_config('request.jwt.claim.sub','81c00000-0000-4000-8000-000000000002',true);
  org_b:=public.create_organization('{"name":"Call test B","slug":"call-test-b","currency":"USD","country":"US","timezone":"UTC"}');
  perform set_config('test.calls.org_a',org_a::text,true);
  perform set_config('test.calls.org_b',org_b::text,true);
  perform set_config('test.calls.line_a',line_a::text,true);
  perform set_config('test.calls.line_other',line_other::text,true);
  perform set_config('test.calls.line_b',line_b::text,true);
  insert into public.whatsapp_business_connections(id,organization_id,waba_id,phone_number_id,token_ciphertext,token_iv,token_tag)
    values(line_a,org_a,'88100001','88100001','fixture','fixture','fixture'),
      (line_other,org_a,'88100002','88100002','fixture','fixture','fixture'),
      (line_b,org_b,'88100003','88100003','fixture','fixture','fixture');
  perform set_config('request.jwt.claim.role','service_role',true);

  -- One provider call is updated in place; replayed webhook delivery is not a
  -- second timeline event. A second actual missed call remains a distinct row.
  for n in 1..2 loop
    r:=public.whatsapp_call_event_ingest(org_a,line_a,jsonb_build_object(
      'id','test-incoming-'||n,'direction','USER_INITIATED','event','connect',
      'from','15555550198','timestamp',event_at-n*3600,
      'session',jsonb_build_object('sdp','PRIVATE_SDP_NOT_FOR_CHAT')));
    if n=1 then perform set_config('test.calls.incoming_id',r->>'id',true); end if;
    perform public.whatsapp_call_event_ingest(org_a,line_a,jsonb_build_object(
      'id','test-incoming-'||n,'direction','USER_INITIATED','event','terminate',
      'from','15555550198','timestamp',event_at-n*3600+45));
    perform public.whatsapp_call_event_ingest(org_a,line_a,jsonb_build_object(
      'id','test-incoming-'||n,'direction','USER_INITIATED','event','terminate',
      'from','15555550198','timestamp',event_at-n*3600+45));
  end loop;
  perform pg_temp.call_assert((select count(*)=2 from public.whatsapp_calls where organization_id=org_a and connection_id=line_a),
    'duplicate call webhooks preserve two real calls without extra events');
  perform pg_temp.call_assert((select count(*)=1 from public.whatsapp_contacts where organization_id=org_a and connection_id=line_a and wa_id='15555550198'),
    'call-only incoming customer gets one conversation contact');
  perform pg_temp.call_assert((select count(*)=0 from public.whatsapp_messages where organization_id=org_a),
    'calls never fabricate WhatsApp message rows');
  perform pg_temp.call_assert((select template_opted_in_at is null and opted_out_at is null from public.whatsapp_contacts where organization_id=org_a and connection_id=line_a and wa_id='15555550198'),
    'new call contact does not imply marketing or template opt-in');

  r:=public.whatsapp_call_event_ingest(org_a,line_a,jsonb_build_object(
    'id','test-outgoing-failed','direction','BUSINESS_INITIATED','event','connect','to','15555550101','timestamp',event_at));
  perform public.whatsapp_call_event_ingest(org_a,line_a,jsonb_build_object(
    'id','test-outgoing-failed','direction','BUSINESS_INITIATED','event','failed','to','15555550101','timestamp',event_at+30));
  r:=public.whatsapp_call_event_ingest(org_a,line_a,jsonb_build_object(
    'id','test-outgoing-answered','direction','BUSINESS_INITIATED','event','connect','to','15555550102','timestamp',event_at));
  perform public.whatsapp_call_event_ingest(org_a,line_a,jsonb_build_object(
    'id','test-outgoing-answered','direction','BUSINESS_INITIATED','event','accepted','to','15555550102','timestamp',event_at+10));
  perform public.whatsapp_call_event_ingest(org_a,line_a,jsonb_build_object(
    'id','test-outgoing-answered','direction','BUSINESS_INITIATED','event','terminate','to','15555550102','timestamp',event_at+50,'duration',40));
  perform public.whatsapp_call_event_ingest(org_a,line_a,jsonb_build_object(
    'id','test-expired','direction','USER_INITIATED','event','connect','from','15555550103',
    'timestamp',extract(epoch from now()-interval '25 hours')::bigint));

  insert into public.whatsapp_contacts(organization_id,connection_id,wa_id,display_name,opted_out_at,last_message_at)
    values(org_a,line_a,'15555550104','Saved customer',now()-interval '1 day',now()-interval '2 days'),
      (org_a,line_a,'15555550106','Manual contact',null,now());
  perform public.whatsapp_call_event_ingest(org_a,line_a,jsonb_build_object(
    'id','test-opted-out','direction','USER_INITIATED','event','connect','from','15555550104','timestamp',event_at));
  perform pg_temp.call_assert((select display_name='Saved customer' and opted_out_at is not null and template_opted_in_at is null
    from public.whatsapp_contacts where organization_id=org_a and connection_id=line_a and wa_id='15555550104'),
    'call refresh preserves saved customer name and explicit opt-out');

  -- Same customer on a second line and another tenant must never leak into the
  -- selected timeline or authorize its messaging/calling service window.
  r:=public.whatsapp_call_event_ingest(org_a,line_other,jsonb_build_object(
    'id','test-other-line','direction','USER_INITIATED','event','connect','from','15555550198','timestamp',event_at));
  perform set_config('test.calls.other_line_id',r->>'id',true);
  r:=public.whatsapp_call_event_ingest(org_b,line_b,jsonb_build_object(
    'id','test-other-tenant','direction','USER_INITIATED','event','connect','from','15555550198','timestamp',event_at));
  perform set_config('test.calls.other_tenant_id',r->>'id',true);

  -- Reproduce historical records created before the trigger, then exercise the
  -- exact backfill twice instead of inventing replacement messages.
  alter table public.whatsapp_calls disable trigger whatsapp_call_contact_sync;
  insert into public.whatsapp_calls(organization_id,connection_id,provider_call_id,direction,customer_wa_id,status,started_at,ended_at)
    values(org_a,line_a,'test-old-missed-1','USER_INITIATED','15555550107','missed',now()-interval '3 days',now()-interval '3 days'+interval '30 seconds'),
      (org_a,line_a,'test-old-missed-2','USER_INITIATED','15555550107','missed',now()-interval '2 days',now()-interval '2 days'+interval '30 seconds');
  alter table public.whatsapp_calls enable trigger whatsapp_call_contact_sync;
  perform pg_temp.call_assert(not exists(select 1 from public.whatsapp_contacts where organization_id=org_a and connection_id=line_a and wa_id='15555550107'),
    'historical call-only fixture has no conversation contact');
  perform private.whatsapp_call_contacts_backfill();
  perform private.whatsapp_call_contacts_backfill();
  perform pg_temp.call_assert((select count(*)=1 from public.whatsapp_contacts where organization_id=org_a and connection_id=line_a and wa_id='15555550107'),
    'repeated backfill restores one canonical contact for historical calls');
  perform pg_temp.call_assert((select count(*)=2 from public.whatsapp_calls where organization_id=org_a and connection_id=line_a and customer_wa_id='15555550107'),
    'historical backfill leaves exactly the two authoritative call records');

  -- Both event types share one cursor order. Equal timestamps stress the ID
  -- tiebreaker and transition from call-prefixed to existing message UUID IDs.
  insert into public.whatsapp_calls(organization_id,connection_id,provider_call_id,direction,customer_wa_id,status,started_at)
    select org_a,line_a,'test-page-call-'||n,'BUSINESS_INITIATED','15555550108','failed',now()-interval '6 hours'
    from generate_series(1,101) n;
  insert into public.whatsapp_messages(id,organization_id,connection_id,contact_id,provider_message_id,direction,message_type,body,status,occurred_at)
    select ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,org_a,line_a,
      (select id from public.whatsapp_contacts where organization_id=org_a and connection_id=line_a and wa_id='15555550108'),
      'test-page-message-'||n,'inbound','text','Actual message','received',now()-interval '6 hours'
    from generate_series(1,101) n;

  -- Reply targets are scoped to the selected line and contact.
  perform pg_temp.call_assert(not has_function_privilege('authenticated',
    'public.whatsapp_log_quoted_reply(uuid,uuid,text,text,text,text,uuid)','EXECUTE'),'no direct client logging');
  insert into public.whatsapp_contacts(organization_id,connection_id,wa_id,display_name,last_message_at)
    values(org_a,line_a,'15555550110','Quoted fixture',now());
  insert into public.whatsapp_messages(id,organization_id,connection_id,contact_id,provider_message_id,direction,message_type,body,status,occurred_at)
    select '82000000-0000-4000-8000-000000000001',org_a,line_a,c.id,'fixture-parent','inbound','text','Original','received',now()-interval '2 minutes'
    from public.whatsapp_contacts c where c.organization_id=org_a and c.connection_id=line_a and c.wa_id='15555550110';
  perform public.whatsapp_log_quoted_reply(org_a,line_a,'15555550110','fixture-quote','Response','text',
    '82000000-0000-4000-8000-000000000001');
  perform pg_temp.call_denied(format('select public.whatsapp_log_quoted_reply(%L,%L,%L,%L,%L,%L,%L)',
    org_a,line_a,'15555550109','wrong-chat','Wrong chat','text','82000000-0000-4000-8000-000000000001'),'P0002','cross-chat reply blocked');
  perform public.whatsapp_message_ingest(org_a,line_a,jsonb_build_object('value',jsonb_build_object('messages',jsonb_build_array(
    jsonb_build_object('from','15555550110','id','fixture-incoming','timestamp',extract(epoch from now())::bigint+30,
      'type','text','text',jsonb_build_object('body','Thanks'),'context',jsonb_build_object('id','fixture-quote'))))));
  perform pg_temp.call_assert((select content like '%View sample%' and kind='template' from private.whatsapp_incoming_content(
    '{"type":"unsupported","template":{"body":"Sample","buttons":[{"type":"url","text":"View sample","url":"https://example.org/"}]}}')),
    'card with a delivered URL survives the decoder');
  -- The same provider ID may arrive first as an empty error. Repair it
  -- only when the matching sender actually supplies the card.
  perform public.whatsapp_message_ingest(org_a,line_a,
    '{"value":{"messages":[{"from":"15555550111","id":"fixture-retry","type":"unsupported","unsupported":{"raw_type":"unknown"},"errors":[{"code":131051}]}]}}');
  perform public.whatsapp_message_ingest(org_a,line_a,
    '{"value":{"messages":[{"from":"15555550110","id":"fixture-retry","type":"text","text":{"body":"Other chat"}}]}}');
  perform pg_temp.call_assert((select body like '%131051%' from public.whatsapp_messages where
    connection_id=line_a and provider_message_id='fixture-retry'),'same ID in another chat cannot repair a message');
  perform pg_temp.call_assert(public.whatsapp_message_ingest(org_a,line_a,
    '{"value":{"messages":[{"from":"15555550111","id":"fixture-retry","type":"unsupported","unsupported":{"raw_type":"hsm","body":{"text":"Sample role"},"buttons":[{"type":"URL","text":"View Resume","url":"https://example.org/resume"}]}}]}}')=0,
    'adding missing details does not emit a second incoming message');
  perform public.whatsapp_message_ingest(org_a,line_a,
    '{"value":{"messages":[{"from":"15555550111","id":"fixture-retry","type":"text","text":{"body":"Late duplicate"}}]}}');
  perform pg_temp.call_assert((select count(*)=1 and bool_and(message_type='template'
    and body like '%Sample role%' and body like '%https://example.org/resume%') from public.whatsapp_messages where
    connection_id=line_a and provider_message_id='fixture-retry'),'retain one genuine card after retries');
  -- Use the real decoder, then read the same item through all three chat APIs.
  insert into public.whatsapp_contacts(organization_id,connection_id,wa_id,display_name,last_message_at)
    values(org_a,line_a,'15555550109','Compatibility fixture',now());
  insert into public.whatsapp_messages(organization_id,connection_id,contact_id,provider_message_id,direction,message_type,body,status,occurred_at)
    select org_a,line_a,c.id,'fixture-unsupported','inbound',d.kind,d.content,'received',now()
    from public.whatsapp_contacts c
    cross join private.whatsapp_incoming_content(
      '{"type":"unsupported","unsupported":{"raw_type":"unknown"},"errors":[{"code":"131051","title":"Message type unknown"}]}') d
    where c.organization_id=org_a and c.connection_id=line_a and c.wa_id='15555550109';
  perform pg_temp.call_assert((select body like '%131051%' from public.whatsapp_messages
    where connection_id=line_a and provider_message_id='fixture-unsupported'),'keep original provider diagnostic');
  perform pg_temp.call_assert(private.whatsapp_compact_missing_body('[[WA_JSON:unknown]]{"unknown":{"body":"A message"}}')
    like '%A message%', 'preserve customer content despite unknown type');
  perform pg_temp.call_assert(private.whatsapp_compact_missing_body('[[WA_JSON:unknown]]{broken')
    ='[unsupported message]', 'malformed diagnostic must not break a thread');
end $$;

set local request.jwt.claim.sub='81c00000-0000-4000-8000-000000000001';
set local request.jwt.claim.role='authenticated';
set local role authenticated;
do $$
declare
  org uuid:=current_setting('test.calls.org_a')::uuid;
  line uuid:=current_setting('test.calls.line_a')::uuid;
  r jsonb;
  second_page jsonb;
  third_page jsonb;
  all_rows jsonb;
begin
  r:=public.whatsapp_workspace_read(org,'thread',line,'15555550110');
  perform pg_temp.call_assert(r#>>'{rows,1,reply_to,body}'='Original','outbound quote linked');
  r:=public.whatsapp_conversation_history(org,line,'15555550110');
  perform pg_temp.call_assert(r#>>'{rows,2,reply_to,body}'='Response','inbound quote linked on phone');
  r:=public.whatsapp_workspace_read(org,'inbox',line,null,'15555550109');
  perform pg_temp.call_assert(r#>>'{rows,0,last_message}'='[unsupported message]', 'compact chat preview');
  r:=public.whatsapp_workspace_read(org,'thread',line,'15555550109');
  perform pg_temp.call_assert(r#>>'{rows,0,body}'='[unsupported message]' and r#>>'{rows,0,type}'='unsupported',
    'compact thread without raw diagnostics');
  r:=public.whatsapp_conversation_history(org,line,'15555550109');
  perform pg_temp.call_assert(r#>>'{rows,0,body}'='[unsupported message]', 'compact Android history');

  r:=public.whatsapp_workspace_read(org,'inbox',line,null,'15555550198');
  perform pg_temp.call_assert((r->>'total')::integer=1 and r#>>'{rows,0,last_type}'='call'
    and r#>>'{rows,0,last_status}'='missed' and r#>>'{rows,0,last_direction}'='inbound',
    'call-only customer appears in Chats with a missed-call preview');
  perform pg_temp.call_assert(r#>>'{rows,0,conversation_updated_at}' is not null,
    'conversation revision supports refreshing native cached call status');
  r:=public.whatsapp_workspace_read(org,'thread',line,'15555550198');
  perform pg_temp.call_assert(jsonb_array_length(r->'rows')=2
    and r#>>'{rows,0,type}'='call' and r#>>'{rows,0,call,status}'='missed',
    'web timeline contains both actual missed calls without other-line events');
  perform pg_temp.call_assert(position('PRIVATE_SDP_NOT_FOR_CHAT' in r::text)=0
    and not ((r#>'{rows,0,call}') ? 'metadata'),
    'timeline never exposes signaling metadata');
  r:=public.whatsapp_workspace_read(org,'inbox',line,null,'15555550106');
  perform pg_temp.call_assert((r->>'total')::integer=0,
    'manually saved contact without calls or messages remains outside Inbox');
  r:=public.whatsapp_workspace_read(org,'thread',line,'15555550102');
  perform pg_temp.call_assert(jsonb_array_length(r->'rows')=1 and r#>>'{rows,0,direction}'='outbound'
    and (r#>>'{rows,0,call,duration_seconds}')::integer=40 and r#>>'{rows,0,status}'='ended',
    'answered outgoing call updates one timeline row with actual duration');
  r:=public.whatsapp_conversation_history(org,line,'15555550107');
  perform pg_temp.call_assert(jsonb_array_length(r->'rows')=2 and r->>'older'='',
    'mobile history includes both restored historical call records');
  perform pg_temp.call_assert(public.whatsapp_window_open(org,line,'15555550198'),
    'real missed incoming call opens the Meta service window');
  perform pg_temp.call_assert(not public.whatsapp_window_open(org,line,'15555550101'),
    'unanswered outgoing call does not open the service window');
  perform pg_temp.call_assert(public.whatsapp_window_open(org,line,'15555550102'),
    'accepted outgoing call opens the service window from acceptance');
  perform pg_temp.call_assert(not public.whatsapp_window_open(org,line,'15555550103')
    and not public.whatsapp_window_open(org,line,'15555550107'),
    'expired real calls stay expired after contact projection and backfill');
  perform pg_temp.call_assert(not public.whatsapp_window_open(org,line,'15555550104'),
    'explicit opt-out still blocks messaging after a real incoming call');
  perform pg_temp.call_assert(not public.whatsapp_window_open(org,current_setting('test.calls.line_other')::uuid,'15555550102'),
    'accepted outgoing call cannot authorize a different line');

  r:=public.whatsapp_conversation_history(org,line,'15555550108');
  second_page:=public.whatsapp_conversation_history(org,line,'15555550108',r->>'older');
  third_page:=public.whatsapp_conversation_history(org,line,'15555550108',second_page->>'older');
  all_rows:=(r->'rows')||(second_page->'rows')||(third_page->'rows');
  perform pg_temp.call_assert(jsonb_array_length(r->'rows')=100 and jsonb_array_length(second_page->'rows')=100
    and jsonb_array_length(third_page->'rows')=2 and third_page->>'older'='',
    'combined mobile history paginates all 202 tied-time events');
  perform pg_temp.call_assert((r->>'older') like 'call:%' and (second_page->>'older') not like 'call:%'
    and (select count(distinct x->>'id')=202 from jsonb_array_elements(all_rows) x),
    'call and message cursors yield no duplicates or omissions');

  perform pg_temp.call_denied(format('select public.whatsapp_conversation_history(%L,%L,%L,%L)',org,line,'15555550198',
    'call:'||current_setting('test.calls.other_line_id')),'P0002','cursor from another line is rejected');
  perform pg_temp.call_denied(format('select public.whatsapp_conversation_history(%L,%L,%L,%L)',org,line,'15555550198',
    'call:'||current_setting('test.calls.other_tenant_id')),'P0002','cursor from another tenant is rejected');
  perform pg_temp.call_denied(format('select public.whatsapp_conversation_history(%L,%L,%L,%L)',org,line,'15555550102',
    'call:'||current_setting('test.calls.incoming_id')),'P0002','cursor from another customer is rejected');
  perform pg_temp.call_denied(format('select public.whatsapp_conversation_history(%L,%L,%L)',
    current_setting('test.calls.org_b'),current_setting('test.calls.line_b'),'15555550198'),
    '42501','another organization cannot be requested through the new RPC');
  perform pg_temp.call_denied(format('select public.whatsapp_workspace_read(%L)',current_setting('test.calls.org_b')),
    '42501','combined Inbox retains organization authorization');
  perform pg_temp.call_denied('select private.whatsapp_call_contacts_backfill()','42501','application role cannot execute call backfill');
  perform pg_temp.call_denied(format('select * from private.whatsapp_conversation_events(%L,%L,%L)',org,line,'15555550198'),
    '42501','application role cannot bypass public read authorization');
  perform pg_temp.call_denied('select * from public.whatsapp_calls','42501','raw call signaling records stay inaccessible');
  r:=public.whatsapp_call_history(org,line,200);
  perform pg_temp.call_assert(exists(select 1 from jsonb_array_elements(r->'rows') x
    where x->>'waId'='15555550104' and x->>'customerName'='Saved customer'),
    'call history resolves the canonical customer name');
  r:=public.whatsapp_call_queue(org,line);
  perform pg_temp.call_assert(exists(select 1 from jsonb_array_elements(r->'calls') x
    where x->>'waId'='15555550104' and x->>'customerName'='Saved customer'),
    'incoming call queue resolves the canonical customer name');
end $$;
reset role;

select pg_temp.call_assert(not has_function_privilege('anon','public.whatsapp_conversation_history(uuid,uuid,text,text)','EXECUTE'),
  'anonymous users cannot execute conversation history');
select pg_temp.call_assert((select provolatile='s' from pg_proc where oid='public.whatsapp_conversation_history(uuid,uuid,text,text)'::regprocedure),
  'mobile conversation RPC remains safe for read-only PostgREST transactions');

-- The existing second owner has no special authority in the first company.
do $$
declare
  org uuid:=current_setting('test.calls.org_a')::uuid;
  line uuid:=current_setting('test.calls.line_a')::uuid;
  other_line uuid:=current_setting('test.calls.line_other')::uuid;
  member uuid;
  team uuid;
begin
  insert into public.roles(organization_id,key,name) values(org,'wa_test_team','Test team') returning id into team;
  insert into public.organization_memberships(organization_id,user_id,status)
    values(org,'81c00000-0000-4000-8000-000000000002','active') returning id into member;
  insert into public.membership_roles(organization_id,membership_id,role_id) values(org,member,team);
  perform set_config('request.jwt.claim.sub','81c00000-0000-4000-8000-000000000001',true);
  insert into public.whatsapp_calls(organization_id,connection_id,provider_call_id,direction,customer_wa_id,status,started_at,assigned_user_id)
    select org,line,'auto-'||d,d,'15555550203','connected',now(),'81c00000-0000-4000-8000-000000000002'::uuid
    from unnest(array['USER_INITIATED','BUSINESS_INITIATED']) d;
  perform pg_temp.call_assert((public.whatsapp_recording_policy(org,line,'{}')->>'record')::boolean=false,'recording defaults off');
  perform pg_temp.call_assert((public.whatsapp_recording_policy(org,line,'{"enabled":true}')->>'record')::boolean,'manager can enable one number');
  perform pg_temp.call_assert((public.whatsapp_recording_policy(org,other_line,'{}')->>'record')::boolean=false,'another number stays off');
  perform pg_temp.call_assert(not (public.whatsapp_recording_policy(org,line,'{"call":"auto-USER_INITIATED","notice":"quality-v1"}')->>'autoStart')::boolean,'no capture for another agent');
  perform pg_temp.call_assert(public.whatsapp_access_assign(org,team,line::text),'owner assigns line');
  perform set_config('request.jwt.claim.sub','81c00000-0000-4000-8000-000000000002',true);
  perform pg_temp.call_assert((public.whatsapp_recording_policy(org,line,'{"call":"missing","notice":"quality-v1"}')->>'autoStart')::boolean=false,'no automatic capture for unknown calls');
  perform pg_temp.call_assert(not (public.whatsapp_recording_policy(org,line,'{"call":"auto-USER_INITIATED"}')->>'autoStart')::boolean,'old client without notice cannot auto-start');
  perform pg_temp.call_assert((public.whatsapp_recording_policy(org,line,'{"call":"auto-USER_INITIATED","notice":"quality-v1"}')->>'autoStart')::boolean,'incoming assigned call starts without a message');
  perform pg_temp.call_assert((public.whatsapp_recording_policy(org,line,'{"call":"auto-BUSINESS_INITIATED","notice":"quality-v1"}')->>'autoStart')::boolean,'outgoing assigned call starts without a message');
  update public.whatsapp_calls set ended_at=now(),status='ended' where organization_id=org and provider_call_id='auto-USER_INITIATED';
  perform pg_temp.call_assert(not (public.whatsapp_recording_policy(org,line,'{"call":"auto-USER_INITIATED","notice":"quality-v1"}')->>'autoStart')::boolean,'ended calls excluded');
  perform pg_temp.call_denied(format('select public.whatsapp_recording_policy(%L,%L,%L)',org,line,'{"enabled":false}'),'42501','staff cannot change recording');
  perform public.whatsapp_phonebook(org,'{"items":[{"phone":"15555550202","name":"Sample"}]}');
  perform pg_temp.call_assert(jsonb_array_length(public.whatsapp_phonebook(org,'{"search":"Sample"}')->'contacts')=1,'phonebook sync');
  perform pg_temp.call_assert(public.whatsapp_access(org)->>'line'=line::text,'staff receive the assigned number');
  perform pg_temp.call_assert(public.whatsapp_access(org)->>'roles' is null,'staff cannot list role assignments');
  perform public.whatsapp_workspace_read(org,'inbox',line);
  perform pg_temp.call_denied(format('select public.whatsapp_workspace_read(%L)',org),'42501','staff cannot request all inboxes');
  perform pg_temp.call_denied(format('select public.whatsapp_call_history(%L,%L)',org,other_line),'42501','staff cannot access another call history');
  perform pg_temp.call_denied(format('select public.whatsapp_access_assign(%L,%L,%L)',org,team,other_line),'42501','staff cannot assign numbers');
  perform set_config('request.jwt.claim.sub','81c00000-0000-4000-8000-000000000001',true);
  perform pg_temp.call_assert(jsonb_array_length(public.whatsapp_phonebook(org,'{"search":""}')->'contacts')=0,'staff address book is private');
  perform pg_temp.call_assert(not has_function_privilege('authenticated','public.exotel_sales(jsonb)','EXECUTE')
    and not has_function_privilege('anon','public.exotel_sales(jsonb)','EXECUTE'),'Exotel routing is server-only');
  declare
    actor jsonb:=jsonb_build_object('org',org,'line',line,'person','81c00000-0000-4000-8000-000000000001');
    staff jsonb:=actor||'{"person":"81c00000-0000-4000-8000-000000000002"}'::jsonb;
    current_line jsonb;
    incoming jsonb;
  begin
    perform pg_temp.call_denied(format('select public.exotel_sales(%L)',staff||'{"op":"settings"}'::jsonb),'42501','no employee routing settings');
    current_line:=public.exotel_sales(actor||'{"op":"link","phone":"914012345678","sealed":"fixture"}'::jsonb);
    incoming:=jsonb_build_object('op','incoming','phone','914012345678','route',current_line->>'route');
    perform pg_temp.call_assert(not (public.exotel_sales(incoming)->>'record')::boolean,'no recording before setup');
    perform public.exotel_sales(actor||jsonb_build_object('op','team','enabled',true,'route',current_line->>'route',
       'agents',jsonb_build_object(staff->>'person','919000000001')));
    perform pg_temp.call_assert(public.exotel_sales(incoming)='{"record":true}'::jsonb,'incoming uses owner recording preference and exposes no credentials');
    perform pg_temp.call_assert(not (public.exotel_sales(incoming||'{"phone":"914012345670"}'::jsonb)->>'record')::boolean,'wrong number fails closed');
    perform pg_temp.call_assert(public.exotel_sales(staff||'{"op":"status"}'::jsonb)='{"record":true,"available":true}'::jsonb,'assigned agent sees capability only');
    perform pg_temp.call_denied(format('select public.exotel_sales(%L)',staff||'{"op":"dial","to":"919000000009"}'::jsonb),'42501','no dialing an unknown recipient');
    perform pg_temp.call_assert((public.exotel_sales(staff||'{"op":"dial","to":"15555550198"}'::jsonb)->>'record')::boolean,'outbound uses owner preference');
    perform pg_temp.call_assert(public.exotel_sales(staff||'{"op":"dial","to":"15555550198"}'::jsonb)='{"busy":true}'::jsonb,'duplicate request suppressed');
    perform public.whatsapp_recording_policy(org,line,'{"enabled":false}');
    perform pg_temp.call_assert(public.exotel_sales(incoming)='{"record":false}'::jsonb,'owner off selects unrecorded branch');
    perform public.exotel_sales(actor||'{"op":"unlink"}'::jsonb);
    perform pg_temp.call_assert(not (public.exotel_sales(staff||'{"op":"status"}'::jsonb)->>'available')::boolean,'unlink disables dialing');
  end;
  perform pg_temp.call_assert(not (public.whatsapp_recording_policy(org,line,'{"enabled":false,"call":"auto-BUSINESS_INITIATED","notice":"quality-v1"}')->>'autoStart')::boolean,'owner disables active recording');
  perform pg_temp.call_assert(public.whatsapp_access_assign(org,team,''),'owner revokes access');
  perform set_config('request.jwt.claim.sub','81c00000-0000-4000-8000-000000000002',true);
  perform pg_temp.call_denied(format('select public.whatsapp_workspace_read(%L,%L,%L)',org,'inbox',line),'42501','revocation takes effect on the next request');
end $$;
rollback;
