-- Independent gate receipt fixture; commit only in the generated local race DB.
\set ON_ERROR_STOP on
begin;
\ir site-agreement-quotation-fixture.sql
update public.projects set industry_id=(select id from public.industries where key='construction')
where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' and code='demo-3bhk';
set local role authenticated;
\ir site-agreement-helper.sql
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
do $$
declare org uuid='dddddddd-dddd-4ddd-8ddd-dddddddddddd';project uuid;contract uuid;drawing uuid;kind text;
begin
 select id into project from public.projects where organization_id=org and code='demo-3bhk';
 if project is null then raise exception 'Missing gate fixture project';end if;
 perform public.project_site_command(org,project,'initialize','{}'::jsonb);
 contract=pg_temp.site_signed_agreement(org,project);
 foreach kind in array array['architectural_plan','structural_design','electrical_plan','plumbing_plan'] loop
  drawing=(public.project_site_command(org,project,'design_submit',
   jsonb_build_object('kind',kind,'reference','Gate fixture approved drawing '||kind))->>'id')::uuid;
  perform public.project_site_command(org,project,'design_decide',
   jsonb_build_object('id',drawing,'decision','approved','note','Gate fixture review'));
  perform public.project_design_client_decision(org,project,drawing,'approved',
   'Gate fixture owner approved the current drawing');
 end loop;
 perform public.project_site_command(org,project,'client_approve',
  '{"evidence":"Gate fixture owner approved all current drawings"}'::jsonb);
 perform pg_temp.site_record_advance(org,contract);
 perform public.project_site_command(org,project,'execution_start','{}'::jsonb);
 perform public.project_site_command(org,project,'assign',
  '{"user_id":"22222222-2222-4222-8222-222222222222","role":"watchman","active":true}'::jsonb);
 perform public.project_site_command(org,project,'assign',
  '{"user_id":"33333333-3333-4333-8333-333333333333","role":"site_engineer","active":true}'::jsonb);
end;
$$;
select public.save_role('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 '{"key":"gate_reader_test","name":"Gate reader test","permissions":["project.view"]}'::jsonb)
 as gate_role \gset
reset role;
select id as gate_project from public.projects
where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' and code='demo-3bhk' \gset
delete from public.membership_roles where membership_id in(
 select id from public.organization_memberships where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
 and user_id in('22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'));
insert into public.membership_roles(organization_id,membership_id,role_id)
select organization_id,id,:'gate_role' from public.organization_memberships
where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
 and user_id in('22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333');
set local role authenticated;
