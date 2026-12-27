-- Serialize conflicting first saves and recheck the version under the row lock.
-- Retain the existing permission, validation, ownership and audit rules.
begin;
create or replace function public.notification_preferences_save(p_organization_id uuid,p_version integer,p_configuration jsonb) returns integer language plpgsql security definer set search_path='' as $$declare prior public.notification_preferences;category text;begin
 perform private.automation_require(p_organization_id,'notification.manage_preferences');
 if jsonb_typeof(p_configuration) is distinct from 'object' or p_configuration-array['inApp','email','categories','timezone','quietStart','quietEnd']<>'{}'::jsonb or jsonb_typeof(p_configuration->'inApp') is distinct from 'boolean' or jsonb_typeof(p_configuration->'email') is distinct from 'boolean' or jsonb_typeof(p_configuration->'categories') is distinct from 'array' or jsonb_array_length(p_configuration->'categories')>11 or not exists(select 1 from pg_timezone_names where name=p_configuration->>'timezone') then raise exception 'Invalid preferences' using errcode='22023';end if;
 for category in select jsonb_array_elements_text(p_configuration->'categories') loop if category not in('crm','quotation','billing','payment','procurement','inventory','execution','inspection','snag','handover','system') then raise exception 'Invalid category' using errcode='22023';end if;end loop;
 if (p_configuration->>'quietStart' is null)<>(p_configuration->>'quietEnd' is null) or (p_configuration->>'quietStart')::integer not between 0 and 23 or (p_configuration->>'quietEnd')::integer not between 0 and 23 or (p_configuration->>'quietStart')::integer=(p_configuration->>'quietEnd')::integer then raise exception 'Invalid quiet hours' using errcode='22023';end if;
 select * into prior from public.notification_preferences where organization_id=p_organization_id and user_id=auth.uid();
 if coalesce(prior.version,0) is distinct from p_version then raise exception 'Preferences changed' using errcode='40001';end if;
 insert into public.notification_preferences(organization_id,user_id,configuration) values(p_organization_id,auth.uid(),p_configuration) on conflict(organization_id,user_id) do update set configuration=excluded.configuration,version=notification_preferences.version+1,updated_at=now()
 where notification_preferences.version=p_version
 returning version into p_version;
 if not found then raise exception 'Preferences changed' using errcode='40001'; end if;
 perform private.automation_audit(p_organization_id,'notification.preferences.updated','notification_preferences',auth.uid());return p_version;
end$$;
commit;
