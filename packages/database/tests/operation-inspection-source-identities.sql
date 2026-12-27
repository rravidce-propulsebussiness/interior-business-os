begin;
set local statement_timeout='30s';
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';

-- Exercise the real invalidation trigger and epoch writers with controlled
-- OLD/NEW identity moves. Temporary relations deliberately have only the UUID
-- columns consumed by the trigger; no production history guard is disabled.
create temporary table inspection_epoch_probe(
 organization_id uuid,project_id uuid,kind text,id uuid
) on commit drop;
create function pg_temp.inspection_epoch_probe() returns trigger language plpgsql as $$begin
 insert into pg_temp.inspection_epoch_probe values(new.organization_id,(to_jsonb(new)->>'project_id')::uuid,new.kind,new.id);
 return new;
end$$;
create trigger inspection_epoch_probe after insert or update on private.operation_inspection_company_sources
 for each row execute function pg_temp.inspection_epoch_probe();
create trigger inspection_epoch_probe after insert or update on private.operation_inspection_sources
 for each row execute function pg_temp.inspection_epoch_probe();
create function pg_temp.inspection_identity_assert(ok boolean,label text) returns void language plpgsql as $$begin
 if ok is distinct from true then raise exception 'FAIL: %',label;end if;
 raise notice 'PASS: %',label;
end$$;
create function pg_temp.inspection_epoch_seen(org uuid,project uuid,source_kind text,source_id uuid) returns boolean language sql as $$
 select exists(select 1 from pg_temp.inspection_epoch_probe where organization_id=org and project_id is not distinct from project and kind=source_kind and id=source_id);
$$;
create temporary table project_execution_members(
 id uuid,organization_id uuid,project_id uuid,user_id uuid,name text
) on commit drop;
create trigger inspection_dependency_probe after insert or update or delete on pg_temp.project_execution_members
 for each row execute function private.operation_inspection_changed();
create temporary table membership_roles(
 organization_id uuid,membership_id uuid
) on commit drop;
create trigger inspection_dependency_probe after insert or update or delete on pg_temp.membership_roles
 for each row execute function private.operation_inspection_changed();
create temporary table project_inspections(
 id uuid,organization_id uuid,project_id uuid,predecessor_id uuid
) on commit drop;
create trigger inspection_dependency_probe after insert or update or delete on pg_temp.project_inspections
 for each row execute function private.operation_inspection_changed();

do $identities$
declare org uuid='dddddddd-dddd-4ddd-8ddd-dddddddddddd';other_org uuid=gen_random_uuid();
 project uuid;other_project uuid;customer uuid;old_id uuid=gen_random_uuid();new_id uuid=gen_random_uuid();
 old_user uuid='22222222-2222-4222-8222-222222222222';new_user uuid='11111111-1111-4111-8111-111111111111';
 old_membership uuid;new_membership uuid;parent_a uuid=gen_random_uuid();parent_b uuid=gen_random_uuid();
 original_epoch jsonb;
