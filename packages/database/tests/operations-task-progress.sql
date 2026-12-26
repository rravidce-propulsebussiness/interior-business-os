-- Appended to execution.sql inside its disposable transaction.
reset role;
create function pg_temp.task_progress_denied(statement text,expected_state text,label text)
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

-- Billing remains disabled by the canonical fixture. Resolve its contract as
-- fixture setup, then create the actual plan/tasks through their existing RPCs.
select c.id as task_progress_contract from public.contracts c
join public.quotation_revisions r on r.id=c.revision_id
join public.quotations q on q.id=r.quotation_id
where c.organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  and q.quotation_number='EXECUTION-TEST' \gset
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
set local role authenticated;
select public.operations_plan('dddddddd-dddd-4ddd-8ddd-dddddddddddd','create',
  jsonb_build_object('contract_id',:'task_progress_contract')) as task_progress_plan \gset
select project_id as task_progress_project from public.execution_plans
where id=:'task_progress_plan' \gset
select public.operations_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd','project_tasks',
  jsonb_build_object('project_id',:'task_progress_project','plan_id',:'task_progress_plan',
    'title','Exact task-progress target','description','Private task description'))
  as task_progress_task \gset
select public.operations_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd','project_tasks',
  jsonb_build_object('project_id',:'task_progress_project','plan_id',:'task_progress_plan',
    'title','Private predecessor title')) as task_progress_predecessor \gset
select public.operations_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd','project_tasks',
  jsonb_build_object('project_id',:'task_progress_project','plan_id',:'task_progress_plan',
    'title','Another private predecessor title')) as task_progress_second_predecessor \gset
select public.save_role('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  '{"key":"task_progress_only_test","name":"Task progress only test","permissions":["task.view","task.manage"]}'::jsonb)
  as task_progress_role \gset
reset role;
delete from public.membership_roles
where membership_id in (
  select id from public.organization_memberships
  where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    and user_id='22222222-2222-4222-8222-222222222222'
);
insert into public.membership_roles(organization_id,membership_id,role_id)
select organization_id,id,:'task_progress_role' from public.organization_memberships
where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  and user_id='22222222-2222-4222-8222-222222222222';
update public.projects set assigned_user_id=null where id=:'task_progress_project';
delete from public.project_execution_members
where project_id=:'task_progress_project' and user_id='22222222-2222-4222-8222-222222222222';
set local request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
set local role authenticated;
select pg_temp.task_progress_denied(format(
  'select public.operations_task_progress_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task'),
  '42501','task-progress same-company actor still needs exact project membership');
reset role;
insert into public.project_execution_members(organization_id,project_id,user_id)
values('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_project',
  '22222222-2222-4222-8222-222222222222');
set local role authenticated;

select pg_temp.execution_assert(
  private.has_permission('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task.view')
  and private.has_permission('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task.manage')
  and not private.has_permission('dddddddd-dddd-4ddd-8ddd-dddddddddddd','execution.view')
  and not exists(select 1 from public.execution_plans)
  and public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')=
    jsonb_build_object('id',:'task_progress_task','organization_id','dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      'project_id',:'task_progress_project','plan_id',:'task_progress_plan','version',1,
      'status','todo','title','Exact task-progress target','completion_percentage','0',
      'can_submit',true,'completion_allowed',true),
  'task-progress projection is exact without plan-view access');
select pg_temp.task_progress_denied(
  'select public.operations_search(''dddddddd-dddd-4ddd-8ddd-dddddddddddd'',''execution_plans'')',
  '42501','task-progress reader cannot obtain broader plan data');
select pg_temp.execution_assert(
  (public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->>'version')::integer=1
  and (select version=1 from public.project_tasks where id=:'task_progress_task'),
  'task-progress reads do not mutate the source version');
select pg_temp.task_progress_denied(format(
  'select public.operations_task_progress_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',gen_random_uuid()),
  '42501','task-progress missing task is denied');
select pg_temp.task_progress_denied(format(
  'select public.operations_task_progress_read(null,%L)',:'task_progress_task'),
  '42501','task-progress missing organization is denied');
select pg_temp.task_progress_denied(
  'select public.operations_task_progress_read(''dddddddd-dddd-4ddd-8ddd-dddddddddddd'',null)',
  '42501','task-progress missing target is denied');

select public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task',
  jsonb_build_object('id',:'task_progress_task','version',1,'status','in_progress',
    'completion_percentage','25.500000')) as task_progress_receipt \gset
