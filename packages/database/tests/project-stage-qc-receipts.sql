\set ON_ERROR_STOP on
begin;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
create function pg_temp.qc_org() returns uuid language sql as $$select 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid$$;
create function pg_temp.qc_project() returns uuid language sql as $$select id from public.projects where organization_id=pg_temp.qc_org() and code='demo-3bhk'$$;
create function pg_temp.qc_stage() returns uuid language sql as $$select id from private.construction_project_stages where organization_id=pg_temp.qc_org() and project_id=pg_temp.qc_project() and instance_code='FOUNDATION'$$;
create function pg_temp.qc_context() returns jsonb language sql as $$select public.construction_stage_qc_context(pg_temp.qc_org(),pg_temp.qc_project())$$;
create function pg_temp.qc_target() returns jsonb language sql as $$select x-array['decisions','blockers'] from jsonb_array_elements(pg_temp.qc_context()->'sources') x where x->>'stageId'=pg_temp.qc_stage()::text and x->>'index'='0'$$;
create function pg_temp.qc_photo() returns jsonb language sql as $$select private.project_stage_qc_photo(pg_temp.qc_org(),pg_temp.qc_project(),id) from private.site_media where project_id=pg_temp.qc_project() and caption='Retained on-site QC evidence' limit 1$$;
create function pg_temp.qc_values(decision text default 'passed') returns jsonb language sql as $$select jsonb_build_object('decision',decision,'notes','','onsite',true,'photo',pg_temp.qc_photo()||'{"kind":"existing"}')$$;
create function pg_temp.qc_upload() returns jsonb language sql as $$select jsonb_build_object('kind','upload','filename','native-inspection.png','mime','image/png','byteSize',8,'sha256',encode(extensions.digest(decode('89504e470d0a1a0a','hex'),'sha256'),'hex'))$$;
create function pg_temp.qc_upload_values() returns jsonb language sql as $$select jsonb_build_object('decision','passed','notes','','onsite',true,'photo',pg_temp.qc_upload())$$;
create function pg_temp.qc_send(t jsonb,v jsonb,k uuid,u jsonb default null) returns jsonb language sql as $$select public.construction_stage_qc_commit(pg_temp.qc_org(),pg_temp.qc_project(),t,v,k,u)$$;
create function pg_temp.qc_lookup(t jsonb,v jsonb,k uuid) returns jsonb language sql as $$select public.construction_stage_qc_receipt_read(pg_temp.qc_org(),pg_temp.qc_project(),t,v,k)$$;
create function pg_temp.qc_assert(ok boolean,label text) returns void language plpgsql as $$begin
 if ok is distinct from true then raise exception 'FAILED: %',label;end if;raise notice 'PASS: %',label;end$$;
create function pg_temp.qc_fail(command text,code text,label text) returns void language plpgsql as $$begin
 begin execute command;exception when others then
  if sqlstate=code then raise notice 'PASS: %',label;return;end if;
  raise exception 'FAILED: % expected %, got % %',label,code,sqlstate,sqlerrm;
 end;raise exception 'FAILED: % did not reject',label;end$$;