begin
 select id into project from public.projects where organization_id=org order by id limit 1;
 select id into old_membership from public.organization_memberships where organization_id=org and user_id=old_user;
 if project is null or old_membership is null then raise exception 'The inspection identity probe requires the demo project and member';end if;
 insert into public.organizations(id,name,slug,default_currency,country_code,created_by)
  values(other_org,'Inspection identity fixture','inspection-identities-'||other_org::text,'INR','IN',new_user);
 insert into public.organization_memberships(organization_id,user_id,status) values(other_org,new_user,'active') returning id into new_membership;
 insert into public.customers(organization_id,display_name) values(other_org,'TEST ONLY — Inspection identity fixture') returning id into customer;
 insert into public.projects(organization_id,customer_id,name,code)
  values(other_org,customer,'Inspection identity fixture','INSPECTION-IDENTITY') returning id into other_project;

 truncate pg_temp.inspection_epoch_probe;
 insert into pg_temp.project_execution_members values(old_id,org,project,old_user,'Original member');
 perform pg_temp.inspection_identity_assert(
  pg_temp.inspection_epoch_seen(org,project,'project_member',old_id) and pg_temp.inspection_epoch_seen(org,null,'inspector',old_user),
  'insert retains project-member and inspector dependencies');
 original_epoch=private.operation_inspection_epoch(org,'project_member',old_id);
 truncate pg_temp.inspection_epoch_probe;
 update pg_temp.project_execution_members set id=new_id,organization_id=other_org,project_id=other_project,user_id=new_user;
 perform pg_temp.inspection_identity_assert(
  pg_temp.inspection_epoch_seen(org,project,'project_member',old_id) and pg_temp.inspection_epoch_seen(org,null,'inspector',old_user)
  and pg_temp.inspection_epoch_seen(other_org,other_project,'project_member',new_id) and pg_temp.inspection_epoch_seen(other_org,null,'inspector',new_user),
  'organization project record and user moves invalidate both old and new identities');
 perform pg_temp.inspection_identity_assert(private.operation_inspection_epoch(org,'project_member',old_id) is distinct from original_epoch,
  'moving an identity invalidates its previous saved epoch');
 truncate pg_temp.inspection_epoch_probe;
 update pg_temp.project_execution_members set name='Changed payload only';
 perform pg_temp.inspection_identity_assert((select count(*)=2 from pg_temp.inspection_epoch_probe)
  and pg_temp.inspection_epoch_seen(other_org,other_project,'project_member',new_id) and pg_temp.inspection_epoch_seen(other_org,null,'inspector',new_user),
  'same-identity payload updates invalidate each member dependency once');
 truncate pg_temp.inspection_epoch_probe;
 delete from pg_temp.project_execution_members;
 perform pg_temp.inspection_identity_assert(
  pg_temp.inspection_epoch_seen(other_org,other_project,'project_member',new_id) and pg_temp.inspection_epoch_seen(other_org,null,'inspector',new_user),
  'delete retains the old member scope and inspector identity');

 insert into pg_temp.membership_roles values(org,old_membership);
 truncate pg_temp.inspection_epoch_probe;
 update pg_temp.membership_roles set organization_id=other_org,membership_id=new_membership;
 perform pg_temp.inspection_identity_assert(
  pg_temp.inspection_epoch_seen(org,null,'actor',old_user) and pg_temp.inspection_epoch_seen(org,null,'inspector',old_user)
  and pg_temp.inspection_epoch_seen(other_org,null,'actor',new_user) and pg_temp.inspection_epoch_seen(other_org,null,'inspector',new_user),
  'membership reference moves invalidate both original and replacement actor authority');

 insert into pg_temp.project_inspections values(old_id,org,project,parent_a);
 truncate pg_temp.inspection_epoch_probe;
 update pg_temp.project_inspections set predecessor_id=parent_b;
 perform pg_temp.inspection_identity_assert(
  pg_temp.inspection_epoch_seen(org,project,'record',old_id) and pg_temp.inspection_epoch_seen(org,project,'leaf',parent_a)
  and pg_temp.inspection_epoch_seen(org,project,'leaf',parent_b),
  'predecessor changes retain both old and new latest-leaf invalidations');
 truncate pg_temp.inspection_epoch_probe;
 delete from pg_temp.project_inspections;
 perform pg_temp.inspection_identity_assert(
  pg_temp.inspection_epoch_seen(org,project,'record',old_id) and pg_temp.inspection_epoch_seen(org,project,'leaf',parent_b),
  'record deletion invalidates its original record and current predecessor leaf');
end$identities$;

-- The administration collector also observes template payloads, while profile
-- and organization dependencies use the row id instead of organization_id.
create temporary table inspection_admin_epoch_probe(
 organization_id uuid,action text,generation uuid
) on commit drop;
create function pg_temp.inspection_admin_epoch_probe() returns trigger language plpgsql as $$begin
 insert into pg_temp.inspection_admin_epoch_probe values(new.organization_id,new.action,new.generation);
 return new;
end$$;
create trigger inspection_admin_epoch_probe after insert or update on private.operation_admin_epochs
 for each row execute function pg_temp.inspection_admin_epoch_probe();
create temporary table inspection_templates(id uuid,organization_id uuid,name text) on commit drop;
create temporary table organizations(id uuid,name text) on commit drop;
create temporary table profiles(id uuid,full_name text) on commit drop;
create trigger inspection_admin_probe after insert or update or delete on pg_temp.inspection_templates
 for each row execute function private.operation_admin_changed();
create trigger inspection_admin_probe after insert or update or delete on pg_temp.organizations
 for each row execute function private.operation_admin_changed();
