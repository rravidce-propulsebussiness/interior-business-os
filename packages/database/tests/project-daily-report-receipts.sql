\set ON_ERROR_STOP on
begin;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
create function pg_temp.report_org() returns uuid language sql as $$select 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid$$;
create function pg_temp.report_project() returns uuid language sql as $$select id from public.projects where organization_id=pg_temp.report_org() and code='demo-3bhk'$$;
create function pg_temp.report_context() returns jsonb language sql as $$select public.project_site_report_context(pg_temp.report_org(),pg_temp.report_project())$$;
create function pg_temp.report_target() returns jsonb language sql as $$select pg_temp.report_context()->'target'$$;
create function pg_temp.report_values() returns jsonb language sql as $$select jsonb_build_object(
 'report_date',current_date::text,'worker_count',E' \t+0005\r ',
 'completed_work','  Installed and inspected ground floor beams  ',
 'tomorrow_plan','  Check alignment and begin curing  ','tomorrow_workers','',
 'blockers','  Waiting for engineer visit  ','checks_done','Dimensions and reinforcement checked','checks_required','Supervisor alignment check')$$;
create function pg_temp.report_send(t jsonb,v jsonb,k uuid) returns jsonb language sql as $$select public.project_site_report_commit(pg_temp.report_org(),pg_temp.report_project(),t,v,k)$$;
create function pg_temp.report_lookup(t jsonb,v jsonb,k uuid) returns jsonb language sql as $$select public.project_site_report_receipt_read(pg_temp.report_org(),pg_temp.report_project(),t,v,k)$$;
create function pg_temp.report_assert(ok boolean,label text) returns void language plpgsql as $$begin
 if ok is distinct from true then raise exception 'FAILED: %',label;end if;raise notice 'PASS: %',label;end$$;
create function pg_temp.report_fail(command text,code text,label text) returns void language plpgsql as $$begin
 begin execute command;exception when others then
  if sqlstate=code then raise notice 'PASS: %',label;return;end if;
  raise exception 'FAILED: % expected %, got % %',label,code,sqlstate,sqlerrm;
 end;raise exception 'FAILED: % did not reject',label;end$$;
