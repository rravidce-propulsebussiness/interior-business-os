\set ON_ERROR_STOP on
-- Every fixture write is local to this transaction and is rolled back below.
\ir project-site-gate-fixture.sql
reset role;

select set_config('test.site_role_project', :'gate_project', true);
insert into auth.users(id,email) values
 ('98989898-9898-4989-8989-989898989898','restricted-site-manager@example.test'),
 ('98989898-aaaa-4aaa-8aaa-989898989898','restricted-site-admin@example.test');
insert into public.organization_memberships(organization_id,user_id,status) values
 ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','98989898-9898-4989-8989-989898989898','active'),
 ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','98989898-aaaa-4aaa-8aaa-989898989898','active');
insert into public.membership_roles(organization_id,membership_id,role_id)
select m.organization_id,m.id,r.id
from public.organization_memberships m
join public.roles r on r.organization_id=m.organization_id
 and r.key=case m.user_id
   when '98989898-9898-4989-8989-989898989898'::uuid then 'project_manager'
   else 'admin' end
where m.organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
 and m.user_id in ('98989898-9898-4989-8989-989898989898','98989898-aaaa-4aaa-8aaa-989898989898');

create function pg_temp.role_org() returns uuid language sql as $f$
 select 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid
$f$;
create function pg_temp.role_project() returns uuid language sql as $f$
 select current_setting('test.site_role_project')::uuid
$f$;
create function pg_temp.role_actor() returns uuid language sql as $f$
 select '98989898-9898-4989-8989-989898989898'::uuid
$f$;
create function pg_temp.role_owner() returns uuid language sql as $f$
 select '11111111-1111-4111-8111-111111111111'::uuid
$f$;
create function pg_temp.role_assert(ok boolean,label text) returns void language plpgsql as $f$
begin
 if ok is distinct from true then raise exception 'FAIL: %',label;end if;
 raise notice 'PASS: %',label;
end
$f$;
create function pg_temp.role_denied(command text,expected text,label text)
returns void language plpgsql as $f$
begin
 begin
  execute command;
 exception when others then
  if sqlstate=expected then raise notice 'PASS: %',label;return;end if;
  raise exception 'FAIL: % expected %, got % %',label,expected,sqlstate,sqlerrm;
 end;
 raise exception 'FAIL: % did not reject',label;
end
$f$;

-- Only these read helpers use definer rights. Every public writer below runs
-- as the authenticated caller; helper reads do not substitute for its guards.
create function pg_temp.role_flags()
returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object(
  'hasManage',private.has_permission(pg_temp.role_org(),'project.manage') is true,
  'allRounder',private.site_all_rounder(pg_temp.role_org()) is true,
  'siteRole',private.site_role(pg_temp.role_org(),pg_temp.role_project()),
  'siteAccess',private.site_access(pg_temp.role_org(),pg_temp.role_project()) is true,
  'managerAllowed',private.site_is_manager(pg_temp.role_org(),pg_temp.role_project()) is true,
  'managerDenied',private.site_is_manager(pg_temp.role_org(),pg_temp.role_project()) is false,
  'constructionManager',private.construction_can_manage(pg_temp.role_org(),pg_temp.role_project()) is true,
  'approvalAllowed',private.site_allowed(pg_temp.role_org(),pg_temp.role_project(),array['manager','procurement']) is true,
  'approvalDenied',private.site_allowed(pg_temp.role_org(),pg_temp.role_project(),array['manager','procurement']) is false,
  'qcAllowed',private.site_allowed(pg_temp.role_org(),pg_temp.role_project(),array['quality_inspector']) is true,
  'structuralAllowed',private.site_allowed(pg_temp.role_org(),pg_temp.role_project(),array['structural_engineer']) is true,
  'gateAllowed',private.site_allowed(pg_temp.role_org(),pg_temp.role_project(),array['manager','watchman']) is true)
$f$;
create function pg_temp.role_assignment(p_role text,p_user uuid)
returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('id',r.id,'version',r.version)
 from private.construction_project_roles r
 where r.organization_id=pg_temp.role_org() and r.project_id=pg_temp.role_project()
   and r.user_id=p_user and r.role=p_role and r.active