create function pg_temp.qc_snapshot() returns jsonb language sql as $$select jsonb_build_object(
 'findings',(select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') from private.construction_stage_qc_item_reviews r),
 'receipts',(select coalesce(jsonb_agg(to_jsonb(r) order by submission_id),'[]') from private.project_stage_qc_receipts r),
 'uploads',(select coalesce(jsonb_agg(to_jsonb(r) order by submission_id),'[]') from private.project_stage_qc_uploads r),
 'media',(select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') from private.site_media r),
 'identities',(select coalesce(jsonb_agg(to_jsonb(r) order by media_id),'[]') from private.project_stage_qc_media_sources r),
 'changes',(select count(*) from private.project_stage_lifecycle_changes),
 'checks',(select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') from private.site_checks r),
 'execution',(select coalesce(jsonb_agg(to_jsonb(r) order by stage_id),'[]') from private.construction_stage_execution r),
 'site_events',(select count(*) from private.site_events))$$;
select set_config('test.qc_target',pg_temp.qc_target()::text,true);
select set_config('test.qc_values',pg_temp.qc_values()::text,true);
select set_config('test.qc_before',pg_temp.qc_snapshot()::text,true);
select pg_temp.qc_assert(pg_temp.qc_target() is not null and pg_temp.qc_context()->'can_upload'='true', 'canonical field work exposes exact current QC source and upload permission');
select pg_temp.qc_assert((select bool_and(provolatile='s') from pg_proc where oid in (
 'public.construction_stage_qc_context(uuid,uuid)'::regprocedure,
 'public.construction_stage_qc_receipt_read(uuid,uuid,jsonb,jsonb,uuid)'::regprocedure,
 'public.construction_stage_qc_photo_context(uuid,uuid,uuid)'::regprocedure)), 'QC context evidence and original receipt reads are strictly read-only');
select pg_temp.qc_assert(pg_temp.qc_lookup(pg_temp.qc_target(),pg_temp.qc_values(),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') is null,
 'unknown QC receipt never dispatches prepares or uploads');
select public.construction_stage_qc_photo_context(pg_temp.qc_org(),pg_temp.qc_project(),(pg_temp.qc_photo()->>'mediaId')::uuid);
select pg_temp.qc_assert(pg_temp.qc_snapshot()=current_setting('test.qc_before')::jsonb, 'QC refresh and unknown recovery leave all canonical evidence unchanged');
select pg_temp.qc_fail($q$select pg_temp.qc_send(jsonb_set(pg_temp.qc_target(),'{fieldStatus}','"recheck"'),pg_temp.qc_values(),gen_random_uuid())$q$,'22023','QC pass cannot claim an unpassed field check');
select pg_temp.qc_fail($q$select pg_temp.qc_send(jsonb_set(pg_temp.qc_target(),'{fieldCheckId}',to_jsonb(gen_random_uuid())),pg_temp.qc_values(),gen_random_uuid())$q$,'40001','field-check identity cannot be substituted');
select pg_temp.qc_fail($q$select pg_temp.qc_send(pg_temp.qc_target(),jsonb_set(pg_temp.qc_values(),'{onsite}','false'),gen_random_uuid())$q$,'22023','onsite confirmation is always explicit');
select pg_temp.qc_fail($q$select pg_temp.qc_send(pg_temp.qc_target(),jsonb_set(pg_temp.qc_values(),'{notes}','" padded "'),gen_random_uuid())$q$,'22023','command notes preserve canonical ASCII trimming');
select pg_temp.qc_fail($q$select pg_temp.qc_send(pg_temp.qc_target(),jsonb_set(pg_temp.qc_values(),'{photo,sha256}',to_jsonb(repeat('a',64))),gen_random_uuid())$q$,'40001','frozen existing photo digest cannot be changed');
select pg_temp.qc_fail($q$select pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_values(),gen_random_uuid(),'{"storage":"r2"}')$q$,'22023','existing evidence cannot attach a replacement upload');
select pg_temp.qc_assert(pg_temp.qc_snapshot()=current_setting('test.qc_before')::jsonb,'rejected QC inputs leave no placeholder or evidence mutation');

savepoint source_changes;
update private.site_checks set status='recheck' where id=(pg_temp.qc_target()->>'fieldCheckId')::uuid;
update private.site_checks set status='passed' where id=(current_setting('test.qc_target')::jsonb->>'fieldCheckId')::uuid;
select pg_temp.qc_fail($q$select pg_temp.qc_send(current_setting('test.qc_target')::jsonb,pg_temp.qc_values(),gen_random_uuid())$q$,'40001','field-check ABA cannot revive the original QC target');
select set_config('test.qc_target',pg_temp.qc_target()::text,true);
select set_config('test.qc_flow',(select flow::text from private.project_stage_guidance where project_id=pg_temp.qc_project() and stage_id=pg_temp.qc_stage()),true);
update private.project_stage_guidance set flow=flow||'[{"kind":"payment","index":0}]'::jsonb where project_id=pg_temp.qc_project() and stage_id=pg_temp.qc_stage();
update private.project_stage_guidance set flow=current_setting('test.qc_flow')::jsonb where project_id=pg_temp.qc_project() and stage_id=pg_temp.qc_stage();
-- Restore exact bytes from the table snapshot, with two committed source revisions.
select pg_temp.qc_assert((pg_temp.qc_target()->>'version')::bigint>(current_setting('test.qc_target')::jsonb->>'version')::bigint,'ordered QC guidance mutation invalidates the exact stage source');
select pg_temp.qc_fail($q$select pg_temp.qc_send(current_setting('test.qc_target')::jsonb,pg_temp.qc_values(),gen_random_uuid())$q$,'40001','changed early-QC guidance cannot reuse an original finding');
rollback to source_changes;

savepoint media_changes;
select set_config('test.qc_photo',pg_temp.qc_photo()::text,true);
update private.site_media set filename='Temporary evidence name.png' where id=(pg_temp.qc_photo()->>'mediaId')::uuid;
update private.site_media set filename=current_setting('test.qc_photo')::jsonb->>'filename' where id=(current_setting('test.qc_photo')::jsonb->>'mediaId')::uuid;
select pg_temp.qc_assert((pg_temp.qc_photo()->>'version')::bigint=(current_setting('test.qc_photo')::jsonb->>'version')::bigint+2,'photo metadata ABA increments the durable photo version');
select pg_temp.qc_fail($q$select pg_temp.qc_send(pg_temp.qc_target(),current_setting('test.qc_values')::jsonb,gen_random_uuid())$q$,'40001','old photo identity cannot pass through a refreshed stage source');
create temporary table qc_photo_backup as select * from private.site_media where id=(pg_temp.qc_photo()->>'mediaId')::uuid;
delete from private.site_media where id=(pg_temp.qc_photo()->>'mediaId')::uuid;
insert into private.site_media select * from qc_photo_backup;
select pg_temp.qc_assert(pg_temp.qc_photo()->>'generation'<>current_setting('test.qc_photo')::jsonb->>'generation','photo deletion and reinsertion creates a new evidence generation');
rollback to media_changes;

savepoint canonical_success;
select set_config('test.qc_receipt',pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_values(),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')::text,true);
select set_config('test.qc_saved',pg_temp.qc_snapshot()::text,true);
select pg_temp.qc_assert(current_setting('test.qc_receipt')::jsonb->'target'=current_setting('test.qc_target')::jsonb
 and current_setting('test.qc_receipt')::jsonb->'values'=current_setting('test.qc_values')::jsonb
 and current_setting('test.qc_receipt')::jsonb->'rework_required'='false', 'QC receipt retains original source finding and exact photo after canonical commit');
select pg_temp.qc_assert(pg_temp.qc_send(current_setting('test.qc_target')::jsonb,current_setting('test.qc_values')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.qc_receipt')::jsonb
 and pg_temp.qc_lookup(current_setting('test.qc_target')::jsonb,current_setting('test.qc_values')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.qc_receipt')::jsonb,
 'lost QC response lookup and identical retry recover one immutable finding');
select pg_temp.qc_assert(pg_temp.qc_snapshot()=current_setting('test.qc_saved')::jsonb,'accepted QC receipt recovery makes no second finding or media');
select pg_temp.qc_fail($q$select pg_temp.qc_send(current_setting('test.qc_target')::jsonb,jsonb_set(current_setting('test.qc_values')::jsonb,'{decision}','"failed"'),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,'40001','same submission cannot replace an original QC decision');
select pg_temp.qc_fail($q$update private.site_media set bytes=decode('89504e470d0a1a09','hex') where id=(pg_temp.qc_photo()->>'mediaId')::uuid$q$,'23514','recorded QC photo bytes cannot be replaced');
select pg_temp.qc_fail($q$delete from private.site_media where id=(pg_temp.qc_photo()->>'mediaId')::uuid$q$,'23503','referenced original QC evidence cannot be discarded');
select set_config('test.qc_failed',pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_values('failed'),gen_random_uuid())::text,true);
select pg_temp.qc_assert(current_setting('test.qc_failed')::jsonb->'rework_required'='true'
 and (select status='recheck' from private.site_checks where id=(current_setting('test.qc_target')::jsonb->>'fieldCheckId')::uuid)
 and (select status='in_progress' from private.construction_stage_execution where stage_id=pg_temp.qc_stage()),'failed QC reopens exactly the field item through the canonical writer');
select pg_temp.qc_assert(pg_temp.qc_lookup(current_setting('test.qc_target')::jsonb,current_setting('test.qc_values')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.qc_receipt')::jsonb,
 'later corrective finding never changes the original accepted QC receipt');
rollback to canonical_success;

-- Complete the existing formal quality chain to prove current certification
-- still blocks new findings while old actor/submission receipts remain readable.
create function pg_temp.qc_certify(stage_code text, structural boolean) returns void language plpgsql as $$
declare task uuid;inspection uuid;template uuid;version integer;target_stage uuid;
begin
 select id into target_stage from private.construction_project_stages where organization_id=pg_temp.qc_org() and project_id=pg_temp.qc_project() and instance_code=stage_code;
 select id,project_tasks.version into task,version from public.project_tasks
  where organization_id=pg_temp.qc_org() and project_id=pg_temp.qc_project() and title='Certify '||stage_code;
 perform public.operations_task(pg_temp.qc_org(),'task',jsonb_build_object('id',task,'version',version,'status','done'));
 perform public.construction_project_command(pg_temp.qc_org(),pg_temp.qc_project(),'task_link',jsonb_build_object('stage_id',target_stage,'task_id',task));
 select id into template from public.inspection_templates where organization_id=pg_temp.qc_org() and name='Stage conformance';
 inspection=public.operations_inspection(pg_temp.qc_org(),'create',jsonb_build_object('project_id',pg_temp.qc_project(),'template_id',template,'inspector_id',auth.uid()));
 perform public.construction_quality_command(pg_temp.qc_org(),pg_temp.qc_project(),'inspection_link',jsonb_build_object('stage_id',target_stage,'inspection_id',inspection));
 perform public.operations_inspection(pg_temp.qc_org(),'approve',jsonb_build_object('id',inspection,'version',1,'status','passed',
  'results','[{"key":"conformance","result":"pass","note":"Verified on site"}]'::jsonb));
 perform public.construction_quality_command(pg_temp.qc_org(),pg_temp.qc_project(),'review',jsonb_build_object('stage_id',target_stage,
  'inspection_id',inspection,'review_kind','quality','decision','approved','notes','Independent quality review verified against approved project drawings'));
 if structural then
 perform set_config('request.jwt.claim.sub','66666666-6666-4666-8666-666666666666',true);
 perform public.construction_quality_command(pg_temp.qc_org(),pg_temp.qc_project(),'review',jsonb_build_object('stage_id',target_stage,
  'inspection_id',inspection,'review_kind','structural','decision','approved','notes','Independent structural review verified before Foundation certification'));
 end if;
 perform set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
 perform public.construction_quality_command(pg_temp.qc_org(),pg_temp.qc_project(),'stage_clear',jsonb_build_object('stage_id',target_stage,
  'notes','Foundation certified after independent quality and structural reviews'));
end$$;
savepoint certification;
select set_config('test.qc_cert_target',pg_temp.qc_target()::text,true);
select set_config('test.qc_cert_values',pg_temp.qc_values()::text,true);
select set_config('test.qc_cert_receipt',pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_values(),'abababab-abab-4bab-8bab-abababababab')::text,true);
select pg_temp.qc_certify('SITE_PREP',false);
select pg_temp.qc_certify('FOUNDATION',true);
select pg_temp.qc_assert(private.construction_stage_current(pg_temp.qc_org(),pg_temp.qc_project(),pg_temp.qc_stage()) and pg_temp.qc_target() is null,
 'formal certification removes every retained QC mutation source');
select pg_temp.qc_fail($q$select pg_temp.qc_send(current_setting('test.qc_cert_target')::jsonb,current_setting('test.qc_cert_values')::jsonb,gen_random_uuid())$q$,'40001','certified stage cannot accept a stale new retained finding');
select pg_temp.qc_fail($q$select public.construction_stage_qc_item_command(pg_temp.qc_org(),pg_temp.qc_project(),pg_temp.qc_stage(),0,'failed','',(pg_temp.qc_photo()->>'mediaId')::uuid,true)$q$,'23514','canonical certified-stage correction guard remains mandatory');
select pg_temp.qc_assert(pg_temp.qc_lookup(current_setting('test.qc_cert_target')::jsonb,current_setting('test.qc_cert_values')::jsonb,'abababab-abab-4bab-8bab-abababababab')=current_setting('test.qc_cert_receipt')::jsonb,
 'formal certification never changes an accepted original QC receipt');
rollback to certification;

savepoint pending_field;
update private.site_checks set status='pending',checked_by=null where id=(pg_temp.qc_target()->>'fieldCheckId')::uuid;
select pg_temp.qc_assert(pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_values('failed'),gen_random_uuid())->'rework_required'='true',
 'failed QC accepts an unperformed field check without null self-review evidence');
rollback to pending_field;

savepoint self_review;
update private.site_checks set checked_by='88888888-8888-4888-8888-888888888888' where id=(pg_temp.qc_target()->>'fieldCheckId')::uuid;
select set_config('request.jwt.claim.sub','88888888-8888-4888-8888-888888888888',true);
select pg_temp.qc_assert((select not(x->'decisions' ? 'passed') and x->'decisions' ? 'failed' from jsonb_array_elements(pg_temp.qc_context()->'sources') x where x->>'stageId'=pg_temp.qc_stage()::text),
 'assigned inspector cannot self-approve the performed field check');
select pg_temp.qc_fail($q$select pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_values(),gen_random_uuid())$q$,'40001','retained source preserves independent QC approval');
select pg_temp.qc_fail($q$select public.construction_stage_qc_item_command(pg_temp.qc_org(),pg_temp.qc_project(),pg_temp.qc_stage(),0,'passed','',(pg_temp.qc_photo()->>'mediaId')::uuid,true)$q$,'42501','canonical independent inspector guard remains unchanged');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
update private.site_checks set checked_by=auth.uid() where id=(pg_temp.qc_target()->>'fieldCheckId')::uuid;
select set_config('test.qc_self_receipt',pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_values(),gen_random_uuid())::text,true);
select pg_temp.qc_assert((select self_review from private.construction_stage_qc_item_reviews where id=(current_setting('test.qc_self_receipt')::jsonb->>'review_id')::uuid),
 'canonical owner self-review exception retains explicit audit evidence');
rollback to self_review;

savepoint early_ordered;
update private.construction_stage_execution set status='in_progress' where project_id=pg_temp.qc_project() and stage_id=pg_temp.qc_stage();
update private.project_stage_guidance set flow='[{"kind":"payment","index":0},{"kind":"material","index":0}]'::jsonb||flow where project_id=pg_temp.qc_project() and stage_id=pg_temp.qc_stage();
select pg_temp.qc_assert(pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_values(),gen_random_uuid())->'rework_required'='false',
 'ordered early QC preserves completed physical checks and nonphysical payment material markers');
update private.project_stage_activity_progress set status='in_progress' where project_id=pg_temp.qc_project() and stage_id=pg_temp.qc_stage() and activity_index=0;
select pg_temp.qc_assert((select x->'decisions'='[]'::jsonb from jsonb_array_elements(pg_temp.qc_context()->'sources') x where x->>'stageId'=pg_temp.qc_stage()::text),
 'unfinished preceding field work removes early QC submission decisions');
select pg_temp.qc_fail($q$select pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_values(),gen_random_uuid())$q$,'40001','retained command cannot bypass ordered early QC work');
select pg_temp.qc_fail($q$select public.construction_stage_qc_item_command(pg_temp.qc_org(),pg_temp.qc_project(),pg_temp.qc_stage(),0,'passed','',(pg_temp.qc_photo()->>'mediaId')::uuid,true)$q$,'23514','canonical early QC order still rejects unfinished physical work');
rollback to early_ordered;

savepoint assigned_inspector;
select set_config('request.jwt.claim.sub','88888888-8888-4888-8888-888888888888',true);
select set_config('test.qc_inspector_target',pg_temp.qc_target()::text,true);
select set_config('test.qc_inspector_values',pg_temp.qc_values()::text,true);
select set_config('test.qc_inspector_receipt',pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_values(),'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')::text,true);
update private.construction_project_roles set active=false where organization_id=pg_temp.qc_org() and project_id=pg_temp.qc_project() and user_id=auth.uid() and role='quality_inspector';
select pg_temp.qc_assert(pg_temp.qc_context()->'can_submit'='false','current QC assignment revocation removes all mutation grants');
select pg_temp.qc_assert(pg_temp.qc_lookup(current_setting('test.qc_inspector_target')::jsonb,current_setting('test.qc_inspector_values')::jsonb,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')=current_setting('test.qc_inspector_receipt')::jsonb,
 'current project read access can recover the original inspectors receipt after write revocation');
select pg_temp.qc_fail($q$select pg_temp.qc_send(current_setting('test.qc_inspector_target')::jsonb,current_setting('test.qc_inspector_values')::jsonb,gen_random_uuid())$q$,'42501','revoked QC assignment cannot dispatch another finding');
rollback to assigned_inspector;

-- A fresh immutable upload reservation has no media/finding side effects.
savepoint new_postgres;
select set_config('test.qc_upload_target',pg_temp.qc_target()::text,true);
select set_config('test.qc_upload_values',pg_temp.qc_upload_values()::text,true);
select set_config('test.qc_prepared',public.construction_stage_qc_upload_prepare(pg_temp.qc_org(),pg_temp.qc_project(),pg_temp.qc_target(),pg_temp.qc_upload_values(),'cccccccc-cccc-4ccc-8ccc-cccccccccccc','postgres')::text,true);
select pg_temp.qc_assert(pg_temp.qc_target()=current_setting('test.qc_upload_target')::jsonb,'upload preparation does not mutate its canonical QC source');
select pg_temp.qc_fail($q$select pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_upload_values(),'cccccccc-cccc-4ccc-8ccc-cccccccccccc',jsonb_build_object('storage','postgres','uploadId',current_setting('test.qc_prepared')::jsonb->>'upload_id','base64','iVBORw0KGgk='))$q$,'22023','new upload bytes must match the exact frozen size and digest');
create function pg_temp.qc_receipt_fail() returns trigger language plpgsql as $$begin raise exception 'Deliberate QC receipt failure' using errcode='23514';end$$;
create trigger test_qc_receipt_fail before update on private.project_stage_qc_receipts for each row execute function pg_temp.qc_receipt_fail();
select set_config('test.qc_atomic_before',pg_temp.qc_snapshot()::text,true);
select pg_temp.qc_fail($q$select pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_upload_values(),'cccccccc-cccc-4ccc-8ccc-cccccccccccc',jsonb_build_object('storage','postgres','uploadId',current_setting('test.qc_prepared')::jsonb->>'upload_id','base64','iVBORw0KGgo='))$q$,'23514','receipt persistence failure rolls back new media and canonical finding');
select pg_temp.qc_assert(pg_temp.qc_snapshot()=current_setting('test.qc_atomic_before')::jsonb,'failed upload commit preserves exact prior media field source and receipt state');
drop trigger test_qc_receipt_fail on private.project_stage_qc_receipts;
select set_config('test.qc_upload_receipt',pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_upload_values(),'cccccccc-cccc-4ccc-8ccc-cccccccccccc',jsonb_build_object('storage','postgres','uploadId',current_setting('test.qc_prepared')::jsonb->>'upload_id','base64','iVBORw0KGgo='))::text,true);
select pg_temp.qc_assert(current_setting('test.qc_upload_receipt')::jsonb->'values'=pg_temp.qc_upload_values()
 and (select bytes=decode('89504e470d0a1a0a','hex') from private.site_media where id=(current_setting('test.qc_upload_receipt')::jsonb->>'photo_id')::uuid),
 'PostgreSQL upload registration QC finding and original receipt commit atomically');
