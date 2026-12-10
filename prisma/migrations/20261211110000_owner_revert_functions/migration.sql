-- Owner decision 2026-12-10 (reverts LIT-25 / decision-1), part 3: functions. "ownerId" is a
-- plain data field. The hand-off door goes (a writer sets "ownerId" with a plain update), the
-- admin redacts any record again, and the record history door loses its owner clauses: every
-- period is shown to whoever may read the record, whoever "ownerId" named. The column, its FK,
-- index and column grant stay.
--
-- Files use their own permissions (20261211100000_file_own_permissions): a `lit_record_file`
-- row in the parent's history (the file's name and status) is shown to a non-admin only when
-- they may read that file itself; reading the parent alone gives nothing, and the rows of a
-- purged file are the admin's alone.

DROP FUNCTION lit_record_hand_off(text, text);

-- The record history door, as in 20261210150000_file_history without the owner clauses, with
-- file rows gated on reading the file.
CREATE OR REPLACE FUNCTION lit_record_history(record_id text, before_id bigint DEFAULT NULL, max_rows int DEFAULT 50)
RETURNS TABLE (id bigint, "createdAt" timestamptz, "tableName" text, action "HistoryAction",
               data jsonb, changed text[], "actorId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp SET jit = off AS $$
  WITH ok AS (
    SELECT public.lit_current_user_is_admin() AS adm,
           public.lit_current_user_id() AS me,
           record_id IN (SELECT public.lit_record_ids('read')) AS can_read,
           record_id IN (SELECT public.lit_record_ids('amounts')) AS amounts
  ),
  cols AS (
    SELECT t AS tbl, public.lit_history_columns(t, ok.amounts) AS allowed
    FROM ok, unnest(ARRAY['lit_record', 'lit_project_record']) t
    UNION ALL SELECT 'lit_record_file', ARRAY['fileId', 'name', 'status']
  )
  SELECT p.id, p."createdAt", p."tableName", p.action, p.d, p.c, p."actorId"
  FROM (
    SELECT h.id, h."createdAt", h."tableName", h.action, h."actorId",
           CASE WHEN ok.adm THEN h.data
                ELSE (SELECT COALESCE(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
                      FROM jsonb_each(h.data) e WHERE e.key = ANY(cols.allowed)) END AS d,
           CASE WHEN ok.adm OR h.changed IS NULL THEN h.changed
                ELSE ARRAY(SELECT k FROM unnest(h.changed) k WHERE k = ANY(cols.allowed)) END AS c
    FROM public.lit_history h
    JOIN ok ON true
    JOIN cols ON cols.tbl = h."tableName"
    WHERE h."entityId" = record_id
      AND ok.me IS NOT NULL
      AND (ok.adm OR ok.can_read)
      AND (before_id IS NULL OR h.id < before_id)
      AND (ok.adm OR h.action <> 'REDACT')
      -- the hidden period: rows where the record is hidden (data) or was hidden or un-hidden
      -- (changed) are the admin's alone, so nobody learns what was done while it was hidden
      AND (ok.adm OR h."tableName" <> 'lit_record'
           OR NOT (COALESCE((h.data ->> 'hidden')::boolean, false)
                   OR COALESCE('hidden' = ANY(h.changed), false)))
      AND (ok.adm OR h."tableName" <> 'lit_project_record'
           OR (h.data ->> 'projectId' IN (SELECT public.lit_project_ids('read'))
               -- a link written while the record was hidden is part of the hidden period
               AND NOT public.lit_history_hidden_at(h."entityId", h.id)))
      -- a file row needs read on the file itself (a purged file: admin only); an event while
      -- the file or its parent was hidden is the admin's alone
      AND (ok.adm OR h."tableName" <> 'lit_record_file'
           OR (h.data ->> 'fileId' IN (SELECT public.lit_record_ids('read'))
               AND NOT COALESCE((h.data ->> 'hidden')::boolean, false)
               AND NOT public.lit_history_hidden_at(h."entityId", h.id)))
  ) p
  -- an update whose visible part did not change (e.g. only a masked amount) is not shown:
  -- it would reveal that, when and by whom a hidden value changed
  WHERE p.action <> 'UPDATE' OR cardinality(p.c) > 0
  ORDER BY p.id DESC
  LIMIT LEAST(GREATEST(COALESCE(max_rows, 50), 1), 200)
$$;
REVOKE ALL ON FUNCTION lit_record_history(text, bigint, int) FROM PUBLIC, lit_gateway;
GRANT EXECUTE ON FUNCTION lit_record_history(text, bigint, int) TO lit_app;

-- No caller left.
DROP FUNCTION lit_history_owner_at(text, bigint);

-- Redaction is plain admin again: the body of 20261112100000_history_redaction_sticks.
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
  IF NOT EXISTS (SELECT 1 FROM public.lit_history h
                 WHERE h."tableName" = 'lit_record' AND h."entityId" = record_id) THEN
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
