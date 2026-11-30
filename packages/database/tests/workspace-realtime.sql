-- Verify publication, privilege boundaries and unknown-host cache rejection.
do $test$
begin
  if (select count(*) from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public'
        and tablename in ('leads','projects','notifications','project_live_updates',
                          'whatsapp_messages','whatsapp_contacts')) <> 6 then
    raise exception 'Expected all six realtime tables in publication';
  end if;
  if not (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.project_live_updates'::regclass)
     or has_table_privilege('anon', 'public.project_live_updates', 'select')
     or has_table_privilege('authenticated', 'public.project_live_updates', 'update')
     or not has_table_privilege('authenticated', 'public.project_live_updates', 'select') then
    raise exception 'Project invalidation privilege regression';
  end if;
  if (select count(*) from pg_trigger where tgname = 'project_live_update') <> 10 then
    raise exception 'Missing project progress invalidation triggers';
  end if;
  if public.website_public_cache_key('no-such-host.invalid') is not null then
    raise exception 'Unknown hostname must not have a cache key';
  end if;
end
$test$;