$f$;
create function pg_temp.role_snapshot()
returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object(
  'managerUpdates',(select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]'::jsonb)
    from private.site_manager_updates r where r.organization_id=pg_temp.role_org() and r.project_id=pg_temp.role_project()),
  'materials',(select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]'::jsonb)
    from private.site_material_needs r where r.organization_id=pg_temp.role_org() and r.project_id=pg_temp.role_project()),
  'receipts',(select coalesce(jsonb_agg(to_jsonb(r) order by r.actor_id,r.submission_id),'[]'::jsonb)
    from private.project_material_transition_receipts r where r.organization_id=pg_temp.role_org() and r.project_id=pg_temp.role_project()),
  'events',(select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]'::jsonb)
    from private.site_events r where r.organization_id=pg_temp.role_org() and r.project_id=pg_temp.role_project()))
$f$;
create function pg_temp.role_capture_target() returns void language plpgsql as $f$
declare target jsonb;
begin
 select x-array['actions','blockers','currentValues'] into target
 from jsonb_array_elements(public.project_material_transition_context(pg_temp.role_org(),pg_temp.role_project())->'sources') x
 where x->>'materialId'=current_setting('test.site_role_material') and x->'actions' ? 'approve';
 if target is null then raise exception 'Missing authorized role fixture material';end if;
 perform set_config('test.site_role_target',target::text,true);
end
$f$;
create function pg_temp.role_material_values() returns jsonb language sql as $f$
 select jsonb_build_object('action','approve','decision_note','','reference','',
  'delivery_date','','delivery_window','evening','order_amount','','received_quantity','')
$f$;
create function pg_temp.role_manager_update() returns jsonb language sql as $f$
 select public.project_site_manager_command(pg_temp.role_org(),pg_temp.role_project(),'manager_update',
  jsonb_build_object('report_date',current_date,'health','on_track',
   'summary','Role precedence regression manager update','tomorrow_priorities','Review the next authorized project activity'))
$f$;
create function pg_temp.role_legacy_approve() returns jsonb language sql as $f$
 select public.project_site_command(pg_temp.role_org(),pg_temp.role_project(),'material_update',
  jsonb_build_object('id',current_setting('test.site_role_material'),'status','approved','source','undecided','vendor_reference',''))
$f$;
create function pg_temp.role_material_commit() returns jsonb language sql as $f$
 select public.project_material_transition_commit(pg_temp.role_org(),pg_temp.role_project(),
  current_setting('test.site_role_target')::jsonb,pg_temp.role_material_values(),
  '98989898-cccc-4ccc-8ccc-989898989898'::uuid)
$f$;
create function pg_temp.role_material_lookup() returns jsonb language sql as $f$
 select public.project_material_transition_receipt_read(pg_temp.role_org(),pg_temp.role_project(),
  current_setting('test.site_role_target')::jsonb,pg_temp.role_material_values(),
  '98989898-cccc-4ccc-8ccc-989898989898'::uuid)
$f$;

set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.role_owner()::text,true);
select set_config('test.site_role_material',
 public.project_site_command(pg_temp.role_org(),pg_temp.role_project(),'material_add',
  '{"item":"Role scope cement","quantity":20,"unit":"bags","notes":"Disposable authorization regression"}'::jsonb)->>'id',true);
select set_config('request.jwt.claim.sub',pg_temp.role_actor()::text,true);
select pg_temp.role_assert(
 pg_temp.role_flags()->'hasManage'='true'::jsonb
 and pg_temp.role_flags()->'allRounder'='false'::jsonb
 and pg_temp.role_flags()->'siteRole'='null'::jsonb
 and pg_temp.role_flags()->'managerAllowed'='true'::jsonb
 and pg_temp.role_flags()->'approvalAllowed'='true'::jsonb,
 'site role unassigned organization manager keeps the existing fallback');
select pg_temp.role_assert(pg_temp.role_manager_update()->>'action'='manager_update',
 'site role unassigned manager reaches the real authenticated writer');

-- Prove the exact execution-phase payloads work before imposing a restriction.
-- Roll back only these successful writes so denial tests retain a requested row.
savepoint role_legacy_baseline;
select pg_temp.role_assert(pg_temp.role_legacy_approve()->>'action'='material_update',
 'site role baseline material approval reaches the existing authenticated writer');
