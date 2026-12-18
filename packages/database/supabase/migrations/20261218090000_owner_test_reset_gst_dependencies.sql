-- Keep the Owner-only test reset FK allowlist aligned with the GST
-- compliance tables introduced after the original reset migration.
BEGIN;

ALTER FUNCTION private.test_reset_targets()
  RENAME TO test_reset_targets_before_gst_compliance;

CREATE FUNCTION private.test_reset_targets()
RETURNS regclass[]
LANGUAGE sql
STABLE
SET search_path=''
AS $f$
  SELECT pg_catalog.array_cat(
    private.test_reset_targets_before_gst_compliance(),
    ARRAY[
      'private.gst_document_compliance'::regclass,
      'private.gst_compliance_settings'::regclass,
      'private.gst_gstr2b_documents'::regclass,
      'private.gst_return_periods'::regclass
    ]::regclass[]
  );
$f$;

REVOKE ALL ON FUNCTION
  private.test_reset_targets_before_gst_compliance(),
  private.test_reset_targets()
FROM PUBLIC, anon, authenticated;

COMMIT;
