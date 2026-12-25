\set ON_ERROR_STOP on
\ir project-item-schedule-receipt-fixture.sql

reset role;
create function pg_temp.receipt_assert(value boolean,label text)
returns void language plpgsql as $$
begin
 if value is distinct from true then raise exception 'FAIL: %',label;end if;
 raise notice 'PASS: %',label;
end;
$$;
create function pg_temp.receipt_denied(statement text,expected_state text,label text)
returns void language plpgsql as $$
begin
 begin execute statement;
 exception when others then
  if sqlstate=expected_state then raise notice 'PASS: %',label;return;end if;
  raise exception 'FAIL: % (unexpected %: %)',label,sqlstate,sqlerrm;
 end;
 raise exception 'FAIL: % (operation was allowed)',label;
end;
$$;
-- Exercise both real public signatures using the same named-value object.
create function pg_temp.receipt_call(operation text,request jsonb)
returns jsonb language plpgsql as $$
declare result jsonb;
begin
 if operation not in ('commit','receipt_read') then raise exception 'Invalid test operation';end if;
 execute format('select public.%I($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
  'project_stage_item_schedule_'||operation) into result using
  (request->>'org')::uuid,(request->>'project')::uuid,(request->>'stage')::uuid,
  request->>'kind',(request->>'index')::integer,request->>'title',
  (request->>'start')::date,(request->>'finish')::date,request->>'note',
  (request->>'version')::integer,(request->>'submission')::uuid;
 return result;
end;
$$;
select jsonb_build_object('org','dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 'project',:'schedule_project','stage',:'schedule_foundation','kind','work','index',0,
 'title','  Reinforcement and concrete work  ','start',current_date+30,'finish',current_date+32,
 'note',E'  Lost-response planning note\n保留  ','version',0,
 'submission','a1111111-1111-4111-8111-111111111111') as receipt_request \gset
select pg_get_functiondef('public.project_stage_item_schedule_save(uuid,uuid,uuid,text,integer,text,date,date,text,integer)'::regprocedure)
 as canonical_definition \gset
select pg_temp.receipt_assert((select provolatile='s' from pg_proc
 where oid='public.project_stage_item_schedule_receipt_read(uuid,uuid,uuid,text,integer,text,date,date,text,integer,uuid)'::regprocedure),
 'receipt lookup is a stable read-only function');
set local role authenticated;
select pg_temp.receipt_assert(pg_temp.receipt_call('receipt_read',:'receipt_request'::jsonb) is null,
 'missing schedule receipt is unknown');
reset role;
select pg_temp.receipt_assert(not exists(select 1 from private.project_stage_item_schedule_receipts
 where project_id=:'schedule_project') and not exists(select 1 from private.project_stage_item_schedule_history
 where project_id=:'schedule_project'), 'missing receipt lookup never invokes the writer');

set local role authenticated;
-- Discard the returned receipt, as if the committed response were lost. Only
-- the independent lookup below is used to identify the accepted submission.
select pg_temp.receipt_call('commit',:'receipt_request'::jsonb) is not null as ignored_response \gset
select pg_temp.receipt_call('receipt_read',:'receipt_request'::jsonb) as recovered_receipt \gset
select pg_temp.receipt_assert(:'recovered_receipt'::jsonb='{"saved":true,"version":1}'::jsonb,
 'lost response is recovered from the exact accepted receipt');
select pg_temp.receipt_assert(pg_temp.receipt_call('commit',
 :'receipt_request'::jsonb||'{"title":"Reinforcement and concrete work"}'::jsonb)=:'recovered_receipt'::jsonb,
 'equal retry returns the original receipt with canonical title normalization');
reset role;
select pg_temp.receipt_assert(
 (select count(*)=1 from private.project_stage_item_schedule_receipts where project_id=:'schedule_project')
 and (select count(*)=1 from private.project_stage_item_schedule_history where project_id=:'schedule_project')
 and exists(select 1 from private.project_stage_item_schedule_receipts where project_id=:'schedule_project'
  and actor_id='11111111-1111-4111-8111-111111111111'
  and submission_id='a1111111-1111-4111-8111-111111111111'
  and request->>'title'='Reinforcement and concrete work'
  and request->>'note'=E'  Lost-response planning note\n保留  '
  and receipt='{"saved":true,"version":1}'::jsonb),
 'equal retry creates one version and preserves the original untrimmed note');

set local role authenticated;
select pg_temp.receipt_denied(format('select pg_temp.receipt_call(%L,%L::jsonb)',operation,
 :'receipt_request'::jsonb||patch),'40001','receipt key rejects changed '||label||' on '||operation)
from (values
 ('note','{"note":"Changed input"}'::jsonb),
 ('date',jsonb_build_object('start',current_date+31)),
 ('title','{"title":"Other canonical title"}'::jsonb),
 ('kind','{"kind":"check"}'::jsonb),
 ('index','{"index":1}'::jsonb),
 ('stage',jsonb_build_object('stage',:'schedule_design')),
 ('base version','{"version":1}'::jsonb)) p(label,patch)