rollback to role_legacy_baseline;
select pg_temp.role_capture_target();
savepoint role_receipt_baseline;
select pg_temp.role_assert(pg_temp.role_material_commit()#>>'{result,status}'='approved',
 'site role baseline original source and form reach the canonical receipt writer');
rollback to role_receipt_baseline;

do $restricted_roles$
declare role_name text; previous_role text; before_state jsonb; flags jsonb; context jsonb;
begin
 foreach role_name in array array[
  'watchman','site_engineer','supervisor','procurement','storekeeper','architect',
  'electrical_engineer','plumbing_engineer','mep_engineer','quantity_surveyor',
  'accounts_officer','contractor'
 ] loop
  perform set_config('request.jwt.claim.sub',pg_temp.role_owner()::text,true);
  if previous_role is not null then
   perform public.construction_project_command(pg_temp.role_org(),pg_temp.role_project(),'role_deactivate',
    pg_temp.role_assignment(previous_role,pg_temp.role_actor()));
  end if;
  perform public.construction_project_command(pg_temp.role_org(),pg_temp.role_project(),'role_assign',
   jsonb_build_object('user_id',pg_temp.role_actor(),'role',role_name));
  -- Capture a fresh owner-authorized target after the assignment, so rejection
  -- cannot be explained by a stale target, invalid payload or missing phase.
  perform pg_temp.role_capture_target();
  before_state=pg_temp.role_snapshot();
  perform set_config('request.jwt.claim.sub',pg_temp.role_actor()::text,true);
  flags=pg_temp.role_flags();
  context=public.project_material_transition_context(pg_temp.role_org(),pg_temp.role_project());
  perform pg_temp.role_assert(
   flags->'hasManage'='true'::jsonb and flags->'allRounder'='false'::jsonb
   and flags->'siteAccess'='true'::jsonb and flags->'siteRole'='null'::jsonb
   and flags->'constructionManager'='false'::jsonb
   and flags->'managerDenied'='true'::jsonb and flags->'approvalDenied'='true'::jsonb
   and context->'complete'='true'::jsonb and context->'can_submit'='false'::jsonb
   and context->'sources'='[]'::jsonb,
   'site role '||role_name||' makes both legacy predicates IS FALSE and removes material approval');
  perform pg_temp.role_denied('select pg_temp.role_manager_update()','42501',
   'site role '||role_name||' rejects the real manager writer on authorization');
  perform pg_temp.role_denied('select pg_temp.role_legacy_approve()','42501',
   'site role '||role_name||' rejects the real material writer on authorization');
  perform pg_temp.role_denied('select pg_temp.role_material_commit()','40001',
   'site role '||role_name||' rejects the canonical receipt command after current authority changes');
  perform pg_temp.role_assert(
   pg_temp.role_material_lookup() is null and pg_temp.role_snapshot()=before_state,
   'site role '||role_name||' denial leaves original business, audit and receipt state unchanged');
  previous_role=role_name;
 end loop;
 perform set_config('test.site_role_restricted',previous_role,true);
end
$restricted_roles$;

savepoint role_mapped_reviewers;
select set_config('request.jwt.claim.sub',pg_temp.role_owner()::text,true);
select public.construction_project_command(pg_temp.role_org(),pg_temp.role_project(),'role_assign',
 jsonb_build_object('user_id',pg_temp.role_actor(),'role',role_name))
from (values('quality_inspector'),('structural_engineer')) r(role_name);
select set_config('request.jwt.claim.sub',pg_temp.role_actor()::text,true);
select pg_temp.role_assert(
 pg_temp.role_flags()->'siteRole'='"quality_inspector"'::jsonb
 and pg_temp.role_flags()->'qcAllowed'='true'::jsonb
 and pg_temp.role_flags()->'structuralAllowed'='true'::jsonb
 and pg_temp.role_flags()->'managerDenied'='true'::jsonb
 and pg_temp.role_flags()->'approvalDenied'='true'::jsonb,
 'site role existing QC and structural mappings retain only their explicit capabilities');
select pg_temp.role_denied('select pg_temp.role_manager_update()','42501',
 'site role mapped reviewer still cannot publish a manager update');
