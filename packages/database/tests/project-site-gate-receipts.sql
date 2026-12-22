\set ON_ERROR_STOP on
\ir project-site-gate-fixture.sql
reset role;
create function pg_temp.gate_assert(value boolean,label text) returns void language plpgsql as $$
begin
 if value is distinct from true then raise exception 'FAIL: %',label;end if;
 raise notice 'PASS: %',label;
end;
$$;
create function pg_temp.gate_denied(command text,expected text,label text) returns void language plpgsql as $$
begin
 begin
  execute command;
 exception when others then
  if sqlstate=expected then raise notice 'PASS: %',label;return;end if;
  raise;
 end;
 raise exception 'FAIL: %',label;
end;
$$;
create function pg_temp.gate_call(operation text,r jsonb) returns jsonb language plpgsql as $$
begin
 if operation not in ('commit','receipt_read') then raise exception 'Invalid test operation';end if;
 return case operation when 'commit' then public.project_site_gate_commit(
  (r->>'org')::uuid,(r->>'project')::uuid,r->>'kind',r->>'description',r->>'notes',(r->>'submission')::uuid)
 else public.project_site_gate_receipt_read(
  (r->>'org')::uuid,(r->>'project')::uuid,r->>'kind',r->>'description',r->>'notes',(r->>'submission')::uuid) end;
end;
$$;
select pg_get_functiondef('public.project_site_command(uuid,uuid,text,jsonb)'::regprocedure) as canonical_definition \gset
select jsonb_build_object('org','dddddddd-dddd-4ddd-8ddd-dddddddddddd','project',:'gate_project',
 'kind','visitor','description','  Original visitor at the east gate  ','notes',E'  Original note\n保留  ',
 'submission','a1111111-1111-4111-8111-111111111111') as gate_request \gset
select pg_temp.gate_assert(
 (select provolatile='s' from pg_proc where oid='public.project_site_gate_context(uuid,uuid)'::regprocedure)
 and (select provolatile='s' from pg_proc where oid='public.project_site_gate_receipt_read(uuid,uuid,text,text,text,uuid)'::regprocedure),
 'gate context and receipt lookup are stable reads');
set local role authenticated;
select pg_temp.gate_assert(public.project_site_gate_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'gate_project')=
 jsonb_build_object('organizationId','dddddddd-dddd-4ddd-8ddd-dddddddddddd','projectId',:'gate_project',
  'access',jsonb_build_object('schemaVersion',1,'complete',true,'submit',true)),
 'gate context is the exact complete current capability');
select pg_temp.gate_assert(pg_temp.gate_call('receipt_read',:'gate_request'::jsonb) is null,
 'missing gate receipt is unknown');
reset role;
select pg_temp.gate_assert(not exists(select 1 from private.project_site_gate_receipts where project_id=:'gate_project')
 and not exists(select 1 from private.site_gate where project_id=:'gate_project'),
 'context and missing lookup never create an entry or claim');
set local role authenticated;
-- Deliberately discard the successful transport response, then read independently.
select pg_temp.gate_call('commit',:'gate_request'::jsonb) is not null as discarded_response \gset
select pg_temp.gate_call('receipt_read',:'gate_request'::jsonb) as first_receipt \gset
select pg_temp.gate_assert(:'first_receipt'::jsonb=jsonb_build_object('id',(:'first_receipt'::jsonb->>'id')::uuid,'action','gate_add'),
 'lost gate response is recovered from its exact original entry receipt');
select pg_temp.gate_assert(pg_temp.gate_call('commit',:'gate_request'::jsonb)=:'first_receipt'::jsonb,
 'identical gate retry returns the original entry');
reset role;
select pg_temp.gate_assert((select count(*)=1 from private.site_gate where project_id=:'gate_project')
 and (select count(*)=1 from private.site_events where project_id=:'gate_project' and action like 'gate.%')
 and (select count(*)=1 from private.project_site_gate_receipts where project_id=:'gate_project')
 and (select description='Original visitor at the east gate' and notes=E'  Original note\n保留  '
  from private.site_gate where id=(:'first_receipt'::jsonb->>'id')::uuid),
 'one canonical entry and audit preserve trimmed description and exact notes');
set local role authenticated;
select pg_temp.gate_denied(format('select pg_temp.gate_call(%L,%L::jsonb)',operation,:'gate_request'::jsonb||patch),
 '40001','gate submission rejects changed '||label)
from(values('kind','{"kind":"labour"}'::jsonb),
 ('description','{"description":"Original visitor at the east gate"}'::jsonb),
 ('notes','{"notes":"Changed note"}'::jsonb)) p(label,patch)
