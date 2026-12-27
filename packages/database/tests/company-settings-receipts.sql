\set ON_ERROR_STOP on
begin;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
delete from public.organization_entitlements where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
 and not enabled and module_id in(select id from public.modules where key='billing');
create function pg_temp.settings_org() returns uuid language sql as $$select 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid$$;
create function pg_temp.settings_assert(ok boolean,label text) returns void language plpgsql as $$begin
 if ok is distinct from true then raise exception 'FAILED: %',label;end if;raise notice 'PASS: %',label;end$$;
create function pg_temp.settings_fail(command text,code text,label text) returns void language plpgsql as $$begin
 begin execute command;exception when others then
  if sqlstate=code then raise notice 'PASS: %',label;return;end if;
  raise exception 'FAILED: % expected %, got % %',label,code,sqlstate,sqlerrm;
 end;raise exception 'FAILED: % did not reject',label;end$$;
create function pg_temp.settings_source(section text) returns jsonb language sql as $$
 select value from jsonb_array_elements(public.company_settings_context(pg_temp.settings_org())->'sources')
 where value#>>'{target,section}'=section and (section<>'workflow' or value#>>'{target,key}'='workflow:construction') order by value#>>'{target,key}' limit 1$$;
create function pg_temp.settings_target(section text) returns jsonb language sql as $$select pg_temp.settings_source(section)->'target'$$;
create function pg_temp.settings_values(section text) returns jsonb language plpgsql as $$declare v jsonb;begin
 v=pg_temp.settings_source(section)->'values';
 if section='company' then return v||'{"tradeName":"  Retained Company  ","bankAccount":"00123456","bankIfsc":"abcd0123456","pan":"abcde1234f"}';
 elsif section='billing' then return v||'{"legalName":"  Retained Company  ","address":"  42 Main Road  ","stateCode":"29","gstin":"29abcde1234f1z5","authorizedSignatory":"  Manager  "}';
 elsif section='workflow' then return '{"industryKey":"construction","rows":[{"id":"preparation","name":"  Site preparation  ","description":"","percent":null,"repeatsPerFloor":false,"days":"007","items":[{"id":"check-1","kind":"check","title":"  Alignment  ","days":"01","guideText":"","guideVideoUrl":""},{"id":"qc-1","kind":"qc","title":"QC review","days":"0","guideText":"","guideVideoUrl":""}]}]}';
 elsif section='draft_branding' then return '{"apply":true}';
 else return v;end if;
end$$;
create function pg_temp.settings_send(t jsonb,v jsonb,k uuid) returns jsonb language sql as $$select public.company_settings_commit(pg_temp.settings_org(),k,t,v)$$;
create function pg_temp.settings_lookup(t jsonb,v jsonb,k uuid) returns jsonb language sql as $$select public.company_settings_receipt_read(pg_temp.settings_org(),k,t,v)$$;
create function pg_temp.settings_snapshot() returns jsonb language sql as $$select jsonb_build_object(
 'sources',(select jsonb_agg(to_jsonb(x) order by organization_id,section) from private.company_settings_sources x),
 'drafts',(select coalesce(jsonb_agg(to_jsonb(x) order by revision_id),'[]') from private.company_settings_draft_sources x),
 'receipts',(select coalesce(jsonb_agg(to_jsonb(x) order by submission_id),'[]') from private.company_settings_receipts x),
 'identity',(select coalesce(jsonb_agg(to_jsonb(x) order by organization_id),'[]') from private.organization_identity_settings x),
 'brand',(select jsonb_agg(to_jsonb(x) order by id) from public.organization_quotation_settings x),
 'profile',(select coalesce(jsonb_agg(to_jsonb(x) order by organization_id),'[]') from private.gst_business_profiles x),
 'workflow',(select coalesce(jsonb_agg(to_jsonb(x) order by organization_id),'[]') from private.organization_construction_payment_defaults x),
 'choices',(select coalesce(jsonb_agg(to_jsonb(x) order by organization_id),'[]') from private.gst_company_template_choices x),
 'audit',(select count(*) from public.audit_logs))$$;
do $$declare project uuid;customer uuid;quote uuid=gen_random_uuid();revision uuid=gen_random_uuid();begin
 select id,customer_id into strict project,customer from public.projects where organization_id=pg_temp.settings_org() and code='demo-3bhk';
 insert into public.quotations(id,organization_id,customer_id,project_id,quotation_number)
  values(quote,pg_temp.settings_org(),customer,project,'SETTINGS-RETAINED-DRAFT');
 insert into public.quotation_revisions(id,organization_id,quotation_id,project_id,revision_number,currency,valid_until,document_snapshot)
  select revision,pg_temp.settings_org(),quote,project,1,'INR',current_date+30,jsonb_build_object('branding',branding)
  from public.organization_quotation_settings where organization_id=pg_temp.settings_org();
 perform set_config('test.settings_revision',revision::text,true);