select set_config('request.jwt.claim.sub',pg_temp.role_owner()::text,true);
select public.construction_project_command(pg_temp.role_org(),pg_temp.role_project(),'role_assign',
 jsonb_build_object('user_id',pg_temp.role_actor(),'role','project_manager'));
select set_config('request.jwt.claim.sub',pg_temp.role_actor()::text,true);
select pg_temp.role_assert(
 pg_temp.role_flags()->'constructionManager'='true'::jsonb
 and pg_temp.role_flags()->'siteRole'='"quality_inspector"'::jsonb
 and pg_temp.role_flags()->'managerDenied'='true'::jsonb
 and pg_temp.role_flags()->'approvalDenied'='true'::jsonb,
 'site role mapped reviewer still blocks the existing null-role fallback even with a construction manager assignment');
select pg_temp.role_denied('select pg_temp.role_manager_update()','42501',
 'site role mapped reviewer and construction manager preserve the existing legacy writer boundary');
rollback to role_mapped_reviewers;

-- A real construction manager/director assignment wins over a restricted role,
-- without granting access to a person who lacks the existing site-access gate.
do $construction_managers$
declare role_name text; flags jsonb;
begin
 foreach role_name in array array['project_manager','project_director'] loop
  perform set_config('request.jwt.claim.sub',pg_temp.role_owner()::text,true);
  perform public.construction_project_command(pg_temp.role_org(),pg_temp.role_project(),'role_assign',
   jsonb_build_object('user_id',pg_temp.role_actor(),'role',role_name));
  perform set_config('request.jwt.claim.sub',pg_temp.role_actor()::text,true);
  flags=pg_temp.role_flags();
  perform pg_temp.role_assert(
   flags->'siteRole'='null'::jsonb and flags->'allRounder'='false'::jsonb
   and flags->'constructionManager'='true'::jsonb
   and flags->'managerAllowed'='true'::jsonb and flags->'approvalAllowed'='true'::jsonb,
   'site role explicit construction '||role_name||' preserves the existing manager fallback');
  perform pg_temp.role_assert(pg_temp.role_manager_update()->>'action'='manager_update',
   'site role explicit construction '||role_name||' reaches the real manager writer');
  perform set_config('request.jwt.claim.sub',pg_temp.role_owner()::text,true);
  perform public.construction_project_command(pg_temp.role_org(),pg_temp.role_project(),'role_deactivate',
   pg_temp.role_assignment(role_name,pg_temp.role_actor()));
  perform set_config('request.jwt.claim.sub',pg_temp.role_actor()::text,true);
  perform pg_temp.role_assert(
   pg_temp.role_flags()->'managerDenied'='true'::jsonb
   and pg_temp.role_flags()->'approvalDenied'='true'::jsonb,
   'site role deactivated construction '||role_name||' no longer overrides the restriction');
 end loop;
end
$construction_managers$;

select set_config('request.jwt.claim.sub',pg_temp.role_owner()::text,true);
select public.project_site_command(pg_temp.role_org(),pg_temp.role_project(),'assign',
 jsonb_build_object('user_id',pg_temp.role_actor(),'role','manager','active',true));
select set_config('request.jwt.claim.sub',pg_temp.role_actor()::text,true);
select pg_temp.role_assert(
 pg_temp.role_flags()->'siteRole'='"manager"'::jsonb
 and pg_temp.role_flags()->'managerAllowed'='true'::jsonb
 and pg_temp.role_flags()->'approvalAllowed'='true'::jsonb,
 'site role explicit legacy manager remains authoritative alongside restricted construction membership');
select pg_temp.role_assert(pg_temp.role_manager_update()->>'action'='manager_update',
 'site role explicit legacy manager retains its authenticated writer');

select set_config('request.jwt.claim.sub',pg_temp.role_owner()::text,true);
select public.project_site_command(pg_temp.role_org(),pg_temp.role_project(),'assign',
 jsonb_build_object('user_id',pg_temp.role_actor(),'role','watchman','active',true));
