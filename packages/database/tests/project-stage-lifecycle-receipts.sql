-- The runner supplies the committed canonical single-project-flow prefix,
-- session-local helpers and test.flow_project, in a fresh disposable database.
-- These regressions are one transaction and leave that fixture unchanged.
create function pg_temp.assert_stage(ok boolean,label text) returns void language plpgsql as $$
begin
 if ok is distinct from true then raise exception 'FAIL: %',label;end if;
 raise notice 'PASS: %',label;
end$$;
create function pg_temp.source(code text) returns jsonb language sql as $$
 select x from jsonb_array_elements(public.construction_stage_execution_context(pg_temp.org(),pg_temp.project())->'sources') x
 where (x->>'stage_id')::uuid=pg_temp.stage(code)
$$;
create function pg_temp.send_stage(source jsonb,action text,submission uuid) returns jsonb language sql as $$
 select public.construction_stage_execution_commit(pg_temp.org(),pg_temp.project(),(source->>'stage_id')::uuid,
 source->>'title',source->>'context',(source->>'version')::integer,source->>'status',action,submission)
$$;
create function pg_temp.lookup_stage(source jsonb,action text,submission uuid) returns jsonb language sql as $$
 select public.construction_stage_execution_receipt_read(pg_temp.org(),pg_temp.project(),(source->>'stage_id')::uuid,
 source->>'title',source->>'context',(source->>'version')::integer,source->>'status',action,submission)
$$;
create function pg_temp.stage_snapshot() returns jsonb language sql as $$
 select jsonb_build_object(
  'generations',(select count(*) from private.project_stage_lifecycle_sources where organization_id=pg_temp.org() and project_id=pg_temp.project()),
  'changes',(select count(*) from private.project_stage_lifecycle_changes where organization_id=pg_temp.org() and project_id=pg_temp.project()),
  'receipts',(select count(*) from private.project_stage_lifecycle_receipts where organization_id=pg_temp.org() and project_id=pg_temp.project()),
  'execution',coalesce((select jsonb_agg(to_jsonb(e) order by stage_id) from private.construction_stage_execution e where organization_id=pg_temp.org() and project_id=pg_temp.project()),'[]'),
  'events',(select count(*) from private.site_events where organization_id=pg_temp.org() and project_id=pg_temp.project()))
$$;
create function pg_temp.finish_stage_evidence(code text) returns void language plpgsql as $$
declare definition jsonb;photo uuid;i integer;topic record;
begin
 select x into definition from jsonb_array_elements(public.construction_project_read(pg_temp.org(),pg_temp.project())->'stages') x where x->>'instance_code'=code;
 photo=pg_temp.photo('site','Lifecycle regression evidence for '||code);
 for i in 0..jsonb_array_length(definition->'activities')-1 loop
  perform public.project_work_item_command(pg_temp.org(),pg_temp.project(),pg_temp.stage(code),i,'start','{}');
  perform public.project_work_item_command(pg_temp.org(),pg_temp.project(),pg_temp.stage(code),i,'complete',jsonb_build_object('photo_id',photo));
 end loop;
 for topic in select value title,ordinality-1 item from jsonb_array_elements_text(definition->'inspection_topics') with ordinality loop
  perform public.project_stage_checklist_command(pg_temp.org(),pg_temp.project(),pg_temp.stage(code),'check',topic.item::integer,topic.title,'done','Checked on site',photo);
 end loop;
end$$;

reset role;
select pg_temp.as_user('22222222-2222-4222-8222-222222222222');
select set_config('test.lifecycle_before',pg_temp.stage_snapshot()::text,true);
select set_config('test.lifecycle_original',pg_temp.source('SITE_PREP')::text,true);
select pg_temp.assert_stage((select bool_and(provolatile='s') from pg_proc where oid in (
 'public.construction_stage_execution_context(uuid,uuid)'::regprocedure,
 'public.construction_stage_execution_receipt_read(uuid,uuid,uuid,text,text,integer,text,text,uuid)'::regprocedure)),
 'context and receipt lookup are read-only stable functions');
select pg_temp.assert_stage(pg_temp.lookup_stage(current_setting('test.lifecycle_original')::jsonb,'start','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') is null,
 'missing lifecycle receipt remains unknown');
