-- Preserve a current construction quality certificate when an old page submits
-- a lifecycle action. The existing project lock serializes this check with
-- certification; current-scope and independent-review rules remain canonical.
create or replace function public.construction_stage_execution_command(
 p_org uuid,p_project uuid,p_stage uuid,p_action text,p_note text default ''
) returns jsonb language plpgsql security definer set search_path='' as $f$
declare v_stage private.construction_project_stages;v_existing private.construction_stage_execution;
 v_blocks jsonb;v_total int;v_completed int;v_missing_checks int;v_new text;v_optional int;
begin
 if not private.site_allowed(p_org,p_project,array['manager','site_engineer']) then
   raise exception 'Project owner, site engineer or manager required' using errcode='42501';end if;
 if p_action not in('start','pause','resume','submit_for_qc','reopen')
  or length(coalesce(p_note,''))>1000
 then raise exception 'Invalid stage action' using errcode='22023';end if;
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 select * into v_stage from private.construction_project_stages
  where organization_id=p_org and project_id=p_project and id=p_stage;
 if not found then raise exception 'Stage not found' using errcode='22023';end if;
 if v_stage.template_code in ('QUOTED_SCOPE','PRECONSTRUCTION','DESIGN','DESIGN_APPROVAL','SITE_SURVEY')
 then raise exception 'Planning and design stages cannot be manually activated' using errcode='23514';end if;
 -- Re-read certification after acquiring the same project lock used by
 -- construction_quality_command. A stale ready-for-QC page must not reopen
 -- work after another transaction has committed its quality clearance.
 if private.construction_stage_current(p_org,p_project,p_stage) then
   raise exception 'Certified stage requires a formal corrective-action workflow' using errcode='23514';
 end if;
 select * into v_existing from private.construction_stage_execution
  where organization_id=p_org and project_id=p_project and stage_id=p_stage for update;
 if p_action='start' then
   if v_existing.stage_id is not null then
    raise exception 'Stage already started; use resume or reopen' using errcode='23514';end if;
   v_blocks=private.construction_stage_start_blockers(p_org,p_project,p_stage);
   if jsonb_array_length(v_blocks)>0 then
     raise exception 'Cannot start: %',v_blocks using errcode='23514';end if;
   insert into private.construction_stage_execution(
     organization_id,project_id,stage_id,status,started_by,updated_by,notes)
   values(p_org,p_project,p_stage,'in_progress',auth.uid(),auth.uid(),coalesce(p_note,''));
   v_new='in_progress';
 else
   if v_existing.stage_id is null then
    raise exception 'Start this stage before changing its execution status' using errcode='23514';end if;
   if p_action='pause' and v_existing.status='in_progress' then v_new='on_hold';
   elsif p_action='resume' and v_existing.status='on_hold' then v_new='in_progress';
   elsif p_action='reopen' and v_existing.status='ready_for_qc' then v_new='in_progress';
   elsif p_action='submit_for_qc' and v_existing.status='in_progress' then
    select jsonb_array_length(v_stage.activities) into v_total;
    select count(*) into v_completed from private.project_stage_activity_progress x
    where x.organization_id=p_org and x.project_id=p_project and x.stage_id=p_stage
     and x.activity_index<v_total
     and (x.status='completed' or (x.status='skipped' and x.change_order_id is not null));
    if v_completed<>v_total then
     raise exception 'Complete all % work items before submitting for QC (% recorded)',v_total,v_completed using errcode='23514';end if;
    select count(*) into v_optional from private.project_stage_optional_items o
    where o.organization_id=p_org and o.project_id=p_project and o.stage_id=p_stage
     and not exists(select 1 from private.project_stage_activity_progress x
       where x.organization_id=p_org and x.project_id=p_project and x.stage_id=p_stage
         and x.activity_index=o.item_index and x.status in ('completed','skipped'));
    if v_optional>0 then
     raise exception 'Complete or skip % owner-added tasks before submitting for QC',v_optional using errcode='23514';end if;
    select count(*) into v_missing_checks
    from jsonb_array_elements_text(v_stage.inspection_topics) as required(topic_name)
    where not exists(
     select 1 from private.site_checks c
     join private.construction_stage_record_links l
       on l.organization_id=c.organization_id and l.project_id=c.project_id and l.check_id=c.id
      and l.record_kind='check'
     where l.organization_id=p_org and l.project_id=p_project and l.stage_id=p_stage
       and lower(trim(c.title))=lower(trim(required.topic_name)) and c.status='passed'
       and c.photo_id is not null
    );
    if v_missing_checks>0 then
     raise exception 'Complete % required stage checks with photos before requesting QC',v_missing_checks using errcode='23514';end if;
    v_new='ready_for_qc';
   else raise exception 'Invalid or stale stage status transition' using errcode='40001';end if;
   update private.construction_stage_execution
   set status=v_new,updated_at=now(),updated_by=auth.uid(),notes=coalesce(p_note,''),
    field_finished_at=case when v_new='ready_for_qc' then now() else null end
   where organization_id=p_org and project_id=p_project and stage_id=p_stage;
 end if;
 perform private.site_log(p_org,p_project,'construction.stage.'||p_action,p_stage);
 return jsonb_build_object('saved',true,'status',v_new);
end
$f$;
revoke all on function public.construction_stage_execution_command(uuid,uuid,uuid,text,text) from public,anon;
grant execute on function public.construction_stage_execution_command(uuid,uuid,uuid,text,text) to authenticated;