select pg_temp.execution_assert(:'task_progress_receipt'=:'task_progress_task'
  and (select version=2 and status='in_progress' and completion_percentage='25.5'
    and actual_start=current_date from public.project_tasks where id=:'task_progress_task'),
  'task-progress receipt advances once and preserves canonical decimal text');
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''task'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',1,'status','in_progress','completion_percentage','25.5')),
  '40001','task-progress stale source version cannot apply twice');
reset role;
select pg_temp.execution_assert(
  (select version=2 from public.project_tasks where id=:'task_progress_task')
  and (select count(*)=1 from public.project_execution_events
    where entity='project_tasks' and entity_id=:'task_progress_task' and action='execution.task_updated')
  and exists(select 1 from public.project_execution_events
    where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
      and project_id=:'task_progress_project' and entity='project_tasks'
      and entity_id=:'task_progress_task' and action='execution.task_updated'
      and created_by='22222222-2222-4222-8222-222222222222'
      and from_status='todo' and to_status='in_progress' and note=''),
  'task-progress event and stale replay preserve the committed result');
set local role authenticated;

savepoint task_progress_blocked;
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''task'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',2,'status','blocked','completion_percentage','25.5','reason',' a ')),
  '22023','task-progress blocked reason is required');
select public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task',
  jsonb_build_object('id',:'task_progress_task','version',2,'status','blocked',
    'completion_percentage','25.5','reason',' Retained material delay ')) as task_progress_block_receipt \gset
select pg_temp.execution_assert(
  :'task_progress_block_receipt'=:'task_progress_task'
  and (select version=3 and status='blocked' and block_reason=' Retained material delay '
    and blocked_by='22222222-2222-4222-8222-222222222222' and blocked_at is not null
    from public.project_tasks where id=:'task_progress_task'),
  'task-progress valid blocked command preserves exact reason and audit fields');
rollback to savepoint task_progress_blocked;
release savepoint task_progress_blocked;

savepoint task_progress_done;
select public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task',
  jsonb_build_object('id',:'task_progress_task','version',2,'status','done','completion_percentage','12'));
select pg_temp.execution_assert(
  (select version=3 and status='done' and completion_percentage='100' and actual_end=current_date
    from public.project_tasks where id=:'task_progress_task')
  and public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->'can_submit'='false'::jsonb
  and public.operations_task_note_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->'can_submit'='true'::jsonb,
  'task-progress explicit done normalizes progress to 100');
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''task'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',3,'status','in_progress','completion_percentage','50')),
  '40001','task-progress completed source cannot reopen');
rollback to savepoint task_progress_done;
release savepoint task_progress_done;

savepoint task_progress_hundred;
select public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task',
  jsonb_build_object('id',:'task_progress_task','version',2,'status','in_progress','completion_percentage','100'));
select pg_temp.execution_assert(
  (select version=3 and status='done' and completion_percentage='100'
    from public.project_tasks where id=:'task_progress_task'),
  'task-progress 100 normalizes a non-cancelled status to done');
rollback to savepoint task_progress_hundred;
release savepoint task_progress_hundred;

savepoint task_progress_blocked_hundred;
select public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task',
  jsonb_build_object('id',:'task_progress_task','version',2,'status','blocked',
    'completion_percentage','100.00','reason',''));
select pg_temp.execution_assert(
  (select version=3 and status='done' and completion_percentage='100' and block_reason=''
    from public.project_tasks where id=:'task_progress_task'),
  'task-progress normalization precedes the blocked reason check');
rollback to savepoint task_progress_blocked_hundred;
release savepoint task_progress_blocked_hundred;

savepoint task_progress_cancelled;
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''task'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',2,'status','cancelled','completion_percentage','100')),
  '23514','task-progress cancelled with 100 is refused');
select public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task',
  jsonb_build_object('id',:'task_progress_task','version',2,'status','cancelled','completion_percentage','25.5'));
select pg_temp.execution_assert(
  public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->'can_submit'='false'::jsonb
  and public.operations_task_note_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->'can_submit'='true'::jsonb,
  'task-progress final cancellation differs from note eligibility');
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''task'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',3,'status','in_progress','completion_percentage','50')),
  '40001','task-progress cancelled source cannot reopen');
