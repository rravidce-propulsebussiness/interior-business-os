begin;

-- Invalidation needs the old and new dependency identities, not an ordering of
-- their complete retained payloads. JSONB sorting uses the database collation;
-- comparing a historical label with the same label after long space padding is
-- pathologically expensive under en_US.utf8. Project every UUID used below
-- before DISTINCT/ORDER BY. Moves still retain both sides, while an ordinary
-- same-identity edit invalidates that identity once. These private epochs are
-- opaque change tokens, not counts of edited columns or physical row versions.
do $migration$
declare definition text=pg_get_functiondef('private.operation_inspection_changed()'::regprocedure);
 needle text='for r in select distinct x from unnest(array[prior,following]) x where x is not null order by x loop';
 label_needle text='prior->''full_name'' is distinct from following->''full_name''';
 status_needle text='prior->''status'' is distinct from following->''status''';
 replacement text=$query$for r in
  select distinct jsonb_build_object('id',x->'id','organization_id',x->'organization_id',
   'project_id',x->'project_id','user_id',x->'user_id','membership_id',x->'membership_id',
   'predecessor_id',x->'predecessor_id')
  from unnest(array[prior,following]) x where x is not null order by 1 loop$query$;
begin
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1
  or (length(definition)-length(replace(definition,label_needle,'')))/length(label_needle)<>1
  or (length(definition)-length(replace(definition,status_needle,'')))/length(status_needle)<>1 then
  raise exception 'Expected the original inspection dependency collector and profile comparisons';
 end if;
 definition=replace(definition,needle,replacement);
 -- Both profile columns are scalar text. Binary equality preserves exact
 -- null/text changes without applying linguistic ordering to their contents.
 definition=replace(definition,label_needle,'(prior->>''full_name'') collate "C" is distinct from (following->>''full_name'') collate "C"');
 definition=replace(definition,status_needle,'(prior->>''status'') collate "C" is distinct from (following->>''status'') collate "C"');
 execute definition;
end$migration$;

-- Administration shares the template update path. Its materialized rows CTE
-- consumes only these two identities, including profile-to-membership lookup;
-- deduplicate the bounded projection instead of the historical label payload.
-- The affected-organization UNION and deterministic lock order stay unchanged.
do $migration$
declare definition text=pg_get_functiondef('private.operation_admin_changed()'::regprocedure);
 needle text='with rows as(select distinct v from unnest(array[';
 replacement text='with rows as(select distinct jsonb_build_object(''id'',v->''id'',''organization_id'',v->''organization_id'') v from unnest(array[';
begin
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
  raise exception 'Expected the original administration dependency collector';
 end if;
 execute replace(definition,needle,replacement);
end$migration$;

commit;
