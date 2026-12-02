-- Keep the original migration immutable. Apply the company industry context
-- as a forward migration so both fresh and existing databases receive it.
begin;
create or replace function public.organization_context(p_organization_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if not private.is_member(p_organization_id) then raise exception 'Forbidden' using errcode='42501'; end if;
 select jsonb_build_object('userId',m.user_id,'organizationId',m.organization_id,'membershipId',m.id,'membershipStatus',m.status,
 'roles',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'branchId',coalesce(m.branch_id,mr.branch_id)))
 from public.membership_roles mr join public.roles r on r.id=mr.role_id where mr.membership_id=m.id
 and (m.branch_id is null or mr.branch_id is null or mr.branch_id=m.branch_id)
 and (coalesce(m.branch_id,mr.branch_id) is null or exists(select 1 from public.branches b where b.id=coalesce(m.branch_id,mr.branch_id) and b.organization_id=m.organization_id and b.status='active'))),'[]'::jsonb),
 'grants',coalesce((select jsonb_agg(g) from (select distinct jsonb_build_object('permission',p.key,'scope',case when coalesce(m.branch_id,mr.branch_id) is null then jsonb_build_object('kind','organization') else jsonb_build_object('kind','branch','branchId',coalesce(m.branch_id,mr.branch_id)) end) g
 from public.membership_roles mr join public.role_permissions rp on rp.role_id=mr.role_id join public.permissions p on p.id=rp.permission_id
 where mr.membership_id=m.id and p.scope='organization'
 and (m.branch_id is null or mr.branch_id is null or mr.branch_id=m.branch_id)
 and (coalesce(m.branch_id,mr.branch_id) is null or exists(select 1 from public.branches b where b.id=coalesce(m.branch_id,mr.branch_id) and b.organization_id=m.organization_id and b.status='active'))) grants),'[]'::jsonb),
 'entitlements',coalesce((select jsonb_agg(key order by key) from public.modules where private.entitled(m.organization_id,key)),'[]'::jsonb),
 'industryKeys',coalesce((select jsonb_agg(i.key order by i.key) from public.organization_industries oi join public.industries i on i.id=oi.industry_id where oi.organization_id=m.organization_id and i.status='active'),'[]'::jsonb)) into result
 from public.organization_memberships m where m.user_id=auth.uid() and m.organization_id=p_organization_id and m.status='active';
 return result;
end $$;
commit;