select pg_temp.qc_assert(pg_temp.qc_lookup(current_setting('test.qc_upload_target')::jsonb,pg_temp.qc_upload_values(),'cccccccc-cccc-4ccc-8ccc-cccccccccccc')=current_setting('test.qc_upload_receipt')::jsonb,
 'upload receipt recovery needs no bytes upload preparation or registration');
rollback to new_postgres;

select pg_temp.qc_fail($q$update private.site_media set bytes=''::bytea where id=(pg_temp.qc_photo()->>'mediaId')::uuid$q$,'23514','empty legacy bytes cannot be mistaken for an R2 object');
select pg_temp.qc_fail($q$update private.site_media set bytes=''::bytea,r2_key='site/wrong/project/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',r2_byte_size=8,r2_sha256=pg_temp.qc_upload()->>'sha256' where id=(pg_temp.qc_photo()->>'mediaId')::uuid$q$,'23514','empty-byte R2 identity must match exact organization and project');
savepoint new_r2;
select set_config('test.qc_r2_target',pg_temp.qc_target()::text,true);
select set_config('test.qc_prepared',public.construction_stage_qc_upload_prepare(pg_temp.qc_org(),pg_temp.qc_project(),pg_temp.qc_target(),pg_temp.qc_upload_values(),'dddddddd-dddd-4ddd-8ddd-dddddddddddd','r2')::text,true);
select pg_temp.qc_fail($q$select pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_upload_values(),'dddddddd-dddd-4ddd-8ddd-dddddddddddd',jsonb_build_object('storage','r2','uploadId',current_setting('test.qc_prepared')::jsonb->>'upload_id'))$q$,'42501','R2 preparation UUID alone cannot fabricate uploaded inspection evidence');
select pg_temp.qc_assert(not has_function_privilege('authenticated','public.construction_stage_qc_upload_verified(uuid,uuid,uuid,uuid,uuid,jsonb)','execute')
 and not has_function_privilege('anon','public.construction_stage_qc_photo_verified(uuid,uuid,uuid,uuid,uuid,integer,jsonb)','execute')
 and has_function_privilege('service_role','public.construction_stage_qc_upload_verified(uuid,uuid,uuid,uuid,uuid,jsonb)','execute'),
 'only the server verification role can attest object bytes');