select set_config('request.jwt.claim.sub',pg_temp.role_actor()::text,true);
select pg_temp.role_assert(
 pg_temp.role_flags()->'siteRole'='"watchman"'::jsonb
 and pg_temp.role_flags()->'gateAllowed'='true'::jsonb
 and pg_temp.role_flags()->'managerDenied'='true'::jsonb
 and pg_temp.role_flags()->'approvalDenied'='true'::jsonb,
 'site role explicit legacy watchman keeps gate access without manager or procurement authority');
select pg_temp.role_assert(public.project_site_command(pg_temp.role_org(),pg_temp.role_project(),'gate_add',
 '{"kind":"security_round","description":"Authorized role regression perimeter check","notes":"Disposable gate check"}'::jsonb)->>'action'='gate_add',
 'site role explicit legacy watchman still reaches the canonical gate writer');
select pg_temp.role_denied('select pg_temp.role_manager_update()','42501',
 'site role explicit legacy watchman remains denied by the manager writer');

-- Owner and Admin authority remains independent of narrow project assignments.
do $all_rounders$
declare person uuid; flags jsonb;
begin
 foreach person in array array[pg_temp.role_owner(),'98989898-aaaa-4aaa-8aaa-989898989898'::uuid] loop
  perform set_config('request.jwt.claim.sub',pg_temp.role_owner()::text,true);
  perform public.construction_project_command(pg_temp.role_org(),pg_temp.role_project(),'role_assign',
   jsonb_build_object('user_id',person,'role','watchman'));
  perform set_config('request.jwt.claim.sub',person::text,true);
  flags=pg_temp.role_flags();
  perform pg_temp.role_assert(
   flags->'allRounder'='true'::jsonb and flags->'constructionManager'='true'::jsonb
   and flags->'managerAllowed'='true'::jsonb and flags->'approvalAllowed'='true'::jsonb,
   'site role owner or admin '||person::text||' is not demoted by a restricted assignment');
  perform pg_temp.role_assert(pg_temp.role_manager_update()->>'action'='manager_update',
   'site role owner or admin '||person::text||' retains the real manager writer');
 end loop;
end
$all_rounders$;

select set_config('request.jwt.claim.sub',pg_temp.role_owner()::text,true);
select public.project_site_command(pg_temp.role_org(),pg_temp.role_project(),'assign',
 jsonb_build_object('user_id',pg_temp.role_actor(),'role','watchman','active',false));
select public.construction_project_command(pg_temp.role_org(),pg_temp.role_project(),'role_deactivate',
 pg_temp.role_assignment(current_setting('test.site_role_restricted'),pg_temp.role_actor()));
select set_config('request.jwt.claim.sub',pg_temp.role_actor()::text,true);
select pg_temp.role_assert(
 pg_temp.role_flags()->'siteRole'='null'::jsonb
 and pg_temp.role_flags()->'managerAllowed'='true'::jsonb
 and pg_temp.role_flags()->'approvalAllowed'='true'::jsonb,
 'site role inactive legacy and construction assignments preserve the legitimate organization fallback');
select pg_temp.role_assert(pg_temp.role_manager_update()->>'action'='manager_update',
 'site role removing the restriction restores the existing manager writer');

savepoint role_other_project;
reset role;
insert into public.projects(organization_id,customer_id,name,code,industry_id,created_by)
select organization_id,customer_id,'Role precedence scope fixture','role-precedence-other-project',industry_id,created_by
from public.projects where id=pg_temp.role_project() returning id as role_other_project \gset
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.role_owner()::text,true);
select public.construction_project_command(pg_temp.role_org(),:'role_other_project','role_assign',
 jsonb_build_object('user_id',pg_temp.role_actor(),'role','watchman'));
select set_config('request.jwt.claim.sub',pg_temp.role_actor()::text,true);
select pg_temp.role_assert(
 pg_temp.role_flags()->'managerAllowed'='true'::jsonb
 and pg_temp.role_flags()->'approvalAllowed'='true'::jsonb,
 'site role restriction on another project cannot suppress this project fallback');
select pg_temp.role_assert(pg_temp.role_manager_update()->>'action'='manager_update',
 'site role another project assignment leaves the authorized writer usable');
rollback to role_other_project;