end$$;
select set_config('test.settings_before',pg_temp.settings_snapshot()::text,true);
select pg_temp.settings_assert(public.company_settings_context(pg_temp.settings_org())->'complete'='true'
 and jsonb_array_length(public.company_settings_context(pg_temp.settings_org())->'read_sections')=6,
 'complete Settings context proves all six section read grants independently');
select pg_temp.settings_assert((select bool_and(provolatile='s') from pg_proc where oid in(
 'public.company_settings_context(uuid)'::regprocedure,'public.company_settings_receipt_read(uuid,uuid,jsonb,jsonb)'::regprocedure)),
 'Settings source and original receipt reads are strictly read-only');
select pg_temp.settings_assert(pg_temp.settings_lookup(pg_temp.settings_target('company'),pg_temp.settings_values('company'),gen_random_uuid()) is null
 and pg_temp.settings_snapshot()=current_setting('test.settings_before')::jsonb,
 'unknown Settings receipt does not dispatch or allocate a source');
select pg_temp.settings_fail($q$select pg_temp.settings_send(pg_temp.settings_target('company'),pg_temp.settings_values('company')-'bankAccount',gen_random_uuid())$q$,'22023','all original company fields are required');
select pg_temp.settings_fail($q$select pg_temp.settings_send(pg_temp.settings_target('company'),pg_temp.settings_values('company')||'{"reset":true}',gen_random_uuid())$q$,'22023','Settings cannot invoke an undeclared reset or connection action');
select pg_temp.settings_fail($q$select pg_temp.settings_send(pg_temp.settings_target('company'),pg_temp.settings_values('company')||'{"bankAccount":"12"}',gen_random_uuid())$q$,'22023','canonical bank account limits remain enforced');
select pg_temp.settings_fail($q$select pg_temp.settings_send(pg_temp.settings_target('company'),pg_temp.settings_values('company')||'{"pan":"INVALID"}',gen_random_uuid())$q$,'22023','canonical company identifier formats remain enforced');
select pg_temp.settings_fail($q$select pg_temp.settings_send(pg_temp.settings_target('branding'),pg_temp.settings_values('branding')||'{"logoDataUri":"https://example.test/logo.png"}',gen_random_uuid())$q$,'22023','branding cannot replace prepared inline images with remote URLs');
select pg_temp.settings_fail($q$select pg_temp.settings_send(pg_temp.settings_target('billing'),pg_temp.settings_values('billing')||'{"stateCode":"30"}',gen_random_uuid())$q$,'22023','GSTIN must match the current billing state');
select pg_temp.settings_fail($q$select pg_temp.settings_send(pg_temp.settings_target('invoice_template'),pg_temp.settings_values('invoice_template')||'{"mode":"custom","blankRows":"1.5"}',gen_random_uuid())$q$,'22023','custom invoice rows remain integer bounded');
select pg_temp.settings_fail($q$select pg_temp.settings_send(pg_temp.settings_target('workflow'),jsonb_set(pg_temp.settings_values('workflow'),'{rows,0,days}','"1e2"'),gen_random_uuid())$q$,'22023','workflow duration cannot silently coerce an exponent');
select pg_temp.settings_fail($q$select pg_temp.settings_send(pg_temp.settings_target('workflow'),jsonb_set(pg_temp.settings_values('workflow'),'{rows,0,items}',(pg_temp.settings_values('workflow')#>'{rows,0,items}')-0),gen_random_uuid())$q$,'22023','QC still requires a prior field check in the same workflow stage');
select pg_temp.settings_fail($q$select pg_temp.settings_send(pg_temp.settings_target('draft_branding'),'{"apply":false}',gen_random_uuid())$q$,'22023','draft branding requires explicit user confirmation');
select pg_temp.settings_assert(pg_temp.settings_snapshot()=current_setting('test.settings_before')::jsonb,
 'invalid settings leave business rows generations audit and receipts unchanged');
-- Reconstruct the previous writer only inside this rolled-back fixture to
-- produce a real historical acknowledgment, then restore today's guarded body.
-- The original receipt must stay readable without admitting a new raw save.
savepoint unicode_history;
do $unicode$ declare t jsonb;v jsonb;k uuid=gen_random_uuid();receipt jsonb;snapshot jsonb;current_definition text;
 guard text=E' if not private.company_settings_raw_units(p_values) then\n  raise exception ''This new settings preparation exceeds the phone text limit; the original remains readable'' using errcode=''22023'';\n end if;\n';
begin
 current_definition=pg_get_functiondef('public.company_settings_commit(uuid,uuid,jsonb,jsonb)'::regprocedure);
 if (length(current_definition)-length(replace(current_definition,guard,'')))/length(guard)<>1 then raise exception 'Historical Settings fixture needs one exact new-write raw-unit guard';end if;
 t=pg_temp.settings_target('branding');v=pg_temp.settings_values('branding')||jsonb_build_object('defaultTerms',repeat('😀',9000));
 execute replace(current_definition,guard,'');
 receipt=pg_temp.settings_send(t,v,k);
 execute current_definition;
 snapshot=pg_temp.settings_snapshot();
 perform pg_temp.settings_assert(pg_temp.settings_source('branding')->'values'->>'defaultTerms'=repeat('😀',9000)
  and pg_temp.settings_lookup(t,v,k)=receipt and pg_temp.settings_send(t,v,k)=receipt and pg_temp.settings_snapshot()=snapshot,
  'historical astral branding source and exact original receipt remain readable without another canonical write');
 begin
  perform pg_temp.settings_send(pg_temp.settings_target('branding'),v,gen_random_uuid());
  raise exception 'New oversized raw settings were admitted';
 exception when sqlstate '22023' then null;end;
 perform pg_temp.settings_assert(pg_temp.settings_snapshot()=snapshot,
  'a new raw settings save over 16000 UTF-16 units is held without changing the source or receipt');
 v=v||jsonb_build_object('defaultTerms',repeat('😀',8000));
 t=pg_temp.settings_target('branding');receipt=pg_temp.settings_send(t,v,gen_random_uuid());
 perform pg_temp.settings_assert(receipt->'values'=v and pg_temp.settings_source('branding')->'values'->>'defaultTerms'=repeat('😀',8000),
  'an exact 16000-unit astral raw form reaches its canonical writer without normalization');
 v=v||jsonb_build_object('defaultTerms',repeat('😀',8000)||'a');
 begin
  perform pg_temp.settings_send(pg_temp.settings_target('branding'),v,gen_random_uuid());
  raise exception 'One extra raw UTF-16 unit was admitted';
 exception when sqlstate '22023' then null;end;
 t=pg_temp.settings_target('workflow');v=jsonb_set(pg_temp.settings_values('workflow'),'{rows,0,name}',to_jsonb('😀'::text));k=gen_random_uuid();snapshot=pg_temp.settings_snapshot();
 perform pg_temp.settings_assert(pg_temp.settings_lookup(t,v,k) is null and pg_temp.settings_snapshot()=snapshot,
  'an attempted old workflow name below the canonical minimum remains available to exact read-only lookup');
 begin
  perform pg_temp.settings_send(t,v,k);
  raise exception 'New workflow below the code-point minimum was admitted';
 exception when sqlstate '22023' then null;end;
 perform pg_temp.settings_assert(pg_temp.settings_snapshot()=snapshot,
  'corrected workflow minimum rejects a new command without claiming an original receipt');
 v=pg_temp.settings_values('workflow');v=jsonb_set(v,'{rows,0,name}',to_jsonb(repeat('😀',100)));
 v=jsonb_set(v,'{rows,0,description}',to_jsonb(repeat('😀',300)));
 v=jsonb_set(v,'{rows,0,items,0,title}',to_jsonb(repeat('😀',180)));
 v=jsonb_set(v,'{rows,0,items,0,guideText}',to_jsonb(repeat('😀',1800)));
 receipt=pg_temp.settings_send(pg_temp.settings_target('workflow'),v,gen_random_uuid());
 perform pg_temp.settings_assert(receipt->'values'=v,
  'workflow semantic names and guide text retain their established code-point boundaries');
end$unicode$;
rollback to unicode_history;
select pg_temp.settings_assert(pg_temp.settings_snapshot()=current_setting('test.settings_before')::jsonb,
 'Unicode compatibility fixtures leave all original settings and receipts unchanged');

do $$declare section text;t jsonb;v jsonb;k uuid;receipt jsonb;snapshot jsonb;expected_id uuid;
begin
 foreach section in array array['company','branding','billing','invoice_template','workflow','draft_branding'] loop
  t=pg_temp.settings_target(section);v=pg_temp.settings_values(section);k=gen_random_uuid();
  receipt=pg_temp.settings_send(t,v,k);
  expected_id=case when section='invoice_template' then (v->>'templateId')::uuid else (t->>'recordId')::uuid end;
  perform pg_temp.settings_assert(receipt->'target'=t and receipt->'values'=v and receipt->>'submission_id'=k::text
   and receipt->'result'=jsonb_build_object('saved',true,'recordId',expected_id,'version',(t->>'version')::integer+1),
   section||' save binds exact original raw values target and canonical next version');
  snapshot=pg_temp.settings_snapshot();
  perform pg_temp.settings_assert(pg_temp.settings_send(t,v,k)=receipt and pg_temp.settings_lookup(t,v,k)=receipt
   and pg_temp.settings_snapshot()=snapshot,section||' lost reply recovers the original without another write');
  perform set_config('test.settings_'||section,jsonb_build_object('target',t,'values',v,'key',k,'receipt',receipt)::text,true);
 end loop;
end$$;
select pg_temp.settings_assert((select trade_name='Retained Company' and bank_account='00123456' and bank_ifsc='ABCD0123456'
 from private.organization_identity_settings where organization_id=pg_temp.settings_org()),
 'canonical company storage alone trims and normalizes original bank identity text');
select pg_temp.settings_assert((select industry_workflows#>>'{construction,0,days}'='7' and industry_workflows#>>'{construction,0,items,0,title}'='Alignment'
 from private.organization_construction_payment_defaults where organization_id=pg_temp.settings_org()),
 'canonical workflow storage alone prepares raw durations and ordered item text');
select pg_temp.settings_fail($q$select pg_temp.settings_lookup(current_setting('test.settings_company')::jsonb->'target',
 (current_setting('test.settings_company')::jsonb->'values')||'{"tradeName":"Retained Company"}',
 (current_setting('test.settings_company')::jsonb->>'key')::uuid)$q$,'40001','receipt lookup binds original spaces even when canonical values agree');
select pg_temp.settings_fail($q$update private.company_settings_receipts set result=result||'{"extra":true}' where organization_id=pg_temp.settings_org()$q$,
 '40001','an accepted original settings receipt cannot be rewritten');
select pg_temp.settings_fail($q$delete from private.company_settings_receipts where organization_id=pg_temp.settings_org()$q$,
 '40001','an accepted original settings receipt cannot be discarded independently');
select pg_temp.settings_fail($q$select pg_temp.settings_send(current_setting('test.settings_company')::jsonb->'target',
 current_setting('test.settings_company')::jsonb->'values',gen_random_uuid())$q$,'40001','a fresh UUID cannot replay a stale settings source');
savepoint source_aba;
select set_config('test.settings_aba',pg_temp.settings_target('company')::text,true);
update private.organization_identity_settings set phone=phone||' ' where organization_id=pg_temp.settings_org();
update private.organization_identity_settings set phone=btrim(phone) where organization_id=pg_temp.settings_org();
select pg_temp.settings_assert(pg_temp.settings_target('company')<>current_setting('test.settings_aba')::jsonb,
 'company settings ABA never revives a prepared source');
select pg_temp.settings_fail($q$select pg_temp.settings_send(current_setting('test.settings_aba')::jsonb,pg_temp.settings_values('company'),gen_random_uuid())$q$,
 '40001','stale company settings cannot overwrite a later restored value');
select set_config('test.settings_brand_aba',pg_temp.settings_target('branding')::text,true);
update private.gst_business_profiles set authorized_signatory=authorized_signatory||' ' where organization_id=pg_temp.settings_org();
select pg_temp.settings_assert(pg_temp.settings_target('branding')<>current_setting('test.settings_brand_aba')::jsonb,
 'billing identity changes invalidate prepared quotation branding');
rollback to source_aba;
savepoint catalog_aba;
select set_config('test.settings_catalog',pg_temp.settings_target('invoice_template')::text,true);
update private.gst_invoice_templates set name=name||' ' where id=(pg_temp.settings_values('invoice_template')->>'templateId')::uuid;
update private.gst_invoice_templates set name=btrim(name) where id=(pg_temp.settings_values('invoice_template')->>'templateId')::uuid;
select pg_temp.settings_assert(pg_temp.settings_target('invoice_template')<>current_setting('test.settings_catalog')::jsonb,
 'shared invoice template ABA invalidates the original selection context');
select pg_temp.settings_fail($q$select pg_temp.settings_send(current_setting('test.settings_catalog')::jsonb,pg_temp.settings_values('invoice_template'),gen_random_uuid())$q$,
 '40001','an old template choice cannot silently select changed shared appearance');
rollback to catalog_aba;
savepoint read_roles;
delete from public.role_permissions where organization_id=pg_temp.settings_org() and permission_id in(select id from public.permissions where key='settings.manage');
select pg_temp.settings_assert(pg_temp.settings_source('branding')->'submit'='false' and
 pg_temp.settings_lookup(current_setting('test.settings_branding')::jsonb->'target',current_setting('test.settings_branding')::jsonb->'values',
 (current_setting('test.settings_branding')::jsonb->>'key')::uuid)=current_setting('test.settings_branding')::jsonb->'receipt',
 'quotation read permission recovers an original branding receipt after edit permission loss');
delete from public.role_permissions where organization_id=pg_temp.settings_org() and permission_id in(select id from public.permissions where key='organization.manage');
select pg_temp.settings_assert(not(public.company_settings_context(pg_temp.settings_org())->'read_sections' ? 'company')
 and pg_temp.settings_source('company') is null,'company bank data is absent after its independent read permission is revoked');
select pg_temp.settings_fail($q$select pg_temp.settings_lookup(current_setting('test.settings_company')::jsonb->'target',
 current_setting('test.settings_company')::jsonb->'values',(current_setting('test.settings_company')::jsonb->>'key')::uuid)$q$,
 '42501','generic Settings access cannot read an old private bank receipt');
rollback to read_roles;
savepoint disappeared_draft;
update public.quotation_revisions set status='issued',issued_at=now(),issued_by='11111111-1111-4111-8111-111111111111'
 where id=(current_setting('test.settings_draft_branding')::jsonb#>>'{target,recordId}')::uuid;
select pg_temp.settings_assert(pg_temp.settings_source('draft_branding') is null
 and pg_temp.settings_lookup(current_setting('test.settings_draft_branding')::jsonb->'target',
 current_setting('test.settings_draft_branding')::jsonb->'values',
 (current_setting('test.settings_draft_branding')::jsonb->>'key')::uuid)=current_setting('test.settings_draft_branding')::jsonb->'receipt',
 'issued quotation removes its editable source while preserving the exact original receipt');
select pg_temp.settings_fail($q$select pg_temp.settings_send(current_setting('test.settings_draft_branding')::jsonb->'target',
 current_setting('test.settings_draft_branding')::jsonb->'values',gen_random_uuid())$q$,'40001','retained Settings cannot refresh issued quotation branding');
rollback to disappeared_draft;
savepoint source_recreate;
select set_config('test.settings_brand_before',pg_temp.settings_target('branding')::text,true);
create temporary table settings_brand_backup as select * from public.organization_quotation_settings where organization_id=pg_temp.settings_org();
delete from public.organization_quotation_settings where organization_id=pg_temp.settings_org();
select pg_temp.settings_assert(pg_temp.settings_target('branding')->>'recordId'=split_part(pg_temp.settings_target('branding')->>'context',':',1),
 'an absent branding row has a pre-seeded planned ID without a mutating read');
insert into public.organization_quotation_settings select * from settings_brand_backup;
select pg_temp.settings_assert(pg_temp.settings_target('branding')<>current_setting('test.settings_brand_before')::jsonb,
 'branding deletion and recreation cannot revive the original source');
rollback to source_recreate;
savepoint receipt_storage;
select set_config('test.settings_atomic_before',pg_temp.settings_snapshot()::text,true);
create function pg_temp.reject_settings_receipt() returns trigger language plpgsql as $$begin raise exception 'Synthetic settings receipt failure' using errcode='23514';end$$;
create trigger zz_settings_receipt_storage before update on private.company_settings_receipts for each row execute function pg_temp.reject_settings_receipt();
select pg_temp.settings_fail($q$select pg_temp.settings_send(pg_temp.settings_target('company'),pg_temp.settings_values('company'),gen_random_uuid())$q$,
 '23514','receipt storage failure rolls the canonical settings save back atomically');
select pg_temp.settings_assert(pg_temp.settings_snapshot()=current_setting('test.settings_atomic_before')::jsonb,
 'failed receipt leaves no changed settings audit generation or placeholder');
rollback to receipt_storage;
select pg_temp.settings_assert('private.company_settings_draft_sources'::regclass=any(private.test_reset_targets())
 and not('private.company_settings_sources'::regclass=any(private.test_reset_targets()))
 and not('private.company_settings_receipts'::regclass=any(private.test_reset_targets())),
 'guarded owner reset includes only operational draft sources and preserves company settings receipts');
select pg_temp.settings_assert(not has_function_privilege('anon','public.company_settings_commit(uuid,uuid,jsonb,jsonb)','execute')
 and not has_function_privilege('authenticated','private.company_settings_source(uuid,text,text)','execute')
 and not has_table_privilege('authenticated','private.company_settings_receipts','select'),
 'Settings receipts and helpers remain behind authenticated scoped RPCs');
rollback;
