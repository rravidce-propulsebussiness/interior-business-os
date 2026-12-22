\set ON_ERROR_STOP on
begin;
\ir site-agreement-quotation-fixture.sql

-- The same disposable accepted-contract fixture used by the construction
-- workflow regressions. Planning never initializes execution or invents a
-- baseline; these two existing canonical stages are the entire test inventory.
update public.projects set industry_id=(select id from public.industries where key='construction')
where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' and code='demo-3bhk';
create function pg_temp.schedule_assert(value boolean,label text)
returns void language plpgsql as $$
begin
 if value is distinct from true then raise exception 'FAIL: %',label;end if;
 raise notice 'PASS: %',label;
end;
$$;
create function pg_temp.schedule_denied(statement text,expected_state text,label text)
returns void language plpgsql as $$
begin
 begin
  execute statement;
 exception when others then
  if sqlstate=expected_state then raise notice 'PASS: %',label;return;end if;
  raise exception 'FAIL: % (unexpected %: %)',label,sqlstate,sqlerrm;
 end;
 raise exception 'FAIL: % (operation was allowed)',label;
end;
$$;
create function pg_temp.schedule_effects(project uuid)
returns jsonb language sql stable as $$
 select jsonb_build_object(
  'stage_states',(select jsonb_agg(jsonb_build_object('id',id,'status',status) order by id)
    from private.construction_project_stages where project_id=project),
  'execution',(select count(*) from private.construction_stage_execution where project_id=project),
  'tasks',(select count(*) from private.construction_stage_tasks where project_id=project),
  'site_checks',(select count(*) from private.site_checks where project_id=project),
  'site_events',(select count(*) from private.site_events where project_id=project),
  'materials',(select count(*) from private.site_material_needs where project_id=project));
$$;

set local role authenticated;
\ir site-agreement-helper.sql
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
do $$
declare
 org uuid='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
 project uuid;contract uuid;quote_hash text;workflow uuid;
begin
 select id into project from public.projects where organization_id=org and code='demo-3bhk';
 if project is null then raise exception 'Missing project fixture';end if;
 perform public.project_site_command(org,project,'initialize','{}'::jsonb);
 contract=pg_temp.site_signed_agreement(org,project);
 select md5(coalesce(string_agg(qi.id::text||chr(31)||
   coalesce(qi.snapshot->>'name','')||chr(31)||qi.description||chr(31)||
   case when qi.optional then '1' else '0' end,chr(30) order by qi.id),''))
 into quote_hash from public.quotation_items qi
 where qi.organization_id=org and qi.revision_id=(select revision_id from public.contracts where id=contract);
 workflow=(public.project_quote_timeline_create(org,contract,jsonb_build_object(
  'industry','construction','quote_hash',quote_hash,
  'template',jsonb_build_object('industry','construction','version','1.0.0'),
  'zones',jsonb_build_array(jsonb_build_object('code','GROUND','name','Ground floor')),
  'stages',jsonb_build_array(
   jsonb_build_object('instanceCode','DESIGN','templateCode','DESIGN','phase','design',
    'floorCode',null,'title','Design coordination','explanation','Prepare approved drawings',
    'holdPoint','client_design','dependsOn',jsonb_build_array(),
    'activities',jsonb_build_array('Prepare architectural design','Confirm current drawings'),
    'inspectionTopics',jsonb_build_array('Approved revisions')),
   jsonb_build_object('instanceCode','FOUNDATION','templateCode','FOUNDATION','phase','foundation',
    'floorCode',null,'title','Foundation works','explanation','Inspect work before pour',
    'holdPoint','structural','dependsOn',jsonb_build_array('DESIGN'),
    'activities',jsonb_build_array('Reinforcement and concrete work'),
    'inspectionTopics',jsonb_build_array('Pre-pour structural clearance'))))) ->>'workflow_id')::uuid;
 if workflow is null then raise exception 'Missing workflow fixture';end if;
 perform public.project_site_command(org,project,'assign',
  '{"user_id":"33333333-3333-4333-8333-333333333333","role":"site_engineer","active":true}'::jsonb);
 -- A separate read-only construction role survives the engineer-role test.
 perform public.construction_project_command(org,project,'role_assign',
  '{"user_id":"33333333-3333-4333-8333-333333333333","role":"architect"}'::jsonb);
 perform public.construction_project_command(org,project,'role_assign',
  '{"user_id":"22222222-2222-4222-8222-222222222222","role":"architect"}'::jsonb);