rollback to savepoint task_progress_cancelled;
release savepoint task_progress_cancelled;

savepoint task_progress_dependencies;
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','dependency_add',
  jsonb_build_object('id',:'task_progress_task','version',2,'predecessor_id',:'task_progress_predecessor'));
set local request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
select pg_temp.execution_assert(
  public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->'completion_allowed'='false'::jsonb,
  'task-progress projection reflects an unfinished predecessor');
select public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task',
  jsonb_build_object('id',:'task_progress_task','version',3,'status','in_progress','completion_percentage','50'));
select pg_temp.execution_assert(
  (select version=4 and status='in_progress' and completion_percentage='50'
    from public.project_tasks where id=:'task_progress_task'),
  'task-progress incomplete predecessor permits partial progress');
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''task'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',4,'status','done','completion_percentage','50')),
  '23514','task-progress incomplete predecessor blocks completion');
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''task'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',4,'status','in_progress','completion_percentage','100')),
  '23514','task-progress normalized completion still checks predecessors');
savepoint task_progress_cancelled_predecessor;
select public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task',
  jsonb_build_object('id',:'task_progress_predecessor','version',1,'status','cancelled','completion_percentage','0'));
select pg_temp.execution_assert(
  (public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->>'version')::integer=4
  and public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->'completion_allowed'='false'::jsonb,
  'task-progress cancelled predecessor does not advance target eligibility');
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''task'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',4,'status','done','completion_percentage','100')),
  '23514','task-progress cancelled predecessor still blocks completion');
rollback to savepoint task_progress_cancelled_predecessor;
release savepoint task_progress_cancelled_predecessor;
select public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task',
  jsonb_build_object('id',:'task_progress_predecessor','version',1,'status','done','completion_percentage','0'));
select pg_temp.execution_assert(
  (public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->>'version')::integer=4
  and public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->'completion_allowed'='true'::jsonb
  and (select version=4 from public.project_tasks where id=:'task_progress_task'),
  'task-progress predecessor completion changes eligibility without changing target version');
savepoint task_progress_all_predecessors;
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','dependency_add',
  jsonb_build_object('id',:'task_progress_task','version',4,'predecessor_id',:'task_progress_second_predecessor'));
set local request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
select pg_temp.execution_assert(
  public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->'completion_allowed'='false'::jsonb,
  'task-progress one completed predecessor cannot override another unfinished predecessor');
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''task'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',5,'status','done','completion_percentage','100')),
  '23514','task-progress canonical completion requires every predecessor');
rollback to savepoint task_progress_all_predecessors;
release savepoint task_progress_all_predecessors;
select pg_temp.execution_assert(
  public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task',
    jsonb_build_object('id',:'task_progress_task','version',4,'status','done','completion_percentage','50'))=:'task_progress_task'::uuid,
  'task-progress completed predecessor permits canonical completion');
rollback to savepoint task_progress_dependencies;
release savepoint task_progress_dependencies;

savepoint task_progress_note_conflicts;
select public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','note',
  jsonb_build_object('id',:'task_progress_task','version',2,'note','Retained before progress'));
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''task'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',2,'status','in_progress','completion_percentage','60')),
  '40001','task-progress cannot reuse the pre-note version');
select public.operations_task('dddddddd-dddd-4ddd-8ddd-dddddddddddd','task',
  jsonb_build_object('id',:'task_progress_task','version',3,'status','in_progress','completion_percentage','60'));
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''note'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',3,'note','Stale after progress')),
  '40001','task-progress and note commands cannot reuse each other''s source version');
select pg_temp.execution_assert(
  (select version=4 and status='in_progress' and completion_percentage='60'
    from public.project_tasks where id=:'task_progress_task'),
  'task-progress stale cross-action attempts leave the accepted result unchanged');
rollback to savepoint task_progress_note_conflicts;
release savepoint task_progress_note_conflicts;

savepoint task_progress_manage;
reset role;
delete from public.role_permissions where role_id=:'task_progress_role'
  and permission_id=(select id from public.permissions where key='task.manage');
set local role authenticated;
select pg_temp.execution_assert(
  public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->'can_submit'='false'::jsonb,
  'task-progress manage revocation removes submit permission');
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''task'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',2,'status','in_progress','completion_percentage','50')),
  '42501','task-progress current manage revocation blocks the canonical command');
rollback to savepoint task_progress_manage;
release savepoint task_progress_manage;

