\set ON_ERROR_STOP on
begin;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
create function pg_temp.feed_org() returns uuid language sql as $$select 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid$$;
create function pg_temp.feed_project() returns uuid language sql as $$select id from public.projects where organization_id=pg_temp.feed_org() and code='demo-3bhk'$$;
create function pg_temp.feed_context() returns jsonb language sql as $$select public.mobile_project_workspace_feed_context(pg_temp.feed_org(),pg_temp.feed_project())$$;
create function pg_temp.feed_assert(ok boolean,label text) returns void language plpgsql as $$begin
 if ok is distinct from true then raise exception 'FAILED: %',label;end if;raise notice 'PASS: %',label;end$$;
create function pg_temp.feed_fail(command text,code text,label text) returns void language plpgsql as $$begin
 begin execute command;exception when others then
  if sqlstate=code then raise notice 'PASS: %',label;return;end if;
  raise exception 'FAILED: % expected %, got % %',label,code,sqlstate,sqlerrm;
 end;raise exception 'FAILED: % did not reject',label;end$$;
create function pg_temp.feed_snapshot() returns jsonb language sql as $$select jsonb_build_object(
 'heads',(select jsonb_agg(to_jsonb(x) order by organization_id,project_id) from private.mobile_project_feed_heads x),
 'scopes',(select jsonb_agg(to_jsonb(x) order by scope_key) from private.mobile_project_feed_scopes x),
 'events',(select count(*) from private.mobile_project_feed_events),
 'pending',(select count(*) from private.mobile_project_feed_pending),
 'reports',(select count(*) from private.site_reports),'stages',(select count(*) from private.construction_stage_execution))$$;
select set_config('test.feed_before',pg_temp.feed_snapshot()::text,true);
select set_config('test.feed_context',pg_temp.feed_context()::text,true);
select pg_temp.feed_assert(pg_temp.feed_context()->'complete'='true' and pg_temp.feed_context()->'readable'='true'
 and pg_temp.feed_context()->>'actor_id'='11111111-1111-4111-8111-111111111111',
 'feed context proves current actor organization and exact project read authority');
select pg_temp.feed_assert((select provolatile='s' from pg_proc where oid='public.mobile_project_workspace_feed_context(uuid,uuid)'::regprocedure),
 'feed context is a stable read-only RPC');
select pg_temp.feed_assert(pg_temp.feed_context()=current_setting('test.feed_context')::jsonb and pg_temp.feed_snapshot()=current_setting('test.feed_before')::jsonb,
 'repeated context reads never create source rows events or editing grants');
select pg_temp.feed_assert((pg_temp.feed_context()->>'expires_at')::timestamptz>now()
 and (pg_temp.feed_context()->>'expires_at')::timestamptz<=((current_date+1)::timestamp at time zone current_setting('TimeZone')),
 'projection expiry includes the database daily-report policy midnight');
select pg_temp.feed_assert((pg_temp.feed_context()->>'expires_at')::timestamptz<=
 (((now() at time zone private.project_zone(pg_temp.feed_org()))::date+1)::timestamp at time zone private.project_zone(pg_temp.feed_org())),
 'projection expiry independently includes the project curing timezone midnight');

-- The pending journal must coalesce its physical work, not merely its public
-- revisions: redundant updates used to queue thousands of deferred row flushes.
savepoint pending_work;
create temporary sequence feed_pending_mutations;
create function pg_temp.feed_pending_mutation() returns trigger language plpgsql as $$begin
 perform nextval('pg_temp.feed_pending_mutations');return new;
end$$;
create trigger feed_pending_mutation after insert or update on private.mobile_project_feed_pending
 for each row execute function pg_temp.feed_pending_mutation();
do $$declare scope text='project:'||pg_temp.feed_org()::text||':'||pg_temp.feed_project()::text;begin
 for i in 1..3000 loop perform private.mobile_project_feed_enqueue(scope,pg_temp.feed_org(),pg_temp.feed_project());end loop;
 perform private.mobile_project_feed_enqueue(scope,pg_temp.feed_org(),pg_temp.feed_project(),true);
 for i in 1..3000 loop
  perform private.mobile_project_feed_enqueue(scope,pg_temp.feed_org(),pg_temp.feed_project(),i%2=0);
 end loop;
end$$;
select pg_temp.feed_assert((select last_value from pg_temp.feed_pending_mutations)=2
 and (select count(*)=1 and bool_and(created_source) from private.mobile_project_feed_pending where transaction_id=pg_current_xact_id()),
 '6001 same-scope changes produce only the initial pending row and one creation promotion');
set constraints all immediate;
select pg_temp.feed_assert(pg_temp.feed_context()->>'revision'='1'
 and pg_temp.feed_context()->>'source'<>current_setting('test.feed_context')::jsonb->>'source'
 and not exists(select 1 from private.mobile_project_feed_pending where transaction_id=pg_current_xact_id()),
 'coalescing retains a later creation marker and flushes exactly one new project source');
select set_config('test.feed_promoted',pg_temp.feed_context()::text,true);
select private.mobile_project_feed_enqueue('project:'||pg_temp.feed_org()::text||':'||pg_temp.feed_project()::text,pg_temp.feed_org(),pg_temp.feed_project());
select pg_temp.feed_assert(pg_temp.feed_context()->>'revision'='2'
 and pg_temp.feed_context()->>'source'=current_setting('test.feed_promoted')::jsonb->>'source'
 and not exists(select 1 from private.mobile_project_feed_pending where transaction_id=pg_current_xact_id()),
 'a subsequent write after immediate constraints still flushes a new revision on the same source');
