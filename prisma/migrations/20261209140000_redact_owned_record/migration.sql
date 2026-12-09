-- LIT-25 review: lit_history_redact (admin only) ignored the owner rule, so an admin could
-- rewrite the history of a record owned by someone else and learn from its error that the id
-- had history. Owned records now answer like an unknown id. Grants are unchanged (CREATE OR
-- REPLACE keeps them).
CREATE OR REPLACE FUNCTION lit_history_redact(record_id text, fields text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  admin_id text := public.lit_current_user_id();
  fs text[];
BEGIN
  IF admin_id IS NULL OR NOT public.lit_current_user_is_admin() THEN
    RAISE EXCEPTION 'lit_history_redact: admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF fields IS NULL OR cardinality(fields) = 0 OR array_position(fields, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'lit_history_redact: no fields given' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- a record owned by someone else (now, or its last known owner after a purge) is theirs
  -- alone, admin included: it answers exactly like a record with no history
  IF NOT EXISTS (SELECT 1 FROM public.lit_history h
                 WHERE h."tableName" = 'lit_record' AND h."entityId" = record_id)
     OR COALESCE(CASE WHEN EXISTS (SELECT 1 FROM public.lit_record r WHERE r.id = record_id)
                      THEN (SELECT r."ownerId" FROM public.lit_record r WHERE r.id = record_id)
                      ELSE (SELECT h.data ->> 'ownerId' FROM public.lit_history h
                            WHERE h."tableName" = 'lit_record' AND h."entityId" = record_id
                              AND h.action <> 'REDACT'
                            ORDER BY h.id DESC LIMIT 1) END, admin_id) <> admin_id THEN
    RAISE EXCEPTION 'lit_history_redact: no history for record %', record_id
      USING ERRCODE = 'no_data_found';
  END IF;
  SELECT array_agg(DISTINCT f ORDER BY f) INTO fs FROM unnest(fields) f;
  IF 'id' = ANY(fs) OR 'hidden' = ANY(fs) THEN
    RAISE EXCEPTION 'lit_history_redact: id and hidden cannot be redacted'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(fs) f
             WHERE f NOT IN (SELECT a.attname::text FROM pg_catalog.pg_attribute a
                             WHERE a.attrelid = 'public.lit_record'::regclass
                               AND a.attnum > 0 AND NOT a.attisdropped)) THEN
    RAISE EXCEPTION 'lit_history_redact: not a lit_record column' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- remember every value being redacted: those in the snapshots and the live one (an owner
  -- write may have put a value in the record that history never held)
  INSERT INTO public.lit_history_redaction ("entityId", field, digest)
  SELECT DISTINCT record_id, x.f, public.lit_history_digest(x.v)
  FROM (
    SELECT f, h.data -> f AS v
    FROM public.lit_history h, unnest(fs) f
    WHERE h."tableName" = 'lit_record' AND h."entityId" = record_id AND h.action <> 'REDACT'
    UNION ALL
    SELECT f, to_jsonb(r) -> f
    FROM public.lit_record r, unnest(fs) f
    WHERE r.id = record_id
  ) x
  WHERE x.v IS NOT NULL AND x.v <> 'null'::jsonb
  ON CONFLICT DO NOTHING;
  UPDATE public.lit_history h
  SET data = h.data || (SELECT jsonb_object_agg(f, 'null'::jsonb) FROM unnest(fs) f)
  WHERE h."tableName" = 'lit_record' AND h."entityId" = record_id AND h.action <> 'REDACT';
  INSERT INTO public.lit_history ("tableName", "entityId", action, data, changed, "actorId")
  VALUES ('lit_record', record_id, 'REDACT', jsonb_build_object('fields', to_jsonb(fs)), fs, admin_id);
END $$;