create trigger inspection_admin_probe after insert or update or delete on pg_temp.profiles
 for each row execute function private.operation_admin_changed();

do $admin_identities$
declare org uuid='dddddddd-dddd-4ddd-8ddd-dddddddddddd';other_org uuid=gen_random_uuid();
 old_id uuid=gen_random_uuid();new_id uuid=gen_random_uuid();original_epoch uuid;
 old_user uuid='11111111-1111-4111-8111-111111111111';new_user uuid='22222222-2222-4222-8222-222222222222';
 expected_orgs uuid[];
begin
 insert into public.organizations(id,name,slug,default_currency,country_code,created_by)
  values(other_org,'Administration identity fixture','inspection-admin-identities-'||other_org::text,'INR','IN',old_user);
 insert into public.organization_memberships(organization_id,user_id,status) values(other_org,old_user,'active');

 truncate pg_temp.inspection_admin_epoch_probe;
 insert into pg_temp.inspection_templates values(old_id,org,'Historical administration template');
 perform pg_temp.inspection_identity_assert((select count(*)=1 and bool_and(organization_id=org and action='save_inspection_templates') from pg_temp.inspection_admin_epoch_probe),
  'administration template insert retains the original organization and affected action');
 truncate pg_temp.inspection_admin_epoch_probe;
 update pg_temp.inspection_templates set id=new_id,organization_id=other_org;
 perform pg_temp.inspection_identity_assert((select count(*)=2 and count(distinct organization_id)=2 and bool_and(organization_id in (org,other_org) and action='save_inspection_templates') from pg_temp.inspection_admin_epoch_probe),
  'administration record and organization moves invalidate both original and replacement scopes');
 select generation into original_epoch from private.operation_admin_epochs where organization_id=other_org and action='save_inspection_templates';
 truncate pg_temp.inspection_admin_epoch_probe;
 update pg_temp.inspection_templates set name=repeat(' ',450000)||'Historical administration template';
 perform pg_temp.inspection_identity_assert((select count(*)=1 and bool_and(organization_id=other_org and action='save_inspection_templates' and generation<>original_epoch) from pg_temp.inspection_admin_epoch_probe),
  'administration padded payload edits retain one new epoch without comparing historical text');
 truncate pg_temp.inspection_admin_epoch_probe;
 delete from pg_temp.inspection_templates;
 perform pg_temp.inspection_identity_assert((select count(*)=1 and bool_and(organization_id=other_org and action='save_inspection_templates') from pg_temp.inspection_admin_epoch_probe),
  'administration deletion invalidates the old organization');

 insert into pg_temp.organizations values(org,'Original organization payload');
 truncate pg_temp.inspection_admin_epoch_probe;
 update pg_temp.organizations set id=other_org;
 perform pg_temp.inspection_identity_assert((select count(*)=10 and count(distinct organization_id)=2 and count(distinct action)=5 and bool_and(organization_id in (org,other_org)) from pg_temp.inspection_admin_epoch_probe),
  'administration organization identities preserve both sets of five authority actions');

 insert into pg_temp.profiles values(old_user,'Original profile label');
 select array_agg(distinct organization_id) into expected_orgs from public.organization_memberships where user_id in (old_user,new_user);
 truncate pg_temp.inspection_admin_epoch_probe;
 update pg_temp.profiles set id=new_user,full_name='Replacement profile label';
 perform pg_temp.inspection_identity_assert((select count(*)=cardinality(expected_orgs)*5 and count(distinct action)=5
   and count(distinct organization_id)=cardinality(expected_orgs) and bool_and(organization_id=any(expected_orgs)) from pg_temp.inspection_admin_epoch_probe),
  'administration profile moves retain both users membership-derived organization scopes');
 select array_agg(distinct organization_id) into expected_orgs from public.organization_memberships where user_id=new_user;
 truncate pg_temp.inspection_admin_epoch_probe;
 update pg_temp.profiles set full_name='Changed profile payload only';
 perform pg_temp.inspection_identity_assert((select count(*)=cardinality(expected_orgs)*5 and count(distinct action)=5
   and count(distinct organization_id)=cardinality(expected_orgs) and bool_and(organization_id=any(expected_orgs)) from pg_temp.inspection_admin_epoch_probe),
  'administration profile payload edits invalidate every current membership scope once');
end$admin_identities$;
rollback;
