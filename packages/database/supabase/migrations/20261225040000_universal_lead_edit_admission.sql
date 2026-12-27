begin;

-- This adds no enrollment. A new or changed private write enrollment always
-- has a new incarnation, even if a privileged caller supplies an old UUID.
-- The trigger takes no source, lead, receipt, canonical parent or extra-epoch
-- lock; it changes only the enrollment row already being inserted/updated.
alter table private.universal_staging_lead_edit_scopes
  add column generation uuid not null default gen_random_uuid();
create function private.universal_staging_lead_edit_scope_changed()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.generation := gen_random_uuid();
  return new;
end
$$;
create trigger universal_staging_lead_edit_scope_changed
  before insert or update on private.universal_staging_lead_edit_scopes
  for each row execute function private.universal_staging_lead_edit_scope_changed();
revoke all on function private.universal_staging_lead_edit_scope_changed()
  from public, anon, authenticated;

-- No write, lock, placeholder receipt or queue transition occurs here. A
-- caller must obtain this observation through fresh verified authenticated
-- I/O; saved metadata and a read-v2 capability cannot authorize an edit.
create function public.universal_lead_edit_admission(p_org uuid, p_lead uuid, p_purpose text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_read jsonb;
  v_row public.leads;
  v_config private.universal_staging_lead_edit_scopes;
  v_scope jsonb;
  v_target jsonb;
  v_enrollment jsonb;
  v_capabilities jsonb;
  v_baseline jsonb := null;
  v_observed timestamptz;
  v_expires timestamptz;
  v_fingerprint text;
  v_result jsonb;
begin
  if p_purpose is null or p_purpose not in ('command', 'receipt-recovery') then
    raise exception 'Invalid lead edit admission purpose' using errcode = '22023';
  end if;
  -- Reuse the complete reviewed authorization tuple, pending-write rejection,
  -- read staging proof and original deadline. The read capability is unchanged.
  v_read := public.universal_lead_read_v2_authority(p_org);
  v_row := private.universal_lead_edit_scope(p_org, p_lead, p_purpose = 'command');
  select * into strict v_config from private.universal_staging_lead_edit_scopes
    where organization_id = p_org and enabled;
  v_observed := (v_read->>'observedAt')::timestamptz;
  v_expires := least((v_read->>'expiresAt')::timestamptz,
    v_config.reviewed_until, v_observed + interval '300 seconds');
  if not isfinite(v_expires) or v_expires <= v_observed or v_expires <= clock_timestamp() then
    raise exception 'Lead edit admission has expired' using errcode = '42501';
  end if;
  v_scope := v_read->'scope';
  v_target := jsonb_build_object('leadId', v_row.id, 'branchId', v_row.branch_id,
    'currentVersion', v_row.version, 'lifecycle', v_row.lifecycle);
  v_enrollment := jsonb_build_object('generation', v_config.generation,
    'reviewedUntil', to_char(v_config.reviewed_until at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  if p_purpose = 'command' then
    -- Reuse the existing strict four-field parser. Unsupported existing data
    -- fails closed; it is never trimmed, truncated, defaulted or reconstructed.
    v_baseline := private.universal_lead_edit_request(jsonb_build_object(
      'leadId', v_row.id, 'baseVersion', v_row.version,
      'fields', jsonb_build_object('name', v_row.name, 'phone', v_row.phone,
        'location', v_row.location, 'notes', v_row.notes))::text);
    v_capabilities := jsonb_build_array(jsonb_build_object(
      'domain', 'lead', 'operation', 'lead_edit',
      'actions', jsonb_build_array('draft:read', 'draft:write', 'command:create'),
      'scope', jsonb_build_object('kind', 'record', 'id', v_row.id, 'branchId', v_row.branch_id),
      'baseVersion', v_row.version, 'fields', jsonb_build_array('name','phone','location','notes')));
  else
    -- No base-version restriction: an immutable original may predate the
    -- current lead version. Recovery grants only the existing exact lookup.
    v_capabilities := jsonb_build_array(jsonb_build_object(
      'domain', 'lead', 'operation', 'lead_edit', 'actions', jsonb_build_array('receipt:read'),
      'scope', jsonb_build_object('kind', 'record', 'id', v_row.id, 'branchId', v_row.branch_id)));
  end if;
  v_fingerprint := encode(sha256(convert_to(jsonb_build_object(
    'issuer', 'business-os/universal-lead-edit-admission-v1', 'scope', v_scope,
    'readFingerprint', v_read->'fingerprint', 'readEpochs', v_read->'epochs',
    'editEnrollment', v_enrollment, 'purpose', p_purpose,
    'target', v_target, 'capabilities', v_capabilities, 'baseline', v_baseline
  )::text, 'UTF8')), 'hex');
  v_result := jsonb_build_object('version', 1, 'scope', v_scope, 'purpose', p_purpose,
    'authority', jsonb_build_object(
      'issuer', 'business-os/universal-lead-edit-admission-v1', 'scope', v_scope,
      'fingerprint', v_fingerprint, 'readAuthority', v_read,
      'editEnrollment', v_enrollment, 'target', v_target, 'capabilities', v_capabilities,
      'observedAt', v_read->'observedAt',
      'expiresAt', to_char(v_expires at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
    'baseline', v_baseline);
  if octet_length(v_result::text) > 262144 then
    raise exception 'Lead edit admission exceeds its bound' using errcode = '54000';
  end if;
  return v_result;
end
$$;
revoke all on function public.universal_lead_edit_admission(uuid,uuid,text) from public, anon;
grant execute on function public.universal_lead_edit_admission(uuid,uuid,text) to authenticated;
comment on function public.universal_lead_edit_admission(uuid,uuid,text) is
  'Fresh staging-only single-lead command or receipt-recovery observation. No writer, persistent lease, queue transition or automatic replay permission.';
commit;
