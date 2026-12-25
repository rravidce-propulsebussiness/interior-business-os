-- A complete, read-only grant source for the existing work/check date editors.
-- Keep the legacy array reader and canonical write transaction unchanged.
create or replace function public.project_stage_item_schedule_context(p_org uuid,p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 v_sources jsonb;
 v_invalid bigint;
begin
 if auth.uid() is null or p_org is null or p_project is null
  or not private.construction_project_access(p_org,p_project)
  or not exists(select 1 from public.projects p
    where p.organization_id=p_org and p.id=p_project and p.status='active')
 then raise exception 'Project schedule context unavailable' using errcode='42501';end if;

 -- Stage activities can contain 80 entries, but the unchanged schedule writer
 -- accepts only indices 0..49. Enumerate every eligible work/check reference;
 -- this is the canonical target domain, never a paginated or capped inventory.
 with canonical as (
  select s.id as stage_id,k.kind,(i.ordinality-1)::integer as item_index,
   i.value,i.value #>> '{}' as title
  from private.construction_project_stages s
  cross join lateral (values('work',s.activities),('check',s.inspection_topics)) k(kind,items)
  cross join lateral jsonb_array_elements(k.items) with ordinality i(value,ordinality)
  where s.organization_id=p_org and s.project_id=p_project and i.ordinality<=50
 )
 select count(*) filter(where jsonb_typeof(c.value) is distinct from 'string'
    or c.title is distinct from btrim(c.title) or length(c.title) not between 2 and 180),
  coalesce(jsonb_agg(jsonb_build_object(
   'stage_id',c.stage_id,'kind',c.kind,'index',c.item_index,'title',c.title,
   -- Only a missing joined row proves version zero. A malformed value is
   -- never coerced into absence, and the maximum existing integer is retained.
   'version',case when p.stage_id is null then 0 else p.version end,
   'planned_start',p.planned_start,'planned_finish',p.planned_finish,
   'note',case when p.stage_id is null then '' else p.note end
  ) order by c.stage_id,c.kind,c.item_index),'[]'::jsonb)
 into v_invalid,v_sources
 from canonical c
 left join private.project_stage_item_schedule p
  on p.organization_id=p_org and p.project_id=p_project and p.stage_id=c.stage_id
   and p.item_kind=c.kind and p.item_index=c.item_index;
 if v_invalid<>0 then
  raise exception 'Project schedule source metadata unavailable' using errcode='22023';
 end if;

 return jsonb_build_object('organization_id',p_org,'project_id',p_project,
  'complete',true,'can_submit',private.project_can_plan_item(p_org,p_project),'sources',v_sources);
end;
$$;
revoke all on function public.project_stage_item_schedule_context(uuid,uuid) from public,anon,authenticated;
grant execute on function public.project_stage_item_schedule_context(uuid,uuid) to authenticated;

comment on function public.project_stage_item_schedule_context(uuid,uuid) is
 'Read-only complete canonical work/check schedule sources and exact current project planning capability; no baseline calculation or mutation.';