cross join(values('commit'),('receipt_read')) o(operation);
select pg_temp.gate_assert(true,'raw identity changes cannot reuse an accepted gate submission');
reset role;
insert into public.projects(organization_id,customer_id,name,code,industry_id,created_by)
select organization_id,customer_id,'Gate scope test only','gate-scope-only',industry_id,created_by
from public.projects where id=:'gate_project' returning id as other_project \gset
set local role authenticated;
select pg_temp.gate_denied(format('select pg_temp.gate_call(%L,%L::jsonb)',operation,
 :'gate_request'::jsonb||jsonb_build_object('project',:'other_project')),
 '40001','accepted gate submission cannot move to another accessible project')
from(values('commit'),('receipt_read')) o(operation);
select public.project_site_command('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'gate_project','gate_add',
 '{"kind":"security_round","description":"Later independent round","notes":"Independent canonical entry"}'::jsonb);
select pg_temp.gate_assert(pg_temp.gate_call('receipt_read',:'gate_request'::jsonb)=:'first_receipt'::jsonb
 and pg_temp.gate_call('commit',:'gate_request'::jsonb)=:'first_receipt'::jsonb,
 'later independent entries do not replace or duplicate the original receipt');
reset role;
select pg_temp.gate_assert((select count(*)=2 from private.site_gate where project_id=:'gate_project')
 and (select count(*)=2 from private.site_events where project_id=:'gate_project' and action like 'gate.%'),
 'historical gate receipt reads do not append another entry or audit');

savepoint gate_kinds;
set local role authenticated;
select pg_temp.gate_assert(pg_temp.gate_call('commit',:'gate_request'::jsonb||
 jsonb_build_object('kind',kind,'submission',gen_random_uuid()))->>'action'='gate_add',
 'all five existing canonical gate kinds retain their behavior')
from unnest(array['material_delivery','visitor','labour','security_round','curing']) kind;
rollback to savepoint gate_kinds;
release savepoint gate_kinds;

savepoint gate_text_semantics;
set local role authenticated;
select pg_temp.gate_call('commit',:'gate_request'::jsonb||jsonb_build_object(
 'submission',gen_random_uuid(),'description',E' \tX\n ','notes',E'\tNotes\n')) as tab_receipt \gset
reset role;
select pg_temp.gate_assert((select description=E'\tX\n' and notes=E'\tNotes\n'
 from private.site_gate where id=(:'tab_receipt'::jsonb->>'id')::uuid),
 'gate canonical trimming removes spaces while retaining tabs and newlines');
set local role authenticated;
select pg_temp.gate_call('commit',:'gate_request'::jsonb||jsonb_build_object(
 'submission',gen_random_uuid(),'description',chr(160)||'X'||chr(160),'notes','')) as nbsp_receipt \gset
select pg_temp.gate_call('commit',:'gate_request'::jsonb||jsonb_build_object(
 'submission',gen_random_uuid(),'description',repeat(chr(128578),1500),'notes','')) as unicode_receipt \gset
reset role;
select pg_temp.gate_assert((select description=chr(160)||'X'||chr(160)
 from private.site_gate where id=(:'nbsp_receipt'::jsonb->>'id')::uuid)
 and (select length(description)=1500 and octet_length(description)=6000
 from private.site_gate where id=(:'unicode_receipt'::jsonb->>'id')::uuid),
 'gate description bounds count Unicode code points and retain nonbreaking spaces');
set local role authenticated;
select pg_temp.gate_denied(format('select pg_temp.gate_call(''commit'',%L::jsonb)',
 :'gate_request'::jsonb||jsonb_build_object('submission',gen_random_uuid(),'description',chr(128578)||'X')),
 '22023','two Unicode code points do not satisfy the three-character gate minimum');
select pg_temp.gate_denied(format('select pg_temp.gate_call(''commit'',%L::jsonb)',
 :'gate_request'::jsonb||jsonb_build_object('submission',gen_random_uuid(),'description',repeat(chr(128578),1501),'notes','')),
 '22023','gate maximum is fifteen hundred Unicode code points');
select :'gate_request'::jsonb||jsonb_build_object('submission',gen_random_uuid(),'notes','',
 'description','Gate'||repeat(' ',16000-octet_length(jsonb_build_object(
  'kind','visitor','description','Gate','notes','')::text))) as byte_boundary_request \gset
