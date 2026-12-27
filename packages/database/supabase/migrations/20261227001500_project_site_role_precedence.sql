-- Keep restricted construction assignments ahead of the unscoped organization
-- manager fallback. Existing site access and explicit role grants are unchanged.
begin;

create function private.site_manager_fallback(org uuid, project uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select private.site_role(org, project) is null
    and private.has_permission(org, 'project.manage')
    and (
      not exists (
        select 1 from private.construction_project_roles r
        where r.organization_id = org and r.project_id = project
          and r.user_id = (select auth.uid()) and r.active
      )
      or exists (
        select 1 from private.construction_project_roles r
        where r.organization_id = org and r.project_id = project
          and r.user_id = (select auth.uid()) and r.active
          and r.role in ('project_director', 'project_manager')
      )
    );
$function$;

revoke all on function private.site_manager_fallback(uuid, uuid)
  from public, anon, authenticated;

create or replace function private.site_is_manager(org uuid, project uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select coalesce(private.site_access(org, project) and (
    private.site_all_rounder(org)
    or private.site_role(org, project) = 'manager'
    or private.site_manager_fallback(org, project)
  ), false);
$function$;

create or replace function private.site_allowed(org uuid, project uuid, roles text[])
returns boolean language sql stable security definer set search_path = '' as $function$
  select coalesce(private.site_access(org, project) and (
    private.site_all_rounder(org)
    or private.site_manager_fallback(org, project)
    or private.site_role(org, project) = any(roles)
    or exists (
      select 1 from private.construction_project_roles r
      where r.organization_id = org and r.project_id = project
        and r.user_id = (select auth.uid()) and r.active
        and r.role = any(roles)
        and r.role in ('quality_inspector', 'structural_engineer')
    )
  ), false);
$function$;

comment on function private.site_manager_fallback(uuid, uuid) is
  'Existing project.manage fallback only: no active construction assignment, or an explicit active construction manager/director. Does not grant site access or unmapped role-specific actions.';
commit;