end;
$$;
select public.save_role('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 '{"key":"schedule_reader_test","name":"Schedule reader test","permissions":["project.view"]}'::jsonb)
 as schedule_role \gset

reset role;
select id as schedule_project from public.projects
where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' and code='demo-3bhk' \gset
select id as schedule_design from private.construction_project_stages
where project_id=:'schedule_project' and instance_code='DESIGN' \gset
select id as schedule_foundation from private.construction_project_stages
where project_id=:'schedule_project' and instance_code='FOUNDATION' \gset
delete from public.membership_roles where membership_id in(
 select id from public.organization_memberships where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  and user_id in('22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'));
insert into public.membership_roles(organization_id,membership_id,role_id)
select organization_id,id,:'schedule_role' from public.organization_memberships
where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
 and user_id in('22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333');
delete from private.site_team where project_id=:'schedule_project'
 and user_id='22222222-2222-4222-8222-222222222222';
select pg_temp.schedule_effects(:'schedule_project') as schedule_effects \gset
set local role authenticated;

select public.project_stage_item_schedule_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project')
 as schedule_context \gset
select pg_temp.schedule_assert(
 (:'schedule_context'::jsonb-'sources')=jsonb_build_object(
  'organization_id','dddddddd-dddd-4ddd-8ddd-dddddddddddd','project_id',:'schedule_project',
  'complete',true,'can_submit',true)
 and jsonb_array_length(:'schedule_context'::jsonb->'sources')=5
 and not exists(select 1 from jsonb_array_elements(:'schedule_context'::jsonb->'sources') s
  where (select count(*) from jsonb_object_keys(s))<>8)
 and (:'schedule_context'::jsonb->'sources') @> jsonb_build_array(
  jsonb_build_object('stage_id',:'schedule_design','kind','work','index',0,'title','Prepare architectural design',
   'version',0,'planned_start',null,'planned_finish',null,'note',''),
  jsonb_build_object('stage_id',:'schedule_design','kind','work','index',1,'title','Confirm current drawings',
   'version',0,'planned_start',null,'planned_finish',null,'note',''),
  jsonb_build_object('stage_id',:'schedule_design','kind','check','index',0,'title','Approved revisions',
   'version',0,'planned_start',null,'planned_finish',null,'note',''),
  jsonb_build_object('stage_id',:'schedule_foundation','kind','work','index',0,'title','Reinforcement and concrete work',
   'version',0,'planned_start',null,'planned_finish',null,'note',''),
  jsonb_build_object('stage_id',:'schedule_foundation','kind','check','index',0,'title','Pre-pour structural clearance',
   'version',0,'planned_start',null,'planned_finish',null,'note','')),
 'schedule context has exact complete canonical work and check sources');
select public.project_stage_item_schedule_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project');
reset role;
select pg_temp.schedule_assert(pg_temp.schedule_effects(:'schedule_project')=:'schedule_effects'::jsonb
 and not exists(select 1 from private.project_stage_item_schedule where project_id=:'schedule_project')
 and not exists(select 1 from private.project_stage_item_schedule_history where project_id=:'schedule_project'),
 'schedule reads never create a plan or execution side effect');

savepoint schedule_index_domain;
update private.construction_project_stages set activities=(
 select jsonb_agg('Canonical work '||i order by i) from generate_series(1,51) i)
where id=:'schedule_foundation';
set local role authenticated;
select public.project_stage_item_schedule_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project')
 as schedule_domain \gset
select pg_temp.schedule_assert(
 (select count(*)=50 from jsonb_array_elements(:'schedule_domain'::jsonb->'sources') s
   where s->>'stage_id'=:'schedule_foundation' and s->>'kind'='work')
 and exists(select 1 from jsonb_array_elements(:'schedule_domain'::jsonb->'sources') s
   where s->>'stage_id'=:'schedule_foundation' and s->>'kind'='work'
    and s->'index'='49'::jsonb and s->>'title'='Canonical work 50')
 and not exists(select 1 from jsonb_array_elements(:'schedule_domain'::jsonb->'sources') s
   where s->'index'='50'::jsonb),
 'schedule source index domain matches the canonical writer');
select pg_temp.schedule_denied(format(
 'select public.project_stage_item_schedule_save(%L,%L,%L,''work'',50,''Canonical work 51'',current_date,current_date,'''',0)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project',:'schedule_foundation'),
 '22023','schedule writer rejects indices outside its canonical domain');
rollback to savepoint schedule_index_domain;
release savepoint schedule_index_domain;
set local role authenticated;

select public.project_stage_item_schedule_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project',
 :'schedule_foundation','work',0,'Reinforcement and concrete work',current_date+30,current_date+32,
 E'  Exact original planning note\n保留  ',0) as schedule_receipt \gset
reset role;
select pg_temp.schedule_assert(:'schedule_receipt'::jsonb='{"saved":true,"version":1}'::jsonb
 and exists(select 1 from private.project_stage_item_schedule where project_id=:'schedule_project'
  and stage_id=:'schedule_foundation' and item_kind='work' and item_index=0 and version=1
  and planned_start=current_date+30 and planned_finish=current_date+32
  and note=E'  Exact original planning note\n保留  ' and updated_by='11111111-1111-4111-8111-111111111111')
 and (select count(*)=1 from private.project_stage_item_schedule_history where project_id=:'schedule_project')
 and pg_temp.schedule_effects(:'schedule_project')=:'schedule_effects'::jsonb,
 'schedule receipt creates exactly one version and immutable history');
set local role authenticated;
select pg_temp.schedule_denied(format(
 'select public.project_stage_item_schedule_save(%L,%L,%L,''work'',0,''Reinforcement and concrete work'',current_date+30,current_date+32,''Stale retry'',0)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project',:'schedule_foundation'),
 '40001','schedule stale expected version is rejected');
reset role;
select pg_temp.schedule_assert(
 (select version=1 and note=E'  Exact original planning note\n保留  ' from private.project_stage_item_schedule
   where project_id=:'schedule_project' and stage_id=:'schedule_foundation' and item_kind='work' and item_index=0)
 and (select count(*)=1 from private.project_stage_item_schedule_history where project_id=:'schedule_project'),
 'schedule stale replay preserves the accepted version and history');
set local role authenticated;
select public.project_stage_item_schedule_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project',
 :'schedule_foundation','work',0,'Reinforcement and concrete work',current_date+40,current_date+44,'New planning note',1)
 as schedule_receipt \gset
reset role;
select pg_temp.schedule_assert(:'schedule_receipt'::jsonb='{"saved":true,"version":2}'::jsonb
 and (select count(*)=2 from private.project_stage_item_schedule_history where project_id=:'schedule_project')
 and exists(select 1 from private.project_stage_item_schedule_history where project_id=:'schedule_project'
  and version=1 and note=E'  Exact original planning note\n保留  ' and planned_start=current_date+30)
 and exists(select 1 from private.project_stage_item_schedule_history where project_id=:'schedule_project'
  and version=2 and note='New planning note' and planned_start=current_date+40),
 'schedule update appends exact original and current history');
set local role authenticated;
select public.project_stage_item_schedule_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project',
 :'schedule_foundation','check',0,'Pre-pour structural clearance',current_date+40,current_date+40,'Check plan',0)
 as schedule_check_receipt \gset
select public.project_stage_item_schedule_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project')
 as schedule_context \gset
select pg_temp.schedule_assert(:'schedule_check_receipt'::jsonb='{"saved":true,"version":1}'::jsonb
 and exists(select 1 from jsonb_array_elements(:'schedule_context'::jsonb->'sources') s
  where s->>'stage_id'=:'schedule_foundation' and s->>'kind'='work' and s->'index'='0'::jsonb
   and s->'version'='2'::jsonb and s->>'planned_start'=(current_date+40)::text and s->>'note'='New planning note')
 and exists(select 1 from jsonb_array_elements(:'schedule_context'::jsonb->'sources') s
  where s->>'stage_id'=:'schedule_foundation' and s->>'kind'='check' and s->'index'='0'::jsonb
   and s->'version'='1'::jsonb and s->>'note'='Check plan')
 and jsonb_array_length(public.project_stage_item_schedule_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project'))=2,
 'schedule work and check references do not share a version');

savepoint schedule_changed_title;
reset role;
update private.construction_project_stages set activities='["Revised canonical work"]'::jsonb where id=:'schedule_foundation';
set local role authenticated;
select public.project_stage_item_schedule_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project')
 as schedule_context \gset
select pg_temp.schedule_assert(exists(select 1 from jsonb_array_elements(:'schedule_context'::jsonb->'sources') s
 where s->>'stage_id'=:'schedule_foundation' and s->>'kind'='work' and s->'index'='0'::jsonb
  and s->>'title'='Revised canonical work' and s->'version'='2'::jsonb and s->>'note'='New planning note'),
 'schedule current title changes without manufacturing version zero');
select pg_temp.schedule_denied(format(
 'select public.project_stage_item_schedule_save(%L,%L,%L,''work'',0,''Reinforcement and concrete work'',current_date,current_date,'''',2)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project',:'schedule_foundation'),
 '40001','schedule stale canonical title cannot be submitted');
rollback to savepoint schedule_changed_title;
release savepoint schedule_changed_title;

savepoint schedule_removed_source;
select public.project_stage_item_schedule_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project',
 :'schedule_design','work',1,'Confirm current drawings',current_date,current_date,'Retained removed source plan',0);