select pg_temp.gate_call('commit',:'byte_boundary_request'::jsonb) as byte_boundary_receipt \gset
reset role;
select pg_temp.gate_assert((select description='Gate' from private.site_gate
 where id=(:'byte_boundary_receipt'::jsonb->>'id')::uuid)
 and (select request->>'description'=:'byte_boundary_request'::jsonb->>'description'
 from private.project_site_gate_receipts where submission_id=(:'byte_boundary_request'::jsonb->>'submission')::uuid),
 'gate accepts the exact canonical JSON byte limit without trimming request identity');
set local role authenticated;
select pg_temp.gate_denied(format('select pg_temp.gate_call(''commit'',%L::jsonb)',
 :'byte_boundary_request'::jsonb||jsonb_build_object('submission',gen_random_uuid(),
  'description',(:'byte_boundary_request'::jsonb->>'description')||' ')),
 '22023','one byte above the canonical gate JSON budget is rejected');
select :'gate_request'::jsonb||jsonb_build_object('submission',gen_random_uuid(),
 'kind','labour','description','abc','notes',repeat(chr(1),2657)||'/////') as escaped_boundary_request \gset
select pg_temp.gate_call('commit',:'escaped_boundary_request'::jsonb) as escaped_boundary_receipt \gset
reset role;
select pg_temp.gate_assert(octet_length(jsonb_build_object('kind','labour','description','abc',
 'notes',repeat(chr(1),2657)||'/////')::text)=16000
 and (select notes=repeat(chr(1),2657)||'/////' from private.site_gate
 where id=(:'escaped_boundary_receipt'::jsonb->>'id')::uuid),
 'canonical gate JSON accepts control characters and literal slashes at sixteen thousand bytes');
set local role authenticated;
select pg_temp.gate_denied(format('select pg_temp.gate_call(''commit'',%L::jsonb)',
 :'escaped_boundary_request'::jsonb||jsonb_build_object('submission',gen_random_uuid(),
 'notes',repeat(chr(1),2657)||'//////')),
 '22023','one extra slash exceeds the canonical gate JSON byte budget');
rollback to savepoint gate_text_semantics;
release savepoint gate_text_semantics;

create function pg_temp.fail_gate_receipt_completion() returns trigger language plpgsql as $$
begin raise exception 'Injected gate receipt storage failure' using errcode='23514';end;
$$;
savepoint gate_storage_failure;
create trigger test_gate_receipt_failure before update on private.project_site_gate_receipts
 for each row execute function pg_temp.fail_gate_receipt_completion();
set local role authenticated;
select pg_temp.gate_denied(format('select pg_temp.gate_call(''commit'',%L::jsonb)',
 :'gate_request'::jsonb||'{"submission":"a2222222-2222-4222-8222-222222222222"}'::jsonb),
 '23514','post-write receipt storage failure rejects the operation');
reset role;
select pg_temp.gate_assert((select count(*)=1 from private.project_site_gate_receipts where project_id=:'gate_project')
 and (select count(*)=2 from private.site_gate where project_id=:'gate_project')
 and (select count(*)=2 from private.site_events where project_id=:'gate_project' and action like 'gate.%'),
 'entry audit and receipt roll back together after a post-write failure');
rollback to savepoint gate_storage_failure;
release savepoint gate_storage_failure;

set local role authenticated;
set local request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
select pg_temp.gate_assert(public.project_site_gate_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'gate_project')->'access'->>'submit'='true'
 and pg_temp.gate_call('receipt_read',:'gate_request'::jsonb) is null,
 'assigned watchman can append but cannot read another actors receipt');
select pg_temp.gate_call('commit',:'gate_request'::jsonb) as watchman_receipt \gset
select pg_temp.gate_assert(:'watchman_receipt'::jsonb<>:'first_receipt'::jsonb
 and pg_temp.gate_call('receipt_read',:'gate_request'::jsonb)=:'watchman_receipt'::jsonb,
 'same submission UUID belongs independently to each originating actor');

savepoint gate_write_revoke;
reset role;
update private.site_team set role='site_engineer' where project_id=:'gate_project'
 and user_id='22222222-2222-4222-8222-222222222222';
set local role authenticated;
select pg_temp.gate_assert(public.project_site_gate_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'gate_project')->'access'=
 '{"schemaVersion":1,"complete":true,"submit":false}'::jsonb
 and pg_temp.gate_call('receipt_read',:'gate_request'::jsonb)=:'watchman_receipt'::jsonb
 and pg_temp.gate_call('commit',:'gate_request'::jsonb)=:'watchman_receipt'::jsonb,
 'revoked gate write permission retains exact own receipt under current site read access');