savepoint task_progress_view;
reset role;
delete from public.role_permissions where role_id=:'task_progress_role'
  and permission_id=(select id from public.permissions where key='task.view');
set local role authenticated;
select pg_temp.task_progress_denied(format(
  'select public.operations_task_progress_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task'),
  '42501','task-progress view revocation denies the projection');
rollback to savepoint task_progress_view;
release savepoint task_progress_view;

savepoint task_progress_project;
reset role;
update public.project_execution_members set active=false
where project_id=:'task_progress_project' and user_id='22222222-2222-4222-8222-222222222222';
set local role authenticated;
select pg_temp.task_progress_denied(format(
  'select public.operations_task_progress_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task'),
  '42501','task-progress removed project membership denies the projection');
rollback to savepoint task_progress_project;
release savepoint task_progress_project;

savepoint task_progress_member;
reset role;
update public.organization_memberships set status='suspended'
where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  and user_id='22222222-2222-4222-8222-222222222222';
set local role authenticated;
select pg_temp.task_progress_denied(format(
  'select public.operations_task_progress_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task'),
  '42501','task-progress suspended membership denies the projection');
rollback to savepoint task_progress_member;
release savepoint task_progress_member;

savepoint task_progress_entitlement;
reset role;
insert into public.organization_entitlements(organization_id,module_id,enabled,source)
select 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',id,false,'manual'
from public.modules where key='projects'
on conflict(organization_id,module_id,source) do update
set enabled=false,valid_from=now(),valid_until=null;
set local role authenticated;
select pg_temp.task_progress_denied(format(
  'select public.operations_task_progress_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task'),
  '42501','task-progress disabled projects entitlement denies the projection');
rollback to savepoint task_progress_entitlement;
release savepoint task_progress_entitlement;

-- The target version is unchanged by all three parent-plan closures.
savepoint task_progress_closed;
reset role;
update public.execution_plans set status='completed' where id=:'task_progress_plan';
set local role authenticated;
select pg_temp.execution_assert(
  public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->'can_submit'='false'::jsonb
  and (public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->>'version')::integer=2,
  'task-progress completed plan removes submit at the same task version');
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''task'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',2,'status','in_progress','completion_percentage','50')),
  '23514','task-progress closed plans deny the canonical command');
reset role;
update public.execution_plans set status='cancelled' where id=:'task_progress_plan';
set local role authenticated;
select pg_temp.execution_assert(
  public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->'can_submit'='false'::jsonb,
  'task-progress cancelled plan removes submit');
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''task'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',2,'status','in_progress','completion_percentage','50')),
  '23514','task-progress cancelled plan denies the canonical command');
reset role;
update public.execution_plans set status='handed_over' where id=:'task_progress_plan';
set local role authenticated;
select pg_temp.execution_assert(
  public.operations_task_progress_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task')->'can_submit'='false'::jsonb,
  'task-progress handed-over plan removes submit');
select pg_temp.task_progress_denied(format(
  'select public.operations_task(%L,''task'',%L::jsonb)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  jsonb_build_object('id',:'task_progress_task','version',2,'status','in_progress','completion_percentage','50')),
  '23514','task-progress handed-over plan denies the canonical command');
rollback to savepoint task_progress_closed;
release savepoint task_progress_closed;

savepoint task_progress_foreign;
set local request.jwt.claim.sub='60000000-0000-4000-8000-000000000001';
select pg_temp.task_progress_denied(format(
  'select public.operations_task_progress_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task'),
  '42501','task-progress other tenant cannot read the target');
rollback to savepoint task_progress_foreign;
release savepoint task_progress_foreign;
select pg_temp.task_progress_denied(format(
  'select public.operations_task_progress_read(%L,%L)',gen_random_uuid(),:'task_progress_task'),
  '42501','task-progress forged organization cannot reuse the target');
savepoint task_progress_no_identity;
set local request.jwt.claim.sub='';
select pg_temp.task_progress_denied(format(
  'select public.operations_task_progress_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task'),
  '42501','task-progress authenticated role requires an authenticated identity');
rollback to savepoint task_progress_no_identity;
release savepoint task_progress_no_identity;
reset role;
set local role anon;
select pg_temp.task_progress_denied(format(
  'select public.operations_task_progress_read(%L,%L)',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'task_progress_task'),
  '42501','task-progress anonymous execution is denied');
reset role;
rollback;