select set_config('request.jwt.claim.sub',pg_temp.role_actor()::text,true);
select pg_temp.role_denied(
 $q$select public.project_material_transition_context('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',pg_temp.role_project())$q$,
 '42501','site role organization manager cannot read another tenant material context');
select pg_temp.role_denied(
 $q$select public.project_site_manager_command('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',pg_temp.role_project(),'manager_update',
 '{"health":"on_track","summary":"Valid foreign tenant update text","tomorrow_priorities":"Valid foreign tenant next activity"}'::jsonb)$q$,
 '42501','site role organization manager cannot write through another tenant scope');

savepoint role_permission_removed;
reset role;
delete from public.membership_roles
where organization_id=pg_temp.role_org()
 and membership_id in (select id from public.organization_memberships
  where organization_id=pg_temp.role_org() and user_id=pg_temp.role_actor());
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.role_actor()::text,true);
select pg_temp.role_assert(
 pg_temp.role_flags()->'hasManage'='false'::jsonb
 and pg_temp.role_flags()->'siteAccess'='false'::jsonb
 and pg_temp.role_flags()->'managerDenied'='true'::jsonb
 and pg_temp.role_flags()->'approvalDenied'='true'::jsonb,
 'site role no construction assignment cannot invent a removed organization grant');
select set_config('test.site_role_before',pg_temp.role_snapshot()::text,true);
select pg_temp.role_denied('select pg_temp.role_manager_update()','42501',
 'site role removed organization grant denies the current manager writer');
select pg_temp.role_denied('select pg_temp.role_material_commit()','42501',
 'site role removed organization grant denies the canonical material scope');
select pg_temp.role_assert(pg_temp.role_snapshot()=current_setting('test.site_role_before')::jsonb,
 'site role removed organization grant leaves business and receipt state unchanged');
rollback to role_permission_removed;

savepoint role_membership_suspended;
reset role;
update public.organization_memberships set status='suspended'
where organization_id=pg_temp.role_org() and user_id=pg_temp.role_actor();
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.role_actor()::text,true);
select pg_temp.role_assert(
 pg_temp.role_flags()->'siteAccess'='false'::jsonb
 and pg_temp.role_flags()->'managerDenied'='true'::jsonb
 and pg_temp.role_flags()->'approvalDenied'='true'::jsonb,
 'site role suspended membership makes manager and material predicates IS FALSE');
select set_config('test.site_role_before',pg_temp.role_snapshot()::text,true);
select pg_temp.role_denied('select pg_temp.role_manager_update()','42501',
 'site role suspended membership denies the real manager writer');
select pg_temp.role_denied('select pg_temp.role_material_lookup()','42501',
 'site role suspended membership denies receipt recovery outside current scope');
select pg_temp.role_assert(pg_temp.role_snapshot()=current_setting('test.site_role_before')::jsonb,
 'site role suspended membership leaves business and receipt state unchanged');
rollback to role_membership_suspended;

-- Current authorized behavior and exact replay/recovery remain unchanged.
select set_config('request.jwt.claim.sub',pg_temp.role_owner()::text,true);
select pg_temp.role_capture_target();
select set_config('request.jwt.claim.sub',pg_temp.role_actor()::text,true);
select set_config('test.site_role_receipt',pg_temp.role_material_commit()::text,true);
select pg_temp.role_assert(current_setting('test.site_role_receipt')::jsonb#>>'{result,status}'='approved',
 'site role restored authorized material command returns the canonical accepted receipt');
select set_config('test.site_role_before',pg_temp.role_snapshot()::text,true);
select pg_temp.role_assert(pg_temp.role_material_commit()=current_setting('test.site_role_receipt')::jsonb,
 'site role exact material retry returns the original accepted result');
select pg_temp.role_assert(pg_temp.role_material_lookup()=current_setting('test.site_role_receipt')::jsonb,
 'site role exact material receipt recovery returns the original accepted result');
select pg_temp.role_assert(pg_temp.role_snapshot()=current_setting('test.site_role_before')::jsonb,
 'site role exact retry and recovery add no business, audit or receipt state');
select pg_temp.role_denied(
 'select private.site_manager_fallback(pg_temp.role_org(),pg_temp.role_project())',
 '42501','site role internal fallback helper is not directly executable by authenticated users');

rollback;