reset role;
update private.construction_project_stages set activities='["Prepare architectural design"]'::jsonb where id=:'schedule_design';
set local role authenticated;
select pg_temp.schedule_assert(not exists(select 1 from jsonb_array_elements(
 public.project_stage_item_schedule_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project')->'sources') s
 where s->>'stage_id'=:'schedule_design' and s->>'kind'='work' and s->'index'='1'::jsonb),
 'schedule removed source is absent rather than a new target');
select pg_temp.schedule_denied(format(
 'select public.project_stage_item_schedule_save(%L,%L,%L,''work'',1,''Confirm current drawings'',current_date,current_date,'''',1)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project',:'schedule_design'),
 '22023','schedule removed canonical target cannot be submitted');
rollback to savepoint schedule_removed_source;
release savepoint schedule_removed_source;

savepoint schedule_maximum;
reset role;
update private.project_stage_item_schedule set version=2147483647
where project_id=:'schedule_project' and stage_id=:'schedule_foundation' and item_kind='work' and item_index=0;
set local role authenticated;
select pg_temp.schedule_assert(exists(select 1 from jsonb_array_elements(
 public.project_stage_item_schedule_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project')->'sources') s
 where s->>'stage_id'=:'schedule_foundation' and s->>'kind'='work' and s->'version'='2147483647'::jsonb),
 'schedule read preserves the maximum existing integer version');
rollback to savepoint schedule_maximum;
release savepoint schedule_maximum;

savepoint schedule_malformed;
reset role;
update private.construction_project_stages set activities='[null]'::jsonb where id=:'schedule_foundation';
set local role authenticated;
select pg_temp.schedule_denied(format('select public.project_stage_item_schedule_context(%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project'),
 '22023','schedule malformed canonical source cannot produce a complete grant');
reset role;
update private.construction_project_stages set activities='["  Untrimmed canonical work  "]'::jsonb where id=:'schedule_foundation';
set local role authenticated;
select pg_temp.schedule_denied(format('select public.project_stage_item_schedule_context(%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project'),
 '22023','schedule canonical title is never silently trimmed');
rollback to savepoint schedule_malformed;
release savepoint schedule_malformed;

set local request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
select pg_temp.schedule_assert(not private.has_permission('dddddddd-dddd-4ddd-8ddd-dddddddddddd','project.manage')
 and public.project_stage_item_schedule_context('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project')->'can_submit'='true'::jsonb,
 'schedule assigned engineer has exact planning permission without project manage');
select public.project_stage_item_schedule_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project',
 :'schedule_design','work',0,'Prepare architectural design',current_date+90,current_date+100,'Future engineer plan',0)
 as schedule_engineer_receipt \gset
reset role;
select pg_temp.schedule_assert(:'schedule_engineer_receipt'::jsonb='{"saved":true,"version":1}'::jsonb
 and pg_temp.schedule_effects(:'schedule_project')=:'schedule_effects'::jsonb
 and exists(select 1 from private.project_stage_item_schedule where stage_id=:'schedule_design'
  and item_kind='work' and item_index=0 and updated_by='33333333-3333-4333-8333-333333333333'),
 'schedule assigned engineer can plan future stages without project manage');
set local role authenticated;
set local request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
select pg_temp.schedule_assert(public.project_stage_item_schedule_context(
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project')->'can_submit'='false'::jsonb,
 'schedule read-only actor cannot gain planning permission');
select pg_temp.schedule_denied(format(
 'select public.project_stage_item_schedule_save(%L,%L,%L,''work'',0,''Prepare architectural design'',current_date,current_date,'''',1)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project',:'schedule_design'),
 '42501','schedule read-only actor cannot write a plan');
select pg_temp.schedule_denied('select * from private.project_stage_item_schedule',
 '42501','schedule authenticated actor has no direct table access');

savepoint schedule_role_revoked;
reset role;
update private.site_team set active=false where project_id=:'schedule_project' and user_id='33333333-3333-4333-8333-333333333333';
set local role authenticated;
set local request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
select pg_temp.schedule_assert(public.project_stage_item_schedule_context(
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project')->'can_submit'='false'::jsonb,
 'schedule planning role revocation removes submit permission');
select pg_temp.schedule_denied(format(
 'select public.project_stage_item_schedule_save(%L,%L,%L,''work'',0,''Prepare architectural design'',current_date,current_date,'''',1)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project',:'schedule_design'),
 '42501','schedule revoked planning role cannot write');
rollback to savepoint schedule_role_revoked;
release savepoint schedule_role_revoked;

savepoint schedule_project_access;
reset role;
update private.construction_project_roles set active=false where project_id=:'schedule_project' and user_id='22222222-2222-4222-8222-222222222222';
set local role authenticated;
select pg_temp.schedule_denied(format('select public.project_stage_item_schedule_context(%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project'),
 '42501','schedule removed project access is denied');
rollback to savepoint schedule_project_access;
release savepoint schedule_project_access;

savepoint schedule_membership;
reset role;
update public.organization_memberships set status='suspended'
where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' and user_id='22222222-2222-4222-8222-222222222222';
set local role authenticated;
select pg_temp.schedule_denied(format('select public.project_stage_item_schedule_context(%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project'),
 '42501','schedule inactive membership is denied');
rollback to savepoint schedule_membership;
release savepoint schedule_membership;

savepoint schedule_entitlement;
reset role;
insert into public.organization_entitlements(organization_id,module_id,enabled,source)
select 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',id,false,'manual' from public.modules where key='projects'
on conflict(organization_id,module_id,source) do update set enabled=false;
set local role authenticated;
select pg_temp.schedule_denied(format('select public.project_stage_item_schedule_context(%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project'),
 '42501','schedule disabled projects entitlement is denied');
rollback to savepoint schedule_entitlement;
release savepoint schedule_entitlement;

savepoint schedule_inactive_project;
reset role;
update public.projects set status='completed' where id=:'schedule_project';
set local role authenticated;
select pg_temp.schedule_denied(format('select public.project_stage_item_schedule_context(%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project'),
 '42501','schedule inactive project is denied');
rollback to savepoint schedule_inactive_project;
release savepoint schedule_inactive_project;

select pg_temp.schedule_denied(format('select public.project_stage_item_schedule_context(%L,%L)',gen_random_uuid(),:'schedule_project'),
 '42501','schedule foreign organization is denied');
select pg_temp.schedule_denied(format('select public.project_stage_item_schedule_context(%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',gen_random_uuid()),'42501','schedule foreign project is denied');
select pg_temp.schedule_denied(format('select public.project_stage_item_schedule_context(null,%L)',:'schedule_project'),
 '42501','schedule missing organization is denied');
savepoint schedule_identity;
set local request.jwt.claim.sub='';
select pg_temp.schedule_denied(format('select public.project_stage_item_schedule_context(%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project'),
 '42501','schedule authenticated role still requires identity');
rollback to savepoint schedule_identity;
release savepoint schedule_identity;
set local role anon;
select pg_temp.schedule_denied(format('select public.project_stage_item_schedule_context(%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'schedule_project'),
 '42501','schedule anonymous execution is denied');
rollback;
