-- Independent receipt fixture. Commit only inside the generated disposable race database.
\set ON_ERROR_STOP on
begin;
\ir site-agreement-quotation-fixture.sql

-- The same disposable accepted-contract fixture used by the construction
-- workflow regressions. Planning never initializes execution or invents a
-- baseline; these two existing canonical stages are the entire test inventory.
update public.projects set industry_id=(select id from public.industries where key='construction')
where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' and code='demo-3bhk';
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
set local role authenticated;
