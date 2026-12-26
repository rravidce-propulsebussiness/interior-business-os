-- Runs in execution.sql's disposable transaction, after its existing assertions.
-- The final rollback also restores every temporary role/capability change below.
reset role;
create function pg_temp.task_note_denied(statement text,expected_state text,label text)
returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate=expected_state then
      raise notice 'PASS: %',label;
      return;
    end if;
    raise exception 'FAIL: % (unexpected %: %)',label,sqlstate,sqlerrm;
  end;
  raise exception 'FAIL: % (operation was allowed)',label;
end;
$$;

-- Locate the existing fixture contract before changing to the caller role:
-- execution.sql deliberately leaves Billing disabled, which remains unchanged.
select c.id as task_note_contract from public.contracts c
join public.quotation_revisions r on r.id=c.revision_id
join public.quotations q on q.id=r.quotation_id
where c.organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  and q.quotation_number='EXECUTION-TEST' \gset
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
set local role authenticated;
select public.operations_plan('dddddddd-dddd-4ddd-8ddd-dddddddddddd','create',
  jsonb_build_object('contract_id',:'task_note_contract')) as task_note_plan \gset
select project_id as task_note_project from public.execution_plans
where id=:'task_note_plan' \gset
select public.operations_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd','project_tasks',
  jsonb_build_object('project_id',:'task_note_project','plan_id',:'task_note_plan',
    'title','Exact task-note target','description','Private full task description'))
  as task_note_task \gset