select pg_temp.assert_stage(pg_temp.stage_snapshot()=current_setting('test.lifecycle_before')::jsonb,
 'source reads and unknown lookups never seed sources or dispatch work');
select pg_temp.assert_stage(pg_temp.source('SITE_PREP')->'actions'='["start"]'::jsonb,
 'current engineer source grants exactly the eligible start action');

select set_config('test.lifecycle_receipt',pg_temp.send_stage(current_setting('test.lifecycle_original')::jsonb,'start','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')::text,true);
select set_config('test.lifecycle_started',pg_temp.stage_snapshot()::text,true);
select pg_temp.assert_stage(current_setting('test.lifecycle_receipt')::jsonb=jsonb_build_object(
 'organization_id',pg_temp.org(),'project_id',pg_temp.project(),'stage_id',pg_temp.stage('SITE_PREP'),
 'action','start','context',current_setting('test.lifecycle_original')::jsonb->>'context',
 'version',(current_setting('test.lifecycle_original')::jsonb->>'version')::integer+1,
 'status','in_progress','submission_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 'accepted start binds exact scope actor submission and next revision');
select pg_temp.assert_stage(pg_temp.lookup_stage(current_setting('test.lifecycle_original')::jsonb,'start','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.lifecycle_receipt')::jsonb,
 'lost lifecycle response recovers its original durable receipt');
select pg_temp.assert_stage(pg_temp.send_stage(current_setting('test.lifecycle_original')::jsonb,'start','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.lifecycle_receipt')::jsonb,
 'identical retry returns a receipt without repeating the transition');
select pg_temp.assert_stage(pg_temp.stage_snapshot()=current_setting('test.lifecycle_started')::jsonb,
 'accepted retry and historical lookup add no execution revision or audit');
select pg_temp.expect_fail($q$select pg_temp.send_stage(jsonb_set(current_setting('test.lifecycle_original')::jsonb,'{title}','"Different title"'),'start','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,'40001','original submission cannot change its exact title');
select pg_temp.expect_fail($q$select pg_temp.lookup_stage(jsonb_set(current_setting('test.lifecycle_original')::jsonb,'{context}','"99999999-9999-4999-8999-999999999999:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"'),'start','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,'40001','original receipt cannot be retargeted to another generation');
select pg_temp.assert_stage(pg_temp.stage_snapshot()=current_setting('test.lifecycle_started')::jsonb,
 'conflicting original inputs create no placeholder or mutation');

-- Current project read rights permit only this actor's historical receipt.
select pg_temp.as_user('11111111-1111-4111-8111-111111111111');
select pg_temp.assert_stage(pg_temp.lookup_stage(current_setting('test.lifecycle_original')::jsonb,'start','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') is null,
 'a different actor cannot read the originating engineer receipt');
select public.project_site_command(pg_temp.org(),pg_temp.project(),'assign','{"user_id":"22222222-2222-4222-8222-222222222222","role":"watchman"}');
select pg_temp.as_user('22222222-2222-4222-8222-222222222222');
select pg_temp.assert_stage((public.construction_stage_execution_context(pg_temp.org(),pg_temp.project())->>'can_submit')::boolean=false
 and public.construction_stage_execution_context(pg_temp.org(),pg_temp.project())->'sources'='[]'::jsonb,
 'watchman visibility removes hidden stage definitions and every lifecycle action');
select pg_temp.assert_stage(pg_temp.lookup_stage(current_setting('test.lifecycle_original')::jsonb,'start','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.lifecycle_receipt')::jsonb,
 'revoked write authority retains own historical receipt under current read access');
select pg_temp.expect_fail($q$select pg_temp.send_stage(jsonb_set(current_setting('test.lifecycle_original')::jsonb,'{status}','"in_progress"'),'pause',gen_random_uuid())$q$,'42501','read-only watchman cannot send a new stage transition');
select pg_temp.as_user('11111111-1111-4111-8111-111111111111');
select public.project_site_command(pg_temp.org(),pg_temp.project(),'assign','{"user_id":"22222222-2222-4222-8222-222222222222","role":"site_engineer"}');
select pg_temp.as_user('22222222-2222-4222-8222-222222222222');

-- State returns to the same badge, but its journal revision cannot return.
select set_config('test.lifecycle_before_pause',pg_temp.source('SITE_PREP')::text,true);
select pg_temp.assert_stage(pg_temp.send_stage(pg_temp.source('SITE_PREP'),'pause','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')->>'status'='on_hold',
 'pause follows the canonical in-progress to on-hold transition');
select pg_temp.assert_stage(pg_temp.send_stage(pg_temp.source('SITE_PREP'),'resume','cccccccc-cccc-4ccc-8ccc-cccccccccccc')->>'status'='in_progress',
 'resume follows the canonical on-hold to in-progress transition');
select pg_temp.expect_fail($q$select pg_temp.send_stage(current_setting('test.lifecycle_before_pause')::jsonb,'pause',gen_random_uuid())$q$,'40001','state ABA cannot reuse a stale source revision');
select pg_temp.assert_stage((pg_temp.source('SITE_PREP')->>'version')::bigint=(current_setting('test.lifecycle_before_pause')::jsonb->>'version')::bigint+2,
 'each accepted lifecycle action advances the source exactly once');

-- Canonical contract writes change the scope and must invalidate even if the
-- exact agreement fingerprint later returns to its original value.
select set_config('test.lifecycle_scope_before',pg_temp.source('SITE_PREP')::text,true);
select pg_temp.as_user('11111111-1111-4111-8111-111111111111');
do $scope$
declare c public.contracts;
begin
 select * into strict c from public.contracts where organization_id=pg_temp.org() and project_id=pg_temp.project() and status='active';
 perform public.contract_transition(pg_temp.org(),c.id,c.version,'on_hold','Lifecycle scope regression');
 perform pg_temp.assert_stage(pg_temp.source('SITE_PREP')->'actions'='[]'::jsonb,'inactive agreement removes lifecycle dispatch eligibility');
 perform public.contract_transition(pg_temp.org(),c.id,c.version+1,'active');
end$scope$;
select pg_temp.as_user('22222222-2222-4222-8222-222222222222');
select pg_temp.assert_stage(pg_temp.source('SITE_PREP')->>'context'=current_setting('test.lifecycle_scope_before')::jsonb->>'context',
 'scope restoration keeps the original agreement fingerprint');
select pg_temp.expect_fail($q$select pg_temp.send_stage(current_setting('test.lifecycle_scope_before')::jsonb,'pause',gen_random_uuid())$q$,'40001','scope ABA cannot reuse its earlier lifecycle source');

-- Definition edits are tracked independently of the displayed execution state.
select set_config('test.lifecycle_definition_before',pg_temp.source('SITE_PREP')::text,true);
update private.construction_project_stages set explanation=explanation||' Revised definition'
 where organization_id=pg_temp.org() and project_id=pg_temp.project() and id=pg_temp.stage('SITE_PREP');
select pg_temp.expect_fail($q$select pg_temp.send_stage(current_setting('test.lifecycle_definition_before')::jsonb,'pause',gen_random_uuid())$q$,'40001','stage definition changes invalidate retained lifecycle work');

-- The legacy fixture uses SITE_PREPARATION; the real no-QC completion writer
-- intentionally accepts only the current canonical SITE_PREP template code.
select pg_temp.expect_fail($q$select pg_temp.send_stage(pg_temp.source('SITE_PREP'),'mark_complete',gen_random_uuid())$q$,'23514','mark_complete cannot bypass its canonical stage-kind gate');
update private.construction_project_stages set template_code='SITE_PREP'
 where organization_id=pg_temp.org() and project_id=pg_temp.project() and id=pg_temp.stage('SITE_PREP');
select pg_temp.expect_fail($q$select pg_temp.send_stage(pg_temp.source('SITE_PREP'),'mark_complete',gen_random_uuid())$q$,'23514','mark_complete requires all canonical work and photo checks');
select pg_temp.finish_stage_evidence('SITE_PREP');
select pg_temp.assert_stage(pg_temp.source('SITE_PREP')->'actions'='["pause","mark_complete"]'::jsonb,
 'eligible site preparation offers completion without a QC submission');
select set_config('test.lifecycle_completion_before',pg_temp.source('SITE_PREP')::text,true);
select pg_temp.assert_stage(pg_temp.send_stage(pg_temp.source('SITE_PREP'),'mark_complete','dddddddd-dddd-4ddd-8ddd-ddddddddddde')->>'status'='completed',
 'mark_complete uses canonical site-preparation completion');
select pg_temp.assert_stage((pg_temp.source('SITE_PREP')->>'version')::bigint=(current_setting('test.lifecycle_completion_before')::jsonb->>'version')::bigint+1,
 'canonical completion records exactly one lifecycle revision');
select pg_temp.assert_stage(pg_temp.source('FOUNDATION')->'actions'='["start"]'::jsonb,
 'completed site preparation releases its genuine Foundation prerequisite');

-- All other completion/QC gates stay with their canonical writer.
select pg_temp.send_stage(pg_temp.source('FOUNDATION'),'start',gen_random_uuid());
select pg_temp.expect_fail($q$select pg_temp.send_stage(pg_temp.source('FOUNDATION'),'submit_for_qc',gen_random_uuid())$q$,'23514','incomplete field work cannot enter QC through the receipt wrapper');
select pg_temp.finish_stage_evidence('FOUNDATION');
select pg_temp.assert_stage(pg_temp.send_stage(pg_temp.source('FOUNDATION'),'submit_for_qc','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')->>'status'='ready_for_qc',
 'submit_for_qc preserves canonical complete-work and check gates');
select pg_temp.assert_stage(pg_temp.send_stage(pg_temp.source('FOUNDATION'),'reopen','ffffffff-ffff-4fff-8fff-ffffffffffff')->>'status'='in_progress',
 'reopen remains an explicit canonical field correction');

-- A failure AFTER the canonical write must roll back execution, journal, audit
-- and placeholder together. Its lookup stays unknown, with no auto replay.
create function pg_temp.reject_stage_receipt() returns trigger language plpgsql as $$
begin
 if new.submission_id='abababab-abab-4bab-8bab-abababababab'::uuid then
  raise exception 'Deliberate receipt storage failure' using errcode='23514';end if;
 return new;
end$$;
create trigger test_reject_stage_receipt before update on private.project_stage_lifecycle_receipts
 for each row execute function pg_temp.reject_stage_receipt();
select set_config('test.lifecycle_atomic_before',pg_temp.stage_snapshot()::text,true);
select set_config('test.lifecycle_atomic_source',pg_temp.source('FOUNDATION')::text,true);
select pg_temp.expect_fail($q$select pg_temp.send_stage(current_setting('test.lifecycle_atomic_source')::jsonb,'pause','abababab-abab-4bab-8bab-abababababab')$q$,'23514','post-write receipt failure rejects the whole transition');
select pg_temp.assert_stage(pg_temp.stage_snapshot()=current_setting('test.lifecycle_atomic_before')::jsonb,
 'failed receipt storage rolls back execution journal audit and placeholder');
select pg_temp.assert_stage(pg_temp.lookup_stage(current_setting('test.lifecycle_atomic_source')::jsonb,'pause','abababab-abab-4bab-8bab-abababababab') is null,
 'rolled-back lifecycle revision does not become an accepted receipt');
drop trigger test_reject_stage_receipt on private.project_stage_lifecycle_receipts;
select pg_temp.assert_stage((pg_temp.send_stage(current_setting('test.lifecycle_atomic_source')::jsonb,'pause','abababab-abab-4bab-8bab-abababababab')->>'version')::bigint=(current_setting('test.lifecycle_atomic_source')::jsonb->>'version')::bigint+1,
 'explicit later send after rollback uses the next committed count not sequence gaps');

-- Formal certification must remain authoritative through this endpoint too.
select pg_temp.send_stage(pg_temp.source('FOUNDATION'),'resume',gen_random_uuid());
select pg_temp.send_stage(pg_temp.source('FOUNDATION'),'submit_for_qc',gen_random_uuid());
select pg_temp.expect_fail($q$select pg_temp.certify('FOUNDATION',true)$q$,'23514',
 'field completion does not bypass the certified predecessor closure');
select pg_temp.certify('SITE_PREP',false);
select pg_temp.as_user('22222222-2222-4222-8222-222222222222');
select set_config('test.lifecycle_before_certification',pg_temp.source('FOUNDATION')::text,true);
select pg_temp.certify('FOUNDATION',true);
select pg_temp.as_user('22222222-2222-4222-8222-222222222222');
select pg_temp.assert_stage(pg_temp.source('FOUNDATION')->>'status'='certified'
 and pg_temp.source('FOUNDATION')->'actions'='[]'::jsonb,
 'formal current certification removes every lifecycle transition');
select set_config('test.lifecycle_certified_snapshot',pg_temp.stage_snapshot()::text,true);
select pg_temp.expect_fail($q$select pg_temp.send_stage(current_setting('test.lifecycle_before_certification')::jsonb,'reopen',gen_random_uuid())$q$,'40001','stale native reopen cannot undo a current certificate');
select pg_temp.assert_stage(pg_temp.stage_snapshot()=current_setting('test.lifecycle_certified_snapshot')::jsonb,
 'rejected stale native correction preserves certification execution and audit');

-- A recreated stage with the SAME UUID must not acquire its old generation.
do $generation$
declare original private.construction_project_stages;before jsonb;recreated_id uuid=gen_random_uuid();
begin
 select * into original from private.construction_project_stages where id=pg_temp.stage('FOUNDATION');
 insert into private.construction_project_stages(id,organization_id,project_id,workflow_id,instance_code,template_code,phase,title,activities,inspection_topics,sequence)
 values(recreated_id,original.organization_id,original.project_id,original.workflow_id,'LIFECYCLE_RECREATE','FOUNDATION','foundation','Recreated source','["Prepare source"]','[]',899);
 before=pg_temp.source('LIFECYCLE_RECREATE');
 delete from private.construction_project_stages where private.construction_project_stages.id=recreated_id;
 insert into private.construction_project_stages(id,organization_id,project_id,workflow_id,instance_code,template_code,phase,title,activities,inspection_topics,sequence)
 values(recreated_id,original.organization_id,original.project_id,original.workflow_id,'LIFECYCLE_RECREATE','FOUNDATION','foundation','Recreated source','["Prepare source"]','[]',899);
 perform pg_temp.assert_stage(left(pg_temp.source('LIFECYCLE_RECREATE')->>'context',36)<>left(before->>'context',36),
  'deletion and reinsertion of a stage cannot restore its source generation');
 perform pg_temp.expect_fail(format('select pg_temp.send_stage(%L::jsonb,''start'',gen_random_uuid())',before),'40001','recreated stage rejects old source identity');
end$generation$;

-- Receipt ownership and database access continue to fail closed after changes.
select pg_temp.expect_fail($q$update private.project_stage_lifecycle_receipts set receipt='{}' where submission_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$q$,'23514','accepted lifecycle receipt cannot be rewritten');
select pg_temp.assert_stage(not exists(select 1 from private.project_stage_lifecycle_receipts where receipt is null),
 'failed lifecycle operations leave no committed placeholder');
select pg_temp.assert_stage(array['private.project_stage_lifecycle_sources'::regclass,'private.project_stage_lifecycle_changes'::regclass,'private.project_stage_lifecycle_receipts'::regclass]<@private.test_reset_targets(),
 'guarded reset inventory includes lifecycle sources revisions and receipts');
set local role authenticated;
select pg_temp.expect_fail('select * from private.project_stage_lifecycle_receipts','42501','authenticated clients cannot read raw lifecycle receipts');
select pg_temp.expect_fail('delete from private.project_stage_lifecycle_changes','42501','authenticated clients cannot reset a lifecycle revision');
select pg_temp.expect_fail('update private.project_stage_lifecycle_sources set generation=gen_random_uuid()','42501','authenticated clients cannot replace a lifecycle generation');
reset role;
update public.organization_memberships set status='revoked'
 where organization_id=pg_temp.org() and user_id='22222222-2222-4222-8222-222222222222';
select pg_temp.expect_fail($q$select pg_temp.lookup_stage(current_setting('test.lifecycle_original')::jsonb,'start','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,'42501','revoked company membership hides historical lifecycle receipts');
set local role anon;
select pg_temp.expect_fail($q$select public.construction_stage_execution_context(pg_temp.org(),pg_temp.project())$q$,'42501','anonymous callers cannot read lifecycle capabilities');
reset role;