set local role authenticated;
select pg_temp.qc_fail($q$select public.construction_stage_qc_upload_verified('dddddddd-dddd-4ddd-8ddd-dddddddddddd',gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'{}')$q$,'42501','authenticated direct RPC cannot mark an upload verified');
reset role;
select pg_temp.qc_fail($q$select public.construction_stage_qc_upload_verified(pg_temp.qc_org(),pg_temp.qc_project(),auth.uid(),'dddddddd-dddd-4ddd-8ddd-dddddddddddd',(current_setting('test.qc_prepared')::jsonb->>'upload_id')::uuid,jsonb_set(pg_temp.qc_upload(),'{byteSize}','9'))$q$,'40001','trusted upload proof is bound to exact descriptor and original submission');
select public.construction_stage_qc_upload_verified(pg_temp.qc_org(),pg_temp.qc_project(),auth.uid(),'dddddddd-dddd-4ddd-8ddd-dddddddddddd',(current_setting('test.qc_prepared')::jsonb->>'upload_id')::uuid,pg_temp.qc_upload());
select set_config('test.qc_r2_receipt',pg_temp.qc_send(pg_temp.qc_target(),pg_temp.qc_upload_values(),'dddddddd-dddd-4ddd-8ddd-dddddddddddd',jsonb_build_object('storage','r2','uploadId',current_setting('test.qc_prepared')::jsonb->>'upload_id'))::text,true);
select pg_temp.qc_assert(current_setting('test.qc_r2_receipt')::jsonb->'target'=current_setting('test.qc_r2_target')::jsonb
 and private.project_stage_qc_photo_proven(pg_temp.qc_org(),pg_temp.qc_project(),(current_setting('test.qc_r2_receipt')::jsonb->>'photo_id')::uuid),
 'verified retained R2 registration transfers exact current media proof atomically');