rollback to pending_work;
select pg_temp.feed_assert(pg_temp.feed_snapshot()=current_setting('test.feed_before')::jsonb,
 'large coalesced pending work rolls back every source marker event and revision');

savepoint own_write;
insert into private.site_events(organization_id,project_id,actor_id,action)
 values(pg_temp.feed_org(),pg_temp.feed_project(),auth.uid(),'synthetic.feed.one'),
 (pg_temp.feed_org(),pg_temp.feed_project(),auth.uid(),'synthetic.feed.two');
select pg_temp.feed_assert(pg_temp.feed_context()->'complete'='false',
 'a read of its own uncommitted business writes cannot earn a checkpoint');
set constraints all immediate;
select pg_temp.feed_assert((pg_temp.feed_context()->>'revision')::bigint=(current_setting('test.feed_context')::jsonb->>'revision')::bigint+1,
 'many writes in one transaction coalesce to one committed project revision');
select pg_temp.feed_assert(pg_temp.feed_context()->>'tenant'=current_setting('test.feed_context')::jsonb->>'tenant'
 and pg_temp.feed_context()->>'global'=current_setting('test.feed_context')::jsonb->>'global',
 'local project activity does not invalidate unrelated tenant or catalog records');
rollback to own_write;
select pg_temp.feed_assert(pg_temp.feed_snapshot()=current_setting('test.feed_before')::jsonb,
 'rolled-back business writes leave no cursor event source or revision gap');

savepoint missing_metadata;
delete from private.mobile_project_feed_heads where organization_id=pg_temp.feed_org() and project_id=pg_temp.feed_project();
select pg_temp.feed_assert(pg_temp.feed_context()->'complete'='false' and not exists(select 1 from private.mobile_project_feed_heads where project_id=pg_temp.feed_project()),
 'missing feed metadata is incomplete and a context read never repairs it');
rollback to missing_metadata;
savepoint removed;
update public.projects set removed_from_workspace=true where id=pg_temp.feed_project();
select pg_temp.feed_assert(pg_temp.feed_context()->'readable'='false' and pg_temp.feed_context()->'source'='null'
 and pg_temp.feed_context()->'expires_at'='null',
 'current removal retires the project without extending a grant');
rollback to removed;

savepoint reader;
select set_config('request.jwt.claim.sub','77777777-7777-4777-8777-777777777777',true);
select pg_temp.feed_assert(pg_temp.feed_context()->'readable'='true',
 'a current assigned watchman can read a project feed without a manager write grant');
select pg_temp.feed_fail($q$select public.project_stage_guidance_read(pg_temp.feed_org(),pg_temp.feed_project())$q$,'42501',
 'watchman stage guidance is an explicit canonical denied panel');
select pg_temp.feed_fail($q$select public.project_stage_checklist_read(pg_temp.feed_org(),pg_temp.feed_project())$q$,'42501',
 'watchman checklist absence is not an authoritative empty register');
update private.site_team set active=false where project_id=pg_temp.feed_project() and user_id=auth.uid();
select pg_temp.feed_assert(pg_temp.feed_context()->'readable'='false',
 'current project assignment revocation is enforced without trusting an old cursor');
rollback to reader;

savepoint finite_grant;
insert into public.organization_entitlements(organization_id,module_id,enabled,source,valid_from,valid_until)
 select pg_temp.feed_org(),id,true,'manual',now()-interval '1 day',now()+interval '1 hour' from public.modules where key='projects'
 on conflict(organization_id,module_id,source) do update set enabled=true,valid_from=excluded.valid_from,valid_until=excluded.valid_until;
set constraints all immediate;
select pg_temp.feed_assert((pg_temp.feed_context()->>'grant_expires_at')::timestamptz=now()+interval '1 hour'
 and (pg_temp.feed_context()->>'expires_at')::timestamptz<=now()+interval '1 hour',
 'future entitlement boundaries constrain both projection reuse and offline authority');
rollback to finite_grant;

savepoint rollover;
update private.mobile_project_feed_heads set revision=9223372036854775807 where organization_id=pg_temp.feed_org() and project_id=pg_temp.feed_project();
insert into private.site_events(organization_id,project_id,actor_id,action) values(pg_temp.feed_org(),pg_temp.feed_project(),auth.uid(),'synthetic.feed.rollover');
set constraints all immediate;
select pg_temp.feed_assert(pg_temp.feed_context()->>'revision'='1'
 and pg_temp.feed_context()->>'source'<>current_setting('test.feed_context')::jsonb->>'source',
 'revision exhaustion rotates the durable source instead of wrapping an old cursor');
rollback to rollover;

savepoint denial;
set local role authenticated;
select pg_temp.feed_fail($q$select * from private.mobile_project_feed_heads$q$,'42501','authenticated clients cannot enumerate private source heads');
select pg_temp.feed_fail($q$select private.mobile_project_feed_enqueue('global')$q$,'42501','authenticated clients cannot fabricate feed invalidations');
select set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
select pg_temp.feed_fail($q$select pg_temp.feed_context()$q$,'42501','foreign actors cannot read the tenant cursor or projection deadlines');
rollback to denial;
select pg_temp.feed_assert(pg_temp.feed_snapshot()=current_setting('test.feed_before')::jsonb,
 'read authority clock and rollback checks preserve every canonical business record');
rollback;
