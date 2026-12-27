begin;

-- Independent, empty-by-default review for report commands/recovery. The
-- existing exact-project read enrollment remains a separate prerequisite.
create table private.universal_staging_project_site_report_scopes (
 organization_id uuid not null,
 project_id uuid not null,
 generation uuid not null default gen_random_uuid(),
 enabled boolean not null default false,
 commands_enabled boolean not null default false,
 reviewed_until timestamptz not null check(isfinite(reviewed_until)),
 lease_seconds integer not null check(lease_seconds between 1 and 300),
 primary key(organization_id,project_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade
);
alter table private.universal_staging_project_site_report_scopes enable row level security;
alter table private.universal_staging_project_site_report_scopes force row level security;
revoke all on private.universal_staging_project_site_report_scopes from public,anon,authenticated;
create policy deny_client on private.universal_staging_project_site_report_scopes
 as restrictive for all to public using(false) with check(false);

create function private.universal_project_site_report_enrollment_changed()
returns trigger language plpgsql set search_path='' as $$
begin
 new.generation:=gen_random_uuid();
 return new;
end
$$;
create trigger universal_project_site_report_enrollment_changed
 before insert or update on private.universal_staging_project_site_report_scopes
 for each row execute function private.universal_project_site_report_enrollment_changed();

create function private.universal_project_site_report_authority(p_org uuid,p_project uuid,p_purpose text,p_snapshot boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 parent jsonb; read_authority jsonb; config private.universal_staging_project_site_report_scopes;
 observed timestamptz; expires timestamptz; policy_expires timestamptz;
 report jsonb; report_target jsonb:='null'::jsonb; policy jsonb:='null'::jsonb;
 scope jsonb; target jsonb; enrollment jsonb; capabilities jsonb; child_fingerprint text; result jsonb;
begin
 if p_purpose is null or p_purpose not in ('command','receipt-recovery') then
  raise exception 'Invalid project report purpose' using errcode='22023';
 end if;
 -- This observes only the existing read parent. Its gate child, gate submit
 -- flag and gate command enrollment never become report permissions.
 parent:=private.universal_project_gate_authority(p_org,p_project,'receipt-recovery',p_snapshot);
 read_authority:=parent#>'{authority,readAuthority}';
 observed:=(read_authority->>'observedAt')::timestamptz;
 select * into config from private.universal_staging_project_site_report_scopes
  where organization_id=p_org and project_id=p_project and enabled
   and (p_purpose='receipt-recovery' or commands_enabled) and reviewed_until>observed;
 if not found then raise exception 'Project report staging scope unavailable' using errcode='42501';end if;
 expires:=least((read_authority->>'expiresAt')::timestamptz,
  observed+make_interval(secs=>config.lease_seconds),config.reviewed_until);
 if p_purpose='command' then
  report:=public.project_site_report_context(p_org,p_project);
  if report->>'complete' is distinct from 'true' or report->>'can_submit' is distinct from 'true'
   or jsonb_typeof(report->'target') is distinct from 'object'
   or jsonb_typeof(report->'policy') is distinct from 'object'
   or read_authority#>>'{target,siteStage}' is distinct from 'execution' then
   raise exception 'Current project report command unavailable' using errcode='42501';
  end if;
  report_target:=report->'target';
  policy:=report->'policy';
  -- Match PostgreSQL current_date, including its session time zone. A client
  -- never extends a saved date window through the next database midnight.
  policy_expires:=(current_date+1)::timestamptz;
  expires:=least(expires,policy_expires);
 end if;
 if not isfinite(expires) or expires<=observed or expires<=clock_timestamp() then
  raise exception 'Project report authority has expired' using errcode='42501';
 end if;
 scope:=read_authority->'scope';
 target:=read_authority->'target';
 enrollment:=jsonb_build_object('generation',config.generation,
  'reviewedUntil',to_char(config.reviewed_until at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'leaseSeconds',config.lease_seconds);
 capabilities:=jsonb_build_array(jsonb_build_object('domain','project','operation','site_report',
  'scope',jsonb_build_object('kind','project','projectId',p_project,'branchId',target->'branchId'),
  'actions',case when p_purpose='command' then jsonb_build_array('draft:read','draft:write','command:create')
   else jsonb_build_array('receipt:read') end)
  ||case when p_purpose='command' then jsonb_build_object('fields',jsonb_build_array(
   'report_date','worker_count','completed_work','tomorrow_plan','tomorrow_workers','blockers','checks_done','checks_required'))
   else '{}'::jsonb end);
 child_fingerprint:=encode(sha256(convert_to(jsonb_build_object(
  'issuer','business-os/universal-project-site-report-admission-v1','scope',scope,
  'readFingerprint',read_authority->'fingerprint','purpose',p_purpose,'target',target,
  'enrollment',enrollment,'capabilities',capabilities,'reportTarget',report_target,'policy',policy,
  'policyExpiresAt',policy_expires)::text,'UTF8')),'hex');
 result:=jsonb_build_object('version',1,'scope',scope,'purpose',p_purpose,'authority',jsonb_build_object(
  'issuer','business-os/universal-project-site-report-admission-v1','scope',scope,'fingerprint',child_fingerprint,
  'readAuthority',read_authority,'target',target,'enrollment',enrollment,
  'access',jsonb_build_object('read',true,'submit',p_purpose='command'),
  'reportTarget',report_target,'policy',policy,
  'policyExpiresAt',case when policy_expires is null then null
   else to_char(policy_expires at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
  'observedAt',read_authority->'observedAt',
  'expiresAt',to_char(expires at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'capabilities',capabilities));
 if octet_length(result::text)>262144 then raise exception 'Project report admission exceeds its bound' using errcode='54000';end if;
 return result;
end
$$;

create function public.universal_project_site_report_admission(p_org uuid,p_project uuid,p_purpose text)
returns jsonb language sql stable security definer set search_path='' as $$
 select private.universal_project_site_report_authority(p_org,p_project,p_purpose,true)
$$;

create function private.universal_project_site_report_expected(observation jsonb,p_expected jsonb,p_origin uuid)
returns void language plpgsql immutable set search_path='' as $$
declare current_expected jsonb;
begin
 if p_expected is null or jsonb_typeof(p_expected)<>'object' or octet_length(p_expected::text)>2048 or p_origin is null then
  raise exception 'Invalid project report correlation' using errcode='22023';
 end if;
 current_expected:=jsonb_build_object('purpose',observation->'purpose',
  'readFingerprint',observation#>'{authority,readAuthority,fingerprint}',
  'authorityFingerprint',observation#>'{authority,fingerprint}',
  'authorizationEpoch',observation#>'{authority,readAuthority,epochs,authorization}',
  'enrollmentGeneration',observation#>'{authority,enrollment,generation}',
  'projectIncarnation',observation#>'{authority,target,projectIncarnation}');
 if p_expected is distinct from current_expected or p_origin::text is distinct from observation#>>'{authority,target,projectIncarnation}' then
  raise exception 'Project report admission changed' using errcode='40001';
 end if;
end
$$;

create function public.universal_project_site_report_commit_v2(p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid,p_origin uuid,p_expected jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare observation jsonb; receipt jsonb;
begin
 perform private.project_daily_report_scope(p_org,p_project);
 -- Preserve the existing project-before-receipt lock order. Recheck the exact
 -- current report enrollment/role/source/date boundary after all waits.
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found then raise exception 'Project report unavailable' using errcode='42501';end if;
 observation:=private.universal_project_site_report_authority(p_org,p_project,'command',false);
 perform private.universal_project_site_report_expected(observation,p_expected,p_origin);
 receipt:=public.project_site_report_commit(p_org,p_project,p_target,p_values,p_submission);
 observation:=private.universal_project_site_report_authority(p_org,p_project,'command',false);
 perform private.universal_project_site_report_expected(observation,p_expected,p_origin);
 return receipt;
end
$$;
create function public.universal_project_site_report_receipt_v2(p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid,p_origin uuid,p_expected jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare observation jsonb; receipt jsonb;
begin
 observation:=private.universal_project_site_report_authority(p_org,p_project,'receipt-recovery',false);
 perform private.universal_project_site_report_expected(observation,p_expected,p_origin);
 -- The original source and date belong to the immutable submission. Current
 -- project read authority is required; current report-submit permission is not.
 receipt:=public.project_site_report_receipt_read(p_org,p_project,p_target,p_values,p_submission);
 if (observation#>>'{authority,expiresAt}')::timestamptz<=clock_timestamp() then
  raise exception 'Project report authority has expired' using errcode='42501';
 end if;
 return receipt;
end
$$;

revoke all on function private.universal_project_site_report_enrollment_changed(),
 private.universal_project_site_report_authority(uuid,uuid,text,boolean),
 private.universal_project_site_report_expected(jsonb,jsonb,uuid) from public,anon,authenticated;
revoke all on function public.universal_project_site_report_admission(uuid,uuid,text),
 public.universal_project_site_report_commit_v2(uuid,uuid,jsonb,jsonb,uuid,uuid,jsonb),
 public.universal_project_site_report_receipt_v2(uuid,uuid,jsonb,jsonb,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.universal_project_site_report_admission(uuid,uuid,text),
 public.universal_project_site_report_commit_v2(uuid,uuid,jsonb,jsonb,uuid,uuid,jsonb),
 public.universal_project_site_report_receipt_v2(uuid,uuid,jsonb,jsonb,uuid,uuid,jsonb) to authenticated;

do $reset_inventory$
declare entries text;
begin
 select string_agg(pg_catalog.quote_literal(pg_catalog.format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord)
 into entries from unnest(private.test_reset_targets()||'private.universal_staging_project_site_report_scopes'::regclass)
 with ordinality as t(target,ord)
 join pg_catalog.pg_class c on c.oid=t.target join pg_catalog.pg_namespace n on n.oid=c.relnamespace;
 execute format($definition$create or replace function private.test_reset_targets()
 returns regclass[] language sql stable set search_path=''
 as $function$ select array[%s]::regclass[] $function$$definition$,entries);
end
$reset_inventory$;
comment on function public.universal_project_site_report_admission(uuid,uuid,text) is
 'Finite report-only command or receipt child of the existing exact project read authority. Independent empty-by-default review; never borrows gate-submit. No persistent offline grant.';
comment on function public.universal_project_site_report_receipt_v2(uuid,uuid,jsonb,jsonb,uuid,uuid,jsonb) is
 'Read-only exact original recovery under current project read authority and report enrollment. No current report date/generation/submit requirement, no writer or automatic replay.';
commit;