cross join (values('commit'),('receipt_read')) o(operation);
select pg_temp.receipt_assert(true,'changed payload and target cannot reuse an accepted submission');
reset role;
insert into public.projects(organization_id,customer_id,name,code,industry_id,created_by)
select organization_id,customer_id,'Receipt scope test only','receipt-scope-only',industry_id,created_by
from public.projects where id=:'schedule_project' returning id as other_project \gset
set local role authenticated;
select pg_temp.receipt_denied(format('select pg_temp.receipt_call(%L,%L::jsonb)',operation,
 :'receipt_request'::jsonb||jsonb_build_object('project',:'other_project')),
 '40001','same submission cannot move to another accessible project')
from (values('commit'),('receipt_read')) o(operation);

select public.project_stage_item_schedule_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project',
 :'schedule_foundation','work',0,'Reinforcement and concrete work',current_date+40,current_date+41,'Later independent update',1);
select pg_temp.receipt_assert(pg_temp.receipt_call('receipt_read',:'receipt_request'::jsonb)=:'recovered_receipt'::jsonb
 and pg_temp.receipt_call('commit',:'receipt_request'::jsonb)=:'recovered_receipt'::jsonb,
 'later independent versions do not replace the original receipt');
reset role;
select pg_temp.receipt_assert((select version=2 and note='Later independent update'
 from private.project_stage_item_schedule where stage_id=:'schedule_foundation' and item_kind='work' and item_index=0)
 and (select count(*)=2 from private.project_stage_item_schedule_history where project_id=:'schedule_project'),
 'historical receipt lookup and duplicate commit do not rewrite later work');

set local role authenticated;
select pg_temp.receipt_denied(format('select pg_temp.receipt_call(''commit'',%L::jsonb)',
 :'receipt_request'::jsonb||'{"submission":"a2222222-2222-4222-8222-222222222222","version":2,"title":"Wrong current source"}'::jsonb),
 '40001','canonical source failure rolls back the receipt claim');
select pg_temp.receipt_assert(pg_temp.receipt_call('receipt_read',
 :'receipt_request'::jsonb||'{"submission":"a2222222-2222-4222-8222-222222222222","version":2,"title":"Wrong current source"}'::jsonb) is null,
 'failed canonical write leaves no authoritative receipt');
reset role;
create function pg_temp.fail_receipt_completion() returns trigger language plpgsql as $$
begin raise exception 'Injected receipt storage failure' using errcode='23514';end;
$$;
savepoint receipt_storage_failure;
create trigger test_receipt_completion before update on private.project_stage_item_schedule_receipts
 for each row execute function pg_temp.fail_receipt_completion();
set local role authenticated;
select pg_temp.receipt_denied(format('select pg_temp.receipt_call(''commit'',%L::jsonb)',
 :'receipt_request'::jsonb||'{"submission":"a3333333-3333-4333-8333-333333333333","version":2}'::jsonb),
 '23514','receipt failure after canonical mutation rolls back the whole transaction');
reset role;
select pg_temp.receipt_assert((select count(*)=1 from private.project_stage_item_schedule_receipts where project_id=:'schedule_project')
 and (select count(*)=2 from private.project_stage_item_schedule_history where project_id=:'schedule_project')
 and (select version=2 from private.project_stage_item_schedule where stage_id=:'schedule_foundation' and item_kind='work' and item_index=0),
 'receipt and business history remain atomic after a post-write failure');
rollback to savepoint receipt_storage_failure;
release savepoint receipt_storage_failure;

set local role authenticated;
set local request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
select pg_temp.receipt_assert(pg_temp.receipt_call('receipt_read',:'receipt_request'::jsonb) is null,
 'another authorized actor cannot read the originating actor receipt');
select pg_temp.receipt_denied(format('select pg_temp.receipt_call(''commit'',%L::jsonb)',:'receipt_request'::jsonb),
 '40001','another actor cannot borrow the originating receipt to bypass the canonical version');
select (:'receipt_request'::jsonb||jsonb_build_object('stage',:'schedule_design','title','Prepare architectural design',
 'submission','b1111111-1111-4111-8111-111111111111')) as engineer_request \gset
select pg_temp.receipt_assert(pg_temp.receipt_call('commit',:'engineer_request'::jsonb)='{"saved":true,"version":1}'::jsonb,
 'assigned engineer receives a receipt under current planning authority');

savepoint receipt_write_revoked;
reset role;
update private.site_team set active=false where project_id=:'schedule_project'
 and user_id='33333333-3333-4333-8333-333333333333';