create function pg_temp.report_snapshot() returns jsonb language sql as $$select jsonb_build_object(
 'reports',(select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') from private.site_reports r),
 'receipts',(select coalesce(jsonb_agg(to_jsonb(r) order by submission_id),'[]') from private.project_daily_report_receipts r),
 'sources',(select coalesce(jsonb_agg(to_jsonb(r) order by project_id),'[]') from private.project_daily_report_sources r),
 'events',(select count(*) from private.site_events),
 'stages',(select coalesce(jsonb_agg(to_jsonb(r) order by stage_id),'[]') from private.construction_stage_execution r),
 'qc',(select count(*) from private.construction_stage_qc_item_reviews),
 'media',(select count(*) from private.site_media))$$;
select set_config('test.report_target',pg_temp.report_target()::text,true);
select set_config('test.report_values',pg_temp.report_values()::text,true);
select set_config('test.report_before',pg_temp.report_snapshot()::text,true);
select pg_temp.report_assert(pg_temp.report_context()->'can_submit'='true' and pg_temp.report_context()->'complete'='true',
 'current execution site engineer receives an exact daily-report source');
select pg_temp.report_assert(pg_temp.report_context()->'policy'=jsonb_build_object('today',current_date::text,'minDate',(current_date-7)::text,'maxDate',(current_date+1)::text),
 'daily-report policy is the authoritative database date window');
savepoint date_style;
set local datestyle='SQL, DMY';
select pg_temp.report_assert(pg_temp.report_context()->'policy'=jsonb_build_object('today',to_char(current_date,'YYYY-MM-DD'),'minDate',to_char(current_date-7,'YYYY-MM-DD'),'maxDate',to_char(current_date+1,'YYYY-MM-DD')),
 'server date policy stays canonical ISO independently of session date display');
rollback to date_style;
select pg_temp.report_assert((select bool_and(provolatile='s') from pg_proc where oid in(
 'public.project_site_report_context(uuid,uuid)'::regprocedure,
 'public.project_site_report_receipt_read(uuid,uuid,jsonb,jsonb,uuid)'::regprocedure)),
 'daily-report context and original receipt reads are strictly read-only');
select pg_temp.report_assert(pg_temp.report_lookup(pg_temp.report_target(),pg_temp.report_values(),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') is null,
 'unknown daily-report receipt never dispatches or creates a placeholder');
select pg_temp.report_assert(pg_temp.report_snapshot()=current_setting('test.report_before')::jsonb,
 'source and unknown receipt reads leave report evidence and generation unchanged');

select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()-'tomorrow_workers',gen_random_uuid())$q$,'22023','all eight original raw report fields are required');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||'{"worker_count":5}',gen_random_uuid())$q$,'22023','worker counts retain raw strings instead of coerced numbers');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||'{"photo":"injected"}',gen_random_uuid())$q$,'22023','daily reports cannot add undeclared evidence or operations');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target()||'{"version":1}',pg_temp.report_values(),gen_random_uuid())$q$,'22023','append-only source has no invented report row version');
select pg_temp.report_fail($q$select pg_temp.report_send(jsonb_build_object('context',upper(pg_temp.report_target()->>'context')),pg_temp.report_values(),gen_random_uuid())$q$,'22023','source context uses its exact canonical spelling');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||'{"worker_count":"1.0"}',gen_random_uuid())$q$,'22023','decimal worker counts are not integers');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||'{"worker_count":"1e2"}',gen_random_uuid())$q$,'22023','worker count exponents are not int4 input');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||'{"worker_count":""}',gen_random_uuid())$q$,'22023','blank current workers never silently becomes zero');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||'{"tomorrow_workers":" "}',gen_random_uuid())$q$,'22023','only exact empty tomorrow workers means unknown');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||'{"worker_count":"-1"}',gen_random_uuid())$q$,'22023','negative worker count is refused');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||'{"worker_count":"10001"}',gen_random_uuid())$q$,'22023','worker count remains bounded by the canonical writer');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||'{"worker_count":"2147483648"}',gen_random_uuid())$q$,'22023','int4 overflow returns a controlled validation refusal');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||'{"report_date":"2026-02-30"}',gen_random_uuid())$q$,'22023','invalid calendar dates never normalize into another day');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||'{"report_date":"0000-01-01"}',gen_random_uuid())$q$,'22023','year zero is not a PostgreSQL report date');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||'{"report_date":"today"}',gen_random_uuid())$q$,'22023','relative dates cannot change an immutable report on replay');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||jsonb_build_object('report_date',(current_date-8)::text),gen_random_uuid())$q$,'22023','fresh daily reports cannot predate the server window');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||jsonb_build_object('report_date',(current_date+2)::text),gen_random_uuid())$q$,'22023','fresh daily reports cannot exceed the server window');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||'{"completed_work":"    abcd   "}',gen_random_uuid())$q$,'22023','work length is checked after canonical ASCII space trimming');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||jsonb_build_object('checks_required',repeat('a',3001)),gen_random_uuid())$q$,'22023','report check text keeps the canonical limit');
select pg_temp.report_assert(pg_temp.report_snapshot()=current_setting('test.report_before')::jsonb,
 'invalid daily reports leave no accepted-looking placeholders or side effects');

savepoint lexical_parity;
do $$declare raw text;v jsonb;ack jsonb;stored private.site_reports;
begin
 foreach raw in array array['0','-0','+0001','10000',chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||' +0005 '||chr(9)] loop
  v=pg_temp.report_values()||jsonb_build_object('worker_count',raw,'tomorrow_workers',raw);
  ack=pg_temp.report_send(pg_temp.report_target(),v,gen_random_uuid());
  select * into strict stored from private.site_reports where id=(ack->>'report_id')::uuid;
  if ack->'values'<>v or stored.worker_count<>raw::integer or stored.tomorrow_workers<>raw::integer then raise exception 'Raw int4 lexical spelling changed';end if;
 end loop;
