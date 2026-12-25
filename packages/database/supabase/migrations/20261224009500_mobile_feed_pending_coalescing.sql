begin;

-- Repeated changes already share one transaction/scope entry. Rewriting that
-- identical entry still queues a deferred row trigger for every mutation and
-- leaves tuple versions which every later empty flush scans. Large canonical
-- transactions must do bounded pending work as well as emit one feed revision.
-- A later project INSERT still promotes created_source from false to true;
-- once true it remains true for the entire transaction, including later edits.
do $migration$
declare definition text=pg_get_functiondef('private.mobile_project_feed_enqueue(text,uuid,uuid,boolean)'::regprocedure);
 needle text='set created_source=private.mobile_project_feed_pending.created_source or excluded.created_source;';
begin
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
  raise exception 'Expected one pending feed creation-source coalescer';
 end if;
 execute replace(definition,needle,
  'set created_source=private.mobile_project_feed_pending.created_source or excluded.created_source'||E'\n'||
  '    where excluded.created_source and not private.mobile_project_feed_pending.created_source;');
end$migration$;

commit;
