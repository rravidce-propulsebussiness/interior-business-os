-- Extend the existing guarded tenant-only test-data reset allowlist for
-- the new project-dependent refresh signal. This migration deletes no data.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $migration$
DECLARE entries text;
BEGIN
  IF 'public.project_live_updates'::regclass = ANY(private.test_reset_targets()) THEN
    RETURN;
  END IF;
  -- Schema-qualify explicitly: regclass::text omits schemas on the search path.
  SELECT string_agg(
           pg_catalog.quote_literal(pg_catalog.format('%I.%I', n.nspname, c.relname))
             || '::regclass',
           ',' ORDER BY t.ord)
    INTO entries
    FROM unnest(private.test_reset_targets() || 'public.project_live_updates'::regclass)
      WITH ORDINALITY AS t(target, ord)
    JOIN pg_catalog.pg_class c ON c.oid = t.target
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace;
  EXECUTE format(
    $def$CREATE OR REPLACE FUNCTION private.test_reset_targets()
 RETURNS regclass[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ SELECT ARRAY[%s]::regclass[] $function$$def$,
    entries
  );
END;
$migration$;
COMMIT;