set local role authenticated;
select pg_temp.receipt_assert((public.project_stage_item_schedule_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project')->'can_submit')='false'::jsonb
 and pg_temp.receipt_call('receipt_read',:'engineer_request'::jsonb)='{"saved":true,"version":1}'::jsonb
 and pg_temp.receipt_call('commit',:'engineer_request'::jsonb)='{"saved":true,"version":1}'::jsonb,
 'revoked write permission still permits exact own receipt under current read access');
select pg_temp.receipt_denied(format('select pg_temp.receipt_call(''commit'',%L::jsonb)',
 :'engineer_request'::jsonb||'{"submission":"b2222222-2222-4222-8222-222222222222","version":1}'::jsonb),
 '42501','revoked write permission cannot create another receipt or mutation');
reset role;
update private.construction_project_roles set active=false where project_id=:'schedule_project'
 and user_id='33333333-3333-4333-8333-333333333333';
set local role authenticated;
select pg_temp.receipt_denied(format('select pg_temp.receipt_call(%L,%L::jsonb)',operation,:'engineer_request'::jsonb),
 '42501','revoked project read access hides an accepted receipt') from(values('commit'),('receipt_read')) o(operation);
rollback to savepoint receipt_write_revoked;
release savepoint receipt_write_revoked;

savepoint receipt_membership;
reset role;
update public.organization_memberships set status='suspended'
where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' and user_id='33333333-3333-4333-8333-333333333333';
set local role authenticated;
select pg_temp.receipt_denied(format('select pg_temp.receipt_call(''receipt_read'',%L::jsonb)',:'engineer_request'::jsonb),
 '42501','receipt read rechecks active membership');
rollback to savepoint receipt_membership;
release savepoint receipt_membership;

savepoint receipt_entitlement;
reset role;
insert into public.organization_entitlements(organization_id,module_id,enabled,source)
select 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',id,false,'manual' from public.modules where key='projects'
on conflict(organization_id,module_id,source) do update set enabled=false;
set local role authenticated;
select pg_temp.receipt_denied(format('select pg_temp.receipt_call(''receipt_read'',%L::jsonb)',:'engineer_request'::jsonb),
 '42501','receipt read rechecks current projects entitlement');
rollback to savepoint receipt_entitlement;
release savepoint receipt_entitlement;

savepoint receipt_inactive;
reset role;
update public.projects set status='inactive' where id=:'schedule_project';
set local role authenticated;
select pg_temp.receipt_denied(format('select pg_temp.receipt_call(''receipt_read'',%L::jsonb)',:'engineer_request'::jsonb),
 '42501','receipt read requires the current active project');
rollback to savepoint receipt_inactive;
release savepoint receipt_inactive;

set local role authenticated;
select pg_temp.receipt_denied(format('select pg_temp.receipt_call(''receipt_read'',%L::jsonb)',
 :'engineer_request'::jsonb||jsonb_build_object('org',gen_random_uuid())),
 '42501','receipt lookup cannot cross organization scope');
select pg_temp.receipt_denied(format('select pg_temp.receipt_call(''receipt_read'',%L::jsonb)',
 :'engineer_request'::jsonb||jsonb_build_object('project',gen_random_uuid())),
 '42501','receipt lookup cannot cross unavailable project scope');
select pg_temp.receipt_denied(format('select pg_temp.receipt_call(%L,%L::jsonb)',operation,
 :'engineer_request'::jsonb||patch),'22023','receipt rejects invalid '||label)
from(values('submission','{"submission":null}'::jsonb),('base version','{"version":2147483647}'::jsonb),
 ('note','{"note":null}'::jsonb),('index','{"index":50}'::jsonb),('date','{"start":"infinity","finish":"infinity"}'::jsonb)) p(label,patch)
cross join(values('commit'),('receipt_read')) o(operation);
select pg_temp.receipt_denied('select * from private.project_stage_item_schedule_receipts',
 '42501','receipt table denies direct authenticated access');
select pg_temp.receipt_denied('update private.project_stage_item_schedule_receipts set receipt=null',
 '42501','receipt table denies direct authenticated mutation');
reset role;
select pg_temp.receipt_denied('update private.project_stage_item_schedule_receipts set receipt='' {"saved":true,"version":99}''::jsonb',
 '23514','completed receipts cannot be rewritten');
select pg_temp.receipt_assert(pg_get_functiondef('public.project_stage_item_schedule_save(uuid,uuid,uuid,text,integer,text,date,date,text,integer)'::regprocedure)=:'canonical_definition',
 'receipt wrappers leave the canonical schedule writer unchanged');
select pg_temp.receipt_assert((select count(*)=2 from private.project_stage_item_schedule_receipts where project_id=:'schedule_project')
 and not exists(select 1 from private.project_stage_item_schedule_receipts where project_id=:'schedule_project' and receipt is null),
 'all accepted receipts are complete and failed claims leave no placeholder');
set local role anon;
select pg_temp.receipt_denied(format('select pg_temp.receipt_call(%L,%L::jsonb)',operation,:'engineer_request'::jsonb),
 '42501','anonymous execution cannot read or commit a receipt') from(values('commit'),('receipt_read')) o(operation);
rollback;