select public.save_role('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  '{"key":"task_note_only_test","name":"Task note only test","permissions":["task.view","task.manage"]}'::jsonb)
  as task_note_role \gset

reset role;
-- An explicit project member with exactly two task grants, never execution.view.
delete from public.membership_roles
where membership_id in (
  select id from public.organization_memberships
  where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    and user_id='22222222-2222-4222-8222-222222222222'
);
insert into public.membership_roles(organization_id,membership_id,role_id)
select organization_id,id,:'task_note_role' from public.organization_memberships
where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  and user_id='22222222-2222-4222-8222-222222222222';
update public.projects set assigned_user_id=null where id=:'task_note_project';
delete from public.project_execution_members
where project_id=:'task_note_project' and user_id='22222222-2222-4222-8222-222222222222';
set local request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
set local role authenticated;
select pg_temp.task_note_denied(format(
  'select public.operations_task_note_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task'),
  '42501','task-note unassigned same-company actor cannot read the target');
reset role;
insert into public.project_execution_members(organization_id,project_id,user_id)
values('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_project',
  '22222222-2222-4222-8222-222222222222');
set local role authenticated;

select pg_temp.execution_assert(
  private.has_permission('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task.view')
  and private.has_permission('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task.manage')
  and not private.has_permission('dddddddd-dddd-4ddd-8ddd-dddddddddddd','execution.view')
  and not exists(select 1 from public.execution_plans),
  'task-only reader has no plan-view permission');
select pg_temp.task_note_denied(
  'select public.operations_search(''dddddddd-dddd-4ddd-8ddd-dddddddddddd'',''execution_plans'')',
  '42501','task-only reader cannot use a broader plan search');
select pg_temp.execution_assert(
  public.operations_task_note_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task')=
    jsonb_build_object('id',:'task_note_task','organization_id','dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      'project_id',:'task_note_project','plan_id',:'task_note_plan','version',1,
      'status','todo','title','Exact task-note target','can_submit',true),
  'task-note projection is exact and omits broader plan data');
select pg_temp.execution_assert(
  (public.operations_task_note_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task')->>'version')::integer=1
  and (select version=1 from public.project_tasks where id=:'task_note_task'),
  'task-note repeated reads do not advance the task');
select pg_temp.task_note_denied(format(
  'select public.operations_task_note_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',gen_random_uuid()),
  '42501','task-note unavailable target is denied');
select pg_temp.task_note_denied(format(
  'select public.operations_task_note_read(null,%L)',:'task_note_task'),
  '42501','task-note missing organization is denied');
select pg_temp.task_note_denied(
  'select public.operations_task_note_read(''dddddddd-dddd-4ddd-8ddd-dddddddddddd'',null)',
  '42501','task-note missing target is denied');

select public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','note',
  jsonb_build_object('id',:'task_note_task','version',1,'note',' Retained exact site note '))
  as task_note_receipt \gset
select pg_temp.execution_assert(:'task_note_receipt'=:'task_note_task'
  and (select version=2 and status='todo' and completion_percentage='0'
    from public.project_tasks where id=:'task_note_task'),
  'task-note receipt returns the exact target and increments once');
select pg_temp.task_note_denied(format(
  'select public.operations_task(%L,''note'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_note_task','version',1,'note',' Retained exact site note ')),
  '40001','task-note stale source version cannot replay');
select pg_temp.task_note_denied(format(
  'select public.operations_task(%L,''note'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_note_task','version',2,'note','   ')),
  '22023','task-note empty submission is refused');
select pg_temp.task_note_denied(format(
  'select public.operations_task(%L,''note'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_note_task','version',2,'note',repeat('x',10001))),
  '22023','task-note oversized submission is refused');
reset role;
select pg_temp.execution_assert(
  (select version=2 from public.project_tasks where id=:'task_note_task')
  and (select count(*)=1 from public.project_execution_events
    where entity='project_tasks' and entity_id=:'task_note_task' and action='execution.site_note')
  and exists(select 1 from public.project_execution_events
    where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
      and project_id=:'task_note_project' and entity='project_tasks'
      and entity_id=:'task_note_task' and action='execution.site_note'
      and created_by='22222222-2222-4222-8222-222222222222'
      and note=' Retained exact site note '),
  'task-note replay preserves the committed event and version');
set local role authenticated;

savepoint task_note_manage;
reset role;
delete from public.role_permissions where role_id=:'task_note_role'
  and permission_id=(select id from public.permissions where key='task.manage');
set local role authenticated;
select pg_temp.execution_assert(
  public.operations_task_note_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task')->'can_submit'='false'::jsonb,
  'task-note view-only grant cannot submit');
select pg_temp.task_note_denied(format(
  'select public.operations_task(%L,''note'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',jsonb_build_object('id',:'task_note_task','version',2,'note','Revoked manage')),
  '42501','task-note current manage revocation blocks the canonical command');
rollback to savepoint task_note_manage;
release savepoint task_note_manage;

savepoint task_note_view;
reset role;
delete from public.role_permissions where role_id=:'task_note_role'
  and permission_id=(select id from public.permissions where key='task.view');
set local role authenticated;
select pg_temp.task_note_denied(format(
  'select public.operations_task_note_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task'),
  '42501','task-note view revocation denies the projection');
rollback to savepoint task_note_view;
release savepoint task_note_view;

savepoint task_note_project;
reset role;
update public.project_execution_members set active=false
where project_id=:'task_note_project' and user_id='22222222-2222-4222-8222-222222222222';
set local role authenticated;
select pg_temp.task_note_denied(format(
  'select public.operations_task_note_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task'),
  '42501','task-note removed project membership denies the projection');
rollback to savepoint task_note_project;
release savepoint task_note_project;

savepoint task_note_member;
reset role;
update public.organization_memberships set status='suspended'
where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  and user_id='22222222-2222-4222-8222-222222222222';
set local role authenticated;
select pg_temp.task_note_denied(format(
  'select public.operations_task_note_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task'),
  '42501','task-note suspended company membership denies the projection');
rollback to savepoint task_note_member;
release savepoint task_note_member;

savepoint task_note_entitlement;
reset role;
insert into public.organization_entitlements(organization_id,module_id,enabled,source)
select 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',id,false,'manual'
from public.modules where key='projects'
on conflict(organization_id,module_id,source) do update
set enabled=false,valid_from=now(),valid_until=null;
set local role authenticated;
select pg_temp.task_note_denied(format(
  'select public.operations_task_note_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task'),
  '42501','task-note disabled projects entitlement denies the projection');
rollback to savepoint task_note_entitlement;
release savepoint task_note_entitlement;

savepoint task_note_completed;
reset role;
update public.execution_plans set status='completed' where id=:'task_note_plan';
set local role authenticated;
select pg_temp.execution_assert(
  public.operations_task_note_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task')->'can_submit'='false'::jsonb,
  'task-note completed plan cannot submit');
select pg_temp.task_note_denied(format(
  'select public.operations_task(%L,''note'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',jsonb_build_object('id',:'task_note_task','version',2,'note','Completed plan')),
  '23514','task-note completed plan denies the canonical command');
rollback to savepoint task_note_completed;
release savepoint task_note_completed;

savepoint task_note_cancelled;
reset role;
update public.execution_plans set status='cancelled' where id=:'task_note_plan';
set local role authenticated;
select pg_temp.execution_assert(
  public.operations_task_note_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task')->'can_submit'='false'::jsonb,
  'task-note cancelled plan cannot submit');
select pg_temp.task_note_denied(format(
  'select public.operations_task(%L,''note'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',jsonb_build_object('id',:'task_note_task','version',2,'note','Cancelled plan')),
  '23514','task-note cancelled plan denies the canonical command');
rollback to savepoint task_note_cancelled;
release savepoint task_note_cancelled;

savepoint task_note_handed_over;
reset role;
update public.execution_plans set status='handed_over' where id=:'task_note_plan';
set local role authenticated;
select pg_temp.execution_assert(
  public.operations_task_note_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task')->'can_submit'='false'::jsonb,
  'task-note handed-over plan cannot submit');
select pg_temp.task_note_denied(format(
  'select public.operations_task(%L,''note'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',jsonb_build_object('id',:'task_note_task','version',2,'note','Handed-over plan')),
  '23514','task-note handed-over plan denies the canonical command');
rollback to savepoint task_note_handed_over;
release savepoint task_note_handed_over;

savepoint task_note_done_task;
reset role;
update public.project_tasks set status='done',completion_percentage='100'
where id=:'task_note_task';
set local role authenticated;
select pg_temp.execution_assert(
  public.operations_task_note_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task')->'can_submit'='true'::jsonb
  and public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','note',
    jsonb_build_object('id',:'task_note_task','version',2,'note','After task completion'))=:'task_note_task'::uuid,
  'task-note done task remains eligible with an open plan');
rollback to savepoint task_note_done_task;
release savepoint task_note_done_task;

savepoint task_note_cancelled_task;
reset role;
update public.project_tasks set status='cancelled',completion_percentage='0'
where id=:'task_note_task';
set local role authenticated;
select pg_temp.execution_assert(
  public.operations_task_note_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task')->'can_submit'='true'::jsonb
  and public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','note',
    jsonb_build_object('id',:'task_note_task','version',2,'note','After task cancellation'))=:'task_note_task'::uuid,
  'task-note cancelled task remains eligible with an open plan');
rollback to savepoint task_note_cancelled_task;
release savepoint task_note_cancelled_task;

savepoint task_note_foreign;
set local request.jwt.claim.sub='60000000-0000-4000-8000-000000000001';
select pg_temp.task_note_denied(format(
  'select public.operations_task_note_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task'),
  '42501','task-note other tenant cannot read the target');
rollback to savepoint task_note_foreign;
release savepoint task_note_foreign;
select pg_temp.task_note_denied(format(
  'select public.operations_task_note_read(%L,%L)',gen_random_uuid(),:'task_note_task'),
  '42501','task-note forged organization cannot reuse an authorized target');

savepoint task_note_no_identity;
set local request.jwt.claim.sub='';
select pg_temp.task_note_denied(format(
  'select public.operations_task_note_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task'),
  '42501','task-note authenticated role still requires an authenticated identity');
rollback to savepoint task_note_no_identity;
release savepoint task_note_no_identity;
reset role;
set local role anon;
select pg_temp.task_note_denied(format(
  'select public.operations_task_note_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_note_task'),
  '42501','task-note anonymous execution is denied');
reset role;
rollback;