end$$;
select pg_temp.report_assert(true,'signed padded leading-zero and every ASCII int4 whitespace spelling is retained');
select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||jsonb_build_object('report_date',(current_date-7)::text),gen_random_uuid());
select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||jsonb_build_object('report_date',(current_date+1)::text),gen_random_uuid());
select pg_temp.report_assert(true,'both inclusive authoritative report date boundaries are accepted');
rollback to lexical_parity;

savepoint byte_budget;
do $$declare v jsonb;size integer;ack jsonb;
begin
 v=pg_temp.report_values()||jsonb_build_object('completed_work',repeat('a',5000),'tomorrow_plan',repeat('b',3000),'blockers',repeat('c',2000),'checks_done',repeat('d',3000),'checks_required','');
 size=octet_length(v::text);v=jsonb_set(v,'{checks_required}',to_jsonb(repeat('e',16000-size)));
 if octet_length(v::text)<>16000 then raise exception 'Exact JSONB byte boundary fixture failed';end if;
 ack=pg_temp.report_send(pg_temp.report_target(),v,gen_random_uuid());
 if ack->'values'<>v then raise exception 'Exact byte-budget original input changed';end if;
 perform set_config('test.report_bytes',v::text,true);
end$$;
select pg_temp.report_assert(true,'the exact 16000 byte JSONB report input is accepted unchanged');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),jsonb_set(current_setting('test.report_bytes')::jsonb,'{checks_required}',to_jsonb((current_setting('test.report_bytes')::jsonb->>'checks_required')||'x')),gen_random_uuid())$q$,'22023','one byte beyond the aggregate canonical report budget is refused');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||jsonb_build_object('completed_work',repeat('🏗',4000)),gen_random_uuid())$q$,'22023','multibyte report text cannot evade the canonical UTF8 byte budget');
select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||jsonb_build_object('completed_work',repeat('🏗',500),'blockers',E'line\n"quote"\\slash'),gen_random_uuid());
select pg_temp.report_assert(true,'bounded Unicode code points and escaped raw report text are preserved');
rollback to byte_budget;

