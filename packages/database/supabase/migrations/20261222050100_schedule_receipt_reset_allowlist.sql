-- Completed planning receipts belong to the same tenant/project lifecycle as
-- their accepted business records. Extend the existing owner-only test reset
-- inventory without changing its authorization, confirmation or FK checks.
-- This migration deletes no data and does not change receipt immutability.
begin;
set local lock_timeout='5s';
do $migration$
declare entries text;
begin
 if 'private.project_stage_item_schedule_receipts'::regclass=any(private.test_reset_targets()) then
  return;
 end if;
 select string_agg(
   pg_catalog.quote_literal(pg_catalog.format('%I.%I',n.nspname,c.relname))||'::regclass',
   ',' order by t.ord)
 into entries
 from unnest(private.test_reset_targets()||'private.project_stage_item_schedule_receipts'::regclass)
  with ordinality as t(target,ord)
 join pg_catalog.pg_class c on c.oid=t.target
 join pg_catalog.pg_namespace n on n.oid=c.relnamespace;
 execute format(
  $def$create or replace function private.test_reset_targets()
 returns regclass[] language sql stable set search_path=''
 as $function$ select array[%s]::regclass[] $function$$def$,entries);
end;
$migration$;
commit;