select pg_temp.gate_denied(format('select pg_temp.gate_call(''commit'',%L::jsonb)',
 :'gate_request'::jsonb||'{"submission":"b2222222-2222-4222-8222-222222222222"}'::jsonb),
 '42501','read-only site engineer cannot append a new gate entry');
reset role;
update private.site_team set active=false where project_id=:'gate_project'
 and user_id='22222222-2222-4222-8222-222222222222';
set local role authenticated;
select pg_temp.gate_denied(format('select pg_temp.gate_call(%L,%L::jsonb)',operation,:'gate_request'::jsonb),
 '42501','revoked site read access hides the accepted gate receipt')
from(values('commit'),('receipt_read')) o(operation);
rollback to savepoint gate_write_revoke;
release savepoint gate_write_revoke;

savepoint gate_phase;
reset role;
update private.site_state set stage='handover' where project_id=:'gate_project';
set local role authenticated;
select pg_temp.gate_assert(public.project_site_gate_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'gate_project')->'access'->>'submit'='false'
 and pg_temp.gate_call('receipt_read',:'gate_request'::jsonb)=:'watchman_receipt'::jsonb
 and pg_temp.gate_call('commit',:'gate_request'::jsonb)=:'watchman_receipt'::jsonb,
 'execution phase changes hold new entries without hiding an accepted receipt');
select pg_temp.gate_denied(format('select pg_temp.gate_call(''commit'',%L::jsonb)',
 :'gate_request'::jsonb||'{"submission":"b3333333-3333-4333-8333-333333333333"}'::jsonb),
 '42501','canonical phase failure leaves no new receipt');
select pg_temp.gate_assert(pg_temp.gate_call('receipt_read',:'gate_request'::jsonb||
 '{"submission":"b3333333-3333-4333-8333-333333333333"}'::jsonb) is null,
 'failed gate claim remains unknown rather than accepted');
rollback to savepoint gate_phase;
release savepoint gate_phase;

savepoint gate_roles;
reset role;
set local request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
select pg_temp.gate_assert(public.project_site_gate_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'gate_project')->'access'->>'submit'='false',
 'assigned site engineer does not gain watchman permission');
update private.site_team set role='manager' where project_id=:'gate_project'
 and user_id='33333333-3333-4333-8333-333333333333';
select pg_temp.gate_assert(public.project_site_gate_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'gate_project')->'access'->>'submit'='true',
 'assigned manager retains canonical gate permission');
update private.site_team set role='site_engineer' where project_id=:'gate_project'
 and user_id='33333333-3333-4333-8333-333333333333';
insert into public.membership_roles(organization_id,membership_id,role_id)
select m.organization_id,m.id,r.id from public.organization_memberships m
join public.roles r on r.organization_id=m.organization_id and r.key='admin'
where m.organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' and m.user_id='33333333-3333-4333-8333-333333333333';
select pg_temp.gate_assert(public.project_site_gate_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'gate_project')->'access'->>'submit'='true',
 'company admin retains all-rounder gate permission with an assigned role');
rollback to savepoint gate_roles;
release savepoint gate_roles;

savepoint gate_industry;
reset role;
update public.projects set industry_id=(select id from public.industries where key='interior') where id=:'gate_project';
set local role authenticated;
select pg_temp.gate_assert(public.project_site_gate_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'gate_project')->'access'->>'submit'='true',
 'gate context adds no construction-only restriction');
rollback to savepoint gate_industry;
release savepoint gate_industry;

savepoint gate_membership;
reset role;
update public.organization_memberships set status='suspended' where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
 and user_id='22222222-2222-4222-8222-222222222222';
set local role authenticated;
select pg_temp.gate_denied(format('select pg_temp.gate_call(''receipt_read'',%L::jsonb)',:'gate_request'::jsonb),
 '42501','gate receipt requires current active membership');
rollback to savepoint gate_membership;
release savepoint gate_membership;
savepoint gate_entitlement;
reset role;
insert into public.organization_entitlements(organization_id,module_id,enabled,source)
select 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',id,false,'manual' from public.modules where key='projects'
on conflict(organization_id,module_id,source) do update set enabled=false;
set local role authenticated;
select pg_temp.gate_denied(format('select pg_temp.gate_call(''receipt_read'',%L::jsonb)',:'gate_request'::jsonb),
 '42501','gate receipt requires current projects entitlement');
rollback to savepoint gate_entitlement;
release savepoint gate_entitlement;
savepoint gate_inactive;
reset role;
update public.projects set status='inactive' where id=:'gate_project';
set local role authenticated;
select pg_temp.gate_denied(format('select pg_temp.gate_call(''receipt_read'',%L::jsonb)',:'gate_request'::jsonb),
 '42501','gate receipt requires the canonical active project scope');
