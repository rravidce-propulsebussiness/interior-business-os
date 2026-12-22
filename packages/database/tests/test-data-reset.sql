\set ON_ERROR_STOP on
-- Run only against a fresh disposable CI database. No persistent deletions:
-- the entire integration exercise is ROLLED BACK.
BEGIN;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
DO $test$
DECLARE
  org uuid:='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  preview jsonb; outcome jsonb; other_count bigint; member_count bigint;
BEGIN
  IF NOT private.owner_test_reset_allowed(org) THEN
    RAISE EXCEPTION 'FAIL: demo Owner is unauthorized for test reset'; END IF;

  -- CRM history is append-only, but the reset must still clear it.
  INSERT INTO public.lead_activities(organization_id,lead_id,activity_type,subject)
    SELECT org,l.id,'note','Reset coverage note' FROM public.leads l
    WHERE l.organization_id=org LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'FAIL: seeded lead required for reset coverage'; END IF;
  BEGIN
    DELETE FROM public.lead_activities WHERE organization_id=org;
    RAISE EXCEPTION 'FAIL: lead activity deleted outside the owner reset';
  EXCEPTION WHEN SQLSTATE '23514' THEN
    RAISE NOTICE 'PASS: lead activities stay append-only outside the reset';
  END;

  -- Seed a project-scoped refresh signal to prove it is included in the
  -- guarded reset, rather than allowing the new foreign key to block it.
  INSERT INTO public.project_live_updates(organization_id,project_id)
    SELECT org,p.id FROM public.projects p WHERE p.organization_id=org LIMIT 1
    ON CONFLICT (organization_id,project_id) DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM public.project_live_updates WHERE organization_id=org) THEN
    RAISE EXCEPTION 'FAIL: project refresh signal fixture missing'; END IF;

  -- A completed private receipt is immutable during ordinary use but remains
  -- part of its project's explicitly confirmed owner-only test-data reset.
  -- This is a trusted reset fixture, not a manufactured business acceptance.
  INSERT INTO private.project_stage_item_schedule_receipts(
    organization_id,actor_id,submission_id,project_id,request,receipt,completed_at)
  SELECT org,'11111111-1111-4111-8111-111111111111',
    'f1111111-1111-4111-8111-111111111111',p.id,
    jsonb_build_object('organization_id',org,'project_id',p.id,
      'stage_id','f2222222-2222-4222-8222-222222222222','kind','work','index',0,
      'title','Reset receipt fixture only','planned_start',current_date,
      'planned_finish',current_date,'note','Reset fixture only','expected_version',0),
    '{"saved":true,"version":1}'::jsonb,now()
  FROM public.projects p WHERE p.organization_id=org ORDER BY p.id LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'FAIL: reset receipt fixture missing'; END IF;

  -- GST compliance tables arrived after the original reset allowlist. Seed the
  -- tenant-owned tables so FK safety and cleanup remain covered permanently.
  INSERT INTO private.gst_compliance_settings(
    organization_id,filing_frequency,hsn_digits)
  VALUES(org,'quarterly',6)
  ON CONFLICT(organization_id) DO UPDATE SET
    filing_frequency=excluded.filing_frequency,hsn_digits=excluded.hsn_digits;
  INSERT INTO private.gst_gstr2b_documents(
    organization_id,filing_period,supplier_gstin,supplier_name,invoice_number,
    invoice_date,taxable,cgst,sgst,igst,cess,total,itc_available)
  VALUES(org,date '2026-11-01','36ABCDE1234F1Z5','Reset supplier','RESET-GSTR2B-1',
    date '2026-11-15',100,9,9,0,0,118,true)
  ON CONFLICT(organization_id,filing_period,supplier_gstin,invoice_number,invoice_date)
  DO NOTHING;
  INSERT INTO private.gst_return_periods(
    organization_id,filing_period,output_tax,eligible_itc,opening_itc,utilized_itc,
    reverse_charge_cash,cash_payable,closing_itc,arn,filed_by)
  VALUES(org,date '2026-11-01',18,18,0,18,0,0,0,'RESETARN1234',
    '11111111-1111-4111-8111-111111111111')
  ON CONFLICT(organization_id,filing_period) DO NOTHING;

  preview:=public.owner_test_data_reset_preview(org);
  IF (preview->>'total')::bigint<1 THEN
    RAISE EXCEPTION 'FAIL: expected seeded operational test records'; END IF;
  IF (preview->'counts'->>'private.project_stage_item_schedule_receipts')::bigint IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FAIL: reset preview omitted the accepted planning receipt'; END IF;
  RAISE NOTICE 'PASS: reset preview includes project schedule receipts';
  RAISE NOTICE 'PASS: demo Owner sees tenant-scoped deletion preview';

  BEGIN
    PERFORM public.owner_test_data_reset_execute(org,'WRONG CONFIRMATION',preview->>'signature');
    RAISE EXCEPTION 'FAIL: incorrect typed phrase allowed';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    RAISE NOTICE 'PASS: wrong typed confirmation rejected';
  END;

  SELECT count(*) INTO other_count FROM public.organizations WHERE id<>org;
  SELECT count(*) INTO member_count FROM public.organization_memberships WHERE organization_id=org;

  PERFORM set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',true);
  BEGIN
    PERFORM public.owner_test_data_reset_execute(org,preview->>'required_phrase',preview->>'signature');
    RAISE EXCEPTION 'FAIL: non-owner was able to reset data';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    RAISE NOTICE 'PASS: other user cannot reset company test records';
  END;
  PERFORM set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);

  outcome:=public.owner_test_data_reset_execute(
    org,preview->>'required_phrase',preview->>'signature'
  );
  IF outcome->>'success' IS DISTINCT FROM 'true'
    OR (public.owner_test_data_reset_preview(org)->>'total')::bigint<>0 THEN
    RAISE EXCEPTION 'FAIL: transactional reset left operational data behind'; END IF;
  IF EXISTS (SELECT 1 FROM public.project_live_updates WHERE organization_id=org) THEN
    RAISE EXCEPTION 'FAIL: reset left project refresh signals behind'; END IF;
  IF EXISTS (SELECT 1 FROM private.project_stage_item_schedule_receipts WHERE organization_id=org) THEN
    RAISE EXCEPTION 'FAIL: reset left project schedule receipts behind'; END IF;
  RAISE NOTICE 'PASS: confirmed owner reset clears its project schedule receipts';
  IF EXISTS (SELECT 1 FROM public.lead_activities WHERE organization_id=org) THEN
    RAISE EXCEPTION 'FAIL: reset left lead activity history behind'; END IF;
  IF EXISTS (SELECT 1 FROM private.gst_document_compliance WHERE organization_id=org)
    OR EXISTS (SELECT 1 FROM private.gst_compliance_settings WHERE organization_id=org)
    OR EXISTS (SELECT 1 FROM private.gst_gstr2b_documents WHERE organization_id=org)
    OR EXISTS (SELECT 1 FROM private.gst_return_periods WHERE organization_id=org) THEN
    RAISE EXCEPTION 'FAIL: reset left GST compliance records behind'; END IF;
  IF (SELECT count(*) FROM public.organizations WHERE id<>org)<>other_count
    OR NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=org)
    OR (SELECT count(*) FROM public.organization_memberships WHERE organization_id=org)<>member_count THEN
    RAISE EXCEPTION 'FAIL: reset damaged company, membership or other tenant'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE organization_id=org
     AND action='organization.test_data_reset') THEN
    RAISE EXCEPTION 'FAIL: reset omitted audit event'; END IF;
  RAISE NOTICE 'PASS: reset clears linked transactional data, keeps company and audit';
END;
$test$;
ROLLBACK;
