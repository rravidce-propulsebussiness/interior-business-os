\set ON_ERROR_STOP on
-- Run against the repository's disposable fixture database only.
begin;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $test$
declare
 org uuid:='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
 lead uuid:=gen_random_uuid(); other_lead uuid:=gen_random_uuid(); doc uuid:=gen_random_uuid();
 source uuid;stage uuid;interior uuid;current_version integer;
begin
 select id into source from public.lead_sources where organization_id=org limit 1;
 select id into stage from public.crm_pipeline_stages where organization_id=org and outcome='open' limit 1;
 select id into interior from public.industries where key='interior';
 insert into public.leads(id,organization_id,lead_number,name,phone,source_id,stage_id,industry_id,service_type)
 values(lead,org,'TEST-DELETE-'||lead::text,'TEST ONLY — permanent delete','+919999990001',source,stage,interior,'Interiors'),
 (other_lead,org,'TEST-KEEP-'||other_lead::text,'TEST ONLY — unaffected lead','+919999990002',source,stage,interior,'Interiors');
 insert into public.lead_activities(organization_id,lead_id,activity_type,subject) values(org,lead,'note','TEST ONLY — lead history');
 insert into public.interior_cutlist_projects(id,organization_id,title,lead_id,document) values(doc,org,'TEST ONLY — cutlist project',lead,'{}');
 select version into current_version from public.leads where id=lead;
 begin
   perform public.crm_delete_lead(org,jsonb_build_object('id',lead,'version',current_version+1));
   raise exception 'FAIL: stale lead deletion allowed';
 exception when sqlstate '40001' then null;end;
 begin
   perform public.crm_delete_lead('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',jsonb_build_object('id',lead,'version',current_version));
   raise exception 'FAIL: cross-company deletion allowed';
 exception when sqlstate '42501' then null;end;
 perform set_config('app.lead_purge','on',true);
 begin
   delete from public.lead_activities where lead_id=lead;
   raise exception 'FAIL: legacy purge flag bypassed history protection';
 exception when sqlstate '23514' then null;end;
 perform public.crm_delete_lead(org,jsonb_build_object('id',lead,'version',current_version));
 if exists(select 1 from public.leads where id=lead) or exists(select 1 from public.lead_activities where lead_id=lead) then raise exception 'FAIL: permanent deletion left lead/history behind';end if;
 if not exists(select 1 from public.leads where id=other_lead) then raise exception 'FAIL: unrelated lead was deleted';end if;
 if not exists(select 1 from public.interior_cutlist_projects where id=doc and lead_id is null) then raise exception 'FAIL: saved production project was lost';end if;
 if coalesce(current_setting('business_os.deleting_lead',true),'')<>'' or coalesce(current_setting('business_os.deleting_lead_org',true),'')<>'' then raise exception 'FAIL: deletion guard left enabled';end if;
 if has_function_privilege('anon','public.crm_delete_lead(uuid,jsonb)','execute') then raise exception 'FAIL: anonymous deletion exposed';end if;
 -- Direct table writes cannot attach construction leads to interior cutlists.
 update public.leads set service_type='Construction' where id=other_lead;
 begin
   insert into public.interior_cutlist_projects(organization_id,title,lead_id,document) values(org,'TEST ONLY — wrong service',other_lead,'{}');
   raise exception 'FAIL: construction lead accepted by interior cutlist';
 exception when sqlstate '22023' then null;end;
 raise notice 'PASS: scoped permanent deletion, stale/cross-company guards, preserved cutlist projects and service separation';
end $test$;
rollback;