rollback to savepoint gate_inactive;
release savepoint gate_inactive;

set local role authenticated;
select pg_temp.gate_denied(format('select pg_temp.gate_call(''receipt_read'',%L::jsonb)',
 :'gate_request'::jsonb||jsonb_build_object('org',gen_random_uuid())),
 '42501','gate receipt cannot cross organization scope');
select pg_temp.gate_denied(format('select pg_temp.gate_call(''receipt_read'',%L::jsonb)',
 :'gate_request'::jsonb||jsonb_build_object('project',gen_random_uuid())),
 '42501','gate receipt cannot cross unavailable project scope');
select pg_temp.gate_denied(format('select pg_temp.gate_call(%L,%L::jsonb)',operation,:'gate_request'::jsonb||patch),
 '22023','gate request rejects invalid '||label)
from(values('kind','{"kind":"unknown"}'::jsonb),('description','{"description":"  x  "}'::jsonb),
 ('notes','{"notes":null}'::jsonb),('submission','{"submission":null}'::jsonb),
 ('description length',jsonb_build_object('description',repeat('x',1501))),
 ('notes length',jsonb_build_object('notes',repeat('x',3001))),
 ('UTF-8 size',jsonb_build_object('description',repeat(chr(128578),1500),'notes',repeat(chr(128578),3000))))
 p(label,patch) cross join(values('commit'),('receipt_read')) o(operation);
select pg_temp.gate_assert(true,'canonical gate input limits also bind read lookup identity');
select pg_temp.gate_denied('select * from private.project_site_gate_receipts','42501','gate receipt table denies direct authenticated reads');
select pg_temp.gate_denied('delete from private.project_site_gate_receipts','42501','gate receipt table denies direct authenticated deletion');
reset role;
select pg_temp.gate_denied('update private.project_site_gate_receipts set request=request||''{"notes":"replacement"}''::jsonb',
 '23514','accepted gate receipts and raw identity cannot be rewritten');
select pg_temp.gate_assert(pg_get_functiondef('public.project_site_command(uuid,uuid,text,jsonb)'::regprocedure)=:'canonical_definition',
 'gate wrappers leave the canonical site command unchanged');
select pg_temp.gate_assert(not exists(select 1 from private.project_site_gate_receipts where project_id=:'gate_project' and receipt is null),
 'failed gate operations leave no committed placeholder');
set local role anon;
select pg_temp.gate_denied(format('select pg_temp.gate_call(%L,%L::jsonb)',operation,:'gate_request'::jsonb),
 '42501','anonymous callers cannot commit or inspect gate receipts') from(values('commit'),('receipt_read')) o(operation);
reset role;
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
savepoint gate_reset;
select public.owner_test_data_reset_preview('dddddddd-dddd-4ddd-8ddd-dddddddddddd') as reset_preview \gset
select pg_temp.gate_assert((:'reset_preview'::jsonb->'counts'->>'private.project_site_gate_receipts')::integer=2,
 'guarded reset preview includes gate receipts');
select pg_temp.gate_denied(format('select public.owner_test_data_reset_execute(%L,%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'reset_preview'::jsonb->>'required_phrase',:'reset_preview'::jsonb->>'signature'),
 '23514','unmarked project history remains immutable during an owner reset');
select pg_temp.gate_assert((select count(*)=2 from private.project_site_gate_receipts where project_id=:'gate_project')
 and exists(select 1 from private.project_agreement_events where project_id=:'gate_project'),
 'rejected unmarked reset preserves gate receipts and agreement history');
-- The guarded history cleanup explicitly requires a TEST ONLY customer. Mark
-- only this disposable fixture inside the reset savepoint, then re-preview.
update public.customers c set display_name='TEST ONLY — Gate receipt reset fixture'
from public.projects p where p.organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
 and p.id=:'gate_project' and c.organization_id=p.organization_id and c.id=p.customer_id;
select public.owner_test_data_reset_preview('dddddddd-dddd-4ddd-8ddd-dddddddddddd') as reset_preview \gset
select public.owner_test_data_reset_execute('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 :'reset_preview'::jsonb->>'required_phrase',:'reset_preview'::jsonb->>'signature');
select pg_temp.gate_assert(not exists(select 1 from private.project_site_gate_receipts
 where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'),'confirmed owner reset removes its gate receipts');
rollback to savepoint gate_reset;
release savepoint gate_reset;
rollback;