select pg_temp.qc_assert(pg_temp.qc_lookup(current_setting('test.qc_r2_target')::jsonb,pg_temp.qc_upload_values(),'dddddddd-dddd-4ddd-8ddd-dddddddddddd')=current_setting('test.qc_r2_receipt')::jsonb,
 'R2 registration internal revisions preserve the original target receipt');
rollback to new_r2;

savepoint existing_r2;
select set_config('test.qc_unproven_media',public.project_site_media_put_r2(pg_temp.qc_org(),pg_temp.qc_project(),'inspection','existing-r2.png','image/png','Synthetic metadata-only unverified photo',
 'site/'||pg_temp.qc_org()||'/'||pg_temp.qc_project()||'/'||gen_random_uuid(),8,pg_temp.qc_upload()->>'sha256')::text,true);
select set_config('test.qc_unproven_photo',private.project_stage_qc_photo(pg_temp.qc_org(),pg_temp.qc_project(),current_setting('test.qc_unproven_media')::uuid)::text,true);
select pg_temp.qc_fail($q$select public.construction_stage_qc_item_command(pg_temp.qc_org(),pg_temp.qc_project(),pg_temp.qc_stage(),0,'passed','',current_setting('test.qc_unproven_media')::uuid,true)$q$,'42501','legacy QC cannot accept fabricated R2 metadata without verified bytes');
select pg_temp.qc_fail($q$select pg_temp.qc_send(pg_temp.qc_target(),jsonb_set(pg_temp.qc_values(),'{photo}',current_setting('test.qc_unproven_photo')::jsonb||'{"kind":"existing"}'),gen_random_uuid())$q$,'42501','existing-photo retained command cannot bypass trusted R2 evidence proof');
select public.construction_stage_qc_photo_verified(pg_temp.qc_org(),pg_temp.qc_project(),auth.uid(),current_setting('test.qc_unproven_media')::uuid,
 (current_setting('test.qc_unproven_photo')::jsonb->>'generation')::uuid,(current_setting('test.qc_unproven_photo')::jsonb->>'version')::integer,current_setting('test.qc_unproven_photo')::jsonb);
select pg_temp.qc_assert(private.project_stage_qc_photo_proven(pg_temp.qc_org(),pg_temp.qc_project(),current_setting('test.qc_unproven_media')::uuid),'verified existing R2 photo identity may be reused by authorized inspectors');
update private.site_media set filename='changed-r2.png' where id=current_setting('test.qc_unproven_media')::uuid;
select pg_temp.qc_assert(not private.project_stage_qc_photo_proven(pg_temp.qc_org(),pg_temp.qc_project(),current_setting('test.qc_unproven_media')::uuid),'any current media identity change invalidates old server proof');
rollback to existing_r2;
select pg_temp.qc_assert(not exists(select 1 from private.project_stage_qc_receipts where receipt is null), 'no rejected QC attempt leaves an accepted-looking placeholder');
rollback;