savepoint original_success;
select set_config('test.report_receipt',pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values(),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')::text,true);
select set_config('test.report_saved',pg_temp.report_snapshot()::text,true);
select pg_temp.report_assert(current_setting('test.report_receipt')::jsonb->'values'=current_setting('test.report_values')::jsonb
 and current_setting('test.report_receipt')::jsonb->'target'=current_setting('test.report_target')::jsonb,
 'accepted receipt retains all eight exact raw strings and original source');
select pg_temp.report_assert((select worker_count=5 and tomorrow_workers is null and completed_work=btrim(current_setting('test.report_values')::jsonb->>'completed_work')
 from private.site_reports where id=(current_setting('test.report_receipt')::jsonb->>'report_id')::uuid),
 'canonical storage alone trims work and distinguishes unknown tomorrow workers');
select pg_temp.report_assert(pg_temp.report_send(current_setting('test.report_target')::jsonb,current_setting('test.report_values')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.report_receipt')::jsonb
 and pg_temp.report_lookup(current_setting('test.report_target')::jsonb,current_setting('test.report_values')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.report_receipt')::jsonb,
 'lost daily-report reply recovers one immutable original receipt');
select pg_temp.report_assert(pg_temp.report_snapshot()=current_setting('test.report_saved')::jsonb,'exact receipt recovery creates no duplicate report or event');
select pg_temp.report_assert(pg_temp.report_target()=current_setting('test.report_target')::jsonb,'independent reports do not advance or invalidate the current project source');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values()||'{"worker_count":"5"}','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,'40001','same submission cannot replace raw spelling even when its integer matches');
select pg_temp.report_fail($q$select pg_temp.report_lookup(pg_temp.report_target(),pg_temp.report_values()||'{"tomorrow_workers":"0"}','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,'40001','receipt read binds unknown tomorrow workers separately from zero');
select pg_temp.report_fail($q$update private.site_reports set completed_work='Rewritten observation' where id=(current_setting('test.report_receipt')::jsonb->>'report_id')::uuid$q$,'23514','accepted original observations cannot be rewritten');
select pg_temp.report_fail($q$delete from private.site_reports where id=(current_setting('test.report_receipt')::jsonb->>'report_id')::uuid$q$,'23503','accepted report cannot be removed behind its immutable receipt');
select pg_temp.report_fail($q$update private.project_daily_report_receipts set receipt=receipt||'{"replaced":true}' where submission_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$q$,'40001','original daily-report receipt is immutable');
select set_config('test.report_second',pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values(),'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')::text,true);
select pg_temp.report_assert(current_setting('test.report_second')::jsonb->>'report_id'<>current_setting('test.report_receipt')::jsonb->>'report_id',
 'explicit independent reports may share project date source and observations');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.project_site_manager_command(pg_temp.report_org(),pg_temp.report_project(),'report_review',jsonb_build_object('report_id',current_setting('test.report_receipt')::jsonb->>'report_id','decision','changes_requested','note','Please clarify the alignment measurement.'));
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select pg_temp.report_assert(pg_temp.report_lookup(current_setting('test.report_target')::jsonb,current_setting('test.report_values')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.report_receipt')::jsonb
 and pg_temp.report_target()=current_setting('test.report_target')::jsonb,
 'later independent manager review preserves the original receipt and source');
update private.site_team set role='watchman' where project_id=pg_temp.report_project() and user_id='22222222-2222-4222-8222-222222222222';
select pg_temp.report_assert(pg_temp.report_context()->'can_submit'='false' and pg_temp.report_lookup(current_setting('test.report_target')::jsonb,current_setting('test.report_values')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.report_receipt')::jsonb,
 'current project read scope recovers the actors receipt after write permission loss');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values(),gen_random_uuid())$q$,'42501','read-only site roles cannot create fresh daily reports');
select set_config('request.jwt.claim.sub','77777777-7777-4777-8777-777777777777',true);
select pg_temp.report_assert(pg_temp.report_lookup(current_setting('test.report_target')::jsonb,current_setting('test.report_values')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') is null,
 'another project reader cannot recover a different actors receipt');
rollback to original_success;

savepoint source_mutation;
update private.site_state set updated_at=clock_timestamp() where project_id=pg_temp.report_project();
update public.projects set name=name||' ' where id=pg_temp.report_project();
select pg_temp.report_assert(pg_temp.report_target()=current_setting('test.report_target')::jsonb,'ordinary project edits and site timestamps preserve independent report sources');
update private.site_state set stage='client_approved' where project_id=pg_temp.report_project();
update private.site_state set stage='execution' where project_id=pg_temp.report_project();
select pg_temp.report_assert(pg_temp.report_target()<>current_setting('test.report_target')::jsonb,'site phase ABA creates a fresh report source generation');
select pg_temp.report_fail($q$select pg_temp.report_send(current_setting('test.report_target')::jsonb,pg_temp.report_values(),gen_random_uuid())$q$,'40001','old phase generations cannot create reports in a restarted execution');
create temporary table report_state_backup as select * from private.site_state where project_id=pg_temp.report_project();
select set_config('test.report_recreated',pg_temp.report_target()::text,true);
delete from private.site_state where project_id=pg_temp.report_project();
select pg_temp.report_assert(pg_temp.report_context()->'target'='null'::jsonb and pg_temp.report_context()->'can_submit'='false'
 and not exists(select 1 from private.project_daily_report_sources where project_id=pg_temp.report_project()),
 'reading an absent site source never initializes its state or generation');
insert into private.site_state select * from report_state_backup;
select pg_temp.report_assert(pg_temp.report_target()<>current_setting('test.report_recreated')::jsonb,'site deletion and recreation never revives the original source');
rollback to source_mutation;

savepoint aged_receipt;
set local timezone='Etc/GMT+12';
select set_config('test.report_aged_values',(pg_temp.report_values()||jsonb_build_object('report_date',(current_date-7)::text))::text,true);
select set_config('test.report_aged_receipt',pg_temp.report_send(pg_temp.report_target(),current_setting('test.report_aged_values')::jsonb,'cccccccc-cccc-4ccc-8ccc-cccccccccccc')::text,true);
set local timezone='Pacific/Kiritimati';
select pg_temp.report_assert((current_setting('test.report_aged_values')::jsonb->>'report_date')::date<current_date-7,'timezone fixture ages the original report outside the fresh server window');
select pg_temp.report_assert(pg_temp.report_lookup(pg_temp.report_target(),current_setting('test.report_aged_values')::jsonb,'cccccccc-cccc-4ccc-8ccc-cccccccccccc')=current_setting('test.report_aged_receipt')::jsonb
 and pg_temp.report_send(pg_temp.report_target(),current_setting('test.report_aged_values')::jsonb,'cccccccc-cccc-4ccc-8ccc-cccccccccccc')=current_setting('test.report_aged_receipt')::jsonb,
 'aged report receipt recovery never revalidates a fresh date window');
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),current_setting('test.report_aged_values')::jsonb,gen_random_uuid())$q$,'22023','a new UUID cannot dispatch an aged report as fresh work');
update private.site_state set stage='handover' where project_id=pg_temp.report_project();
select pg_temp.report_assert(pg_temp.report_lookup(current_setting('test.report_target')::jsonb,current_setting('test.report_aged_values')::jsonb,'cccccccc-cccc-4ccc-8ccc-cccccccccccc')=current_setting('test.report_aged_receipt')::jsonb,
 'receipt recovery survives a later site phase and source generation');
rollback to aged_receipt;

savepoint failed_receipt;
create function pg_temp.reject_report_receipt() returns trigger language plpgsql as $$begin raise exception 'Synthetic receipt storage failure' using errcode='23514';end$$;
create trigger zz_test_report_receipt_failure before update on private.project_daily_report_receipts for each row execute function pg_temp.reject_report_receipt();
select pg_temp.report_fail($q$select pg_temp.report_send(pg_temp.report_target(),pg_temp.report_values(),gen_random_uuid())$q$,'23514','receipt failure rolls back the canonical report atomically');
select pg_temp.report_assert(pg_temp.report_snapshot()=current_setting('test.report_before')::jsonb,'report receipt failure leaves no report event or source change');
rollback to failed_receipt;

select set_config('request.jwt.claim.sub','99999999-9999-4999-8999-999999999999',true);
select pg_temp.report_fail($q$select pg_temp.report_context()$q$,'42501','client portal identity cannot obtain staff report authority');
select set_config('request.jwt.claim.sub','',true);
select pg_temp.report_fail($q$select pg_temp.report_lookup(current_setting('test.report_target')::jsonb,current_setting('test.report_values')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,'42501','anonymous caller cannot recover report receipts');
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select pg_temp.report_fail($q$select public.project_site_report_context(gen_random_uuid(),pg_temp.report_project())$q$,'42501','foreign company cannot project daily-report sources');
set local role authenticated;
select pg_temp.report_fail($q$select * from private.project_daily_report_receipts$q$,'42501','authenticated callers cannot directly read another original receipt');
select pg_temp.report_fail($q$update private.project_daily_report_sources set context=gen_random_uuid()$q$,'42501','authenticated callers cannot fabricate source generations');
reset role;
select pg_temp.report_assert('private.project_daily_report_sources'::regclass=any(private.test_reset_targets())
 and 'private.project_daily_report_receipts'::regclass=any(private.test_reset_targets()),'daily-report dependencies participate in the existing guarded reset inventory');
select pg_temp.report_assert(pg_temp.report_snapshot()=current_setting('test.report_before')::jsonb,'all report regressions preserve canonical stages QC media and unrelated evidence');
rollback;
