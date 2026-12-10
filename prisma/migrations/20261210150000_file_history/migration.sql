-- LIT-31: adding, renaming, trashing, restoring or removing an attachment shows in its parent's
-- history. A parented file's insert, delete and status/title change writes a
-- `lit_record_file` history row keyed by the parent (the name was reserved by the id-reuse
-- guard), and the record history door shows those rows under the parent's rules: readable
-- parent, owner rule, no hidden period, and not while the file itself was hidden. A non-admin
-- sees only fileId, name and status. Project files (no parent) are not logged here.

CREATE FUNCTION lit_capture_file_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor text := public.lit_current_user_id();
  r public.lit_record;
  ch text[];
BEGIN
  IF actor IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    ch := array_remove(ARRAY[
            CASE WHEN OLD.title IS DISTINCT FROM NEW.title THEN 'name' END,
            CASE WHEN OLD.status IS DISTINCT FROM NEW.status THEN 'status' END], NULL);
    IF cardinality(ch) = 0 THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO public.lit_history ("tableName", "entityId", action, data, changed, "actorId")
  VALUES ('lit_record_file', r."recordId", TG_OP::"HistoryAction",
          jsonb_build_object('fileId', r.id, 'name', r.title, 'status', r.status,
                             'hidden', r.hidden),
          ch, actor);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION lit_capture_file_history() FROM PUBLIC, lit_app, lit_gateway;

CREATE TRIGGER lit_record_file_history_insert AFTER INSERT ON lit_record
  FOR EACH ROW WHEN (NEW."typeId" = 'lit-type-file' AND NEW."recordId" IS NOT NULL)
  EXECUTE FUNCTION lit_capture_file_history();
CREATE TRIGGER lit_record_file_history_update AFTER UPDATE OF status, title ON lit_record
  FOR EACH ROW WHEN (NEW."typeId" = 'lit-type-file' AND NEW."recordId" IS NOT NULL)
  EXECUTE FUNCTION lit_capture_file_history();
CREATE TRIGGER lit_record_file_history_delete AFTER DELETE ON lit_record
  FOR EACH ROW WHEN (OLD."typeId" = 'lit-type-file' AND OLD."recordId" IS NOT NULL)
  EXECUTE FUNCTION lit_capture_file_history();

-- The record history door, as in 20261209130000_record_owner_rls, plus the file rows.
CREATE OR REPLACE FUNCTION lit_record_history(record_id text, before_id bigint DEFAULT NULL, max_rows int DEFAULT 50)
RETURNS TABLE (id bigint, "createdAt" timestamptz, "tableName" text, action "HistoryAction",
               data jsonb, changed text[], "actorId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp SET jit = off AS $$
  WITH ok AS (
    SELECT public.lit_current_user_is_admin() AS adm,
           public.lit_current_user_id() AS me,
           record_id IN (SELECT public.lit_record_ids('read')) AS can_read,
           record_id IN (SELECT public.lit_record_ids('amounts')) AS amounts,
           -- the owner now, or (purged) the last known owner
           CASE WHEN EXISTS (SELECT 1 FROM public.lit_record r WHERE r.id = record_id)
                THEN (SELECT r."ownerId" FROM public.lit_record r WHERE r.id = record_id)
                ELSE (SELECT h.data ->> 'ownerId' FROM public.lit_history h
                      WHERE h."tableName" = 'lit_record' AND h."entityId" = record_id
                        AND h.action <> 'REDACT'
                      ORDER BY h.id DESC LIMIT 1) END AS owner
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
      -- owned by someone else: nothing at all, admin included
      AND (ok.owner IS NULL OR ok.owner = ok.me)
      -- a period the record was owned by someone else is theirs alone, admin included
      AND (h."tableName" <> 'lit_record'
           OR h.data ->> 'ownerId' IS NULL OR h.data ->> 'ownerId' = ok.me)
      AND (h."tableName" <> 'lit_project_record'
           OR COALESCE(public.lit_history_owner_at(h."entityId", h.id), ok.me) = ok.me)
      AND (h."tableName" <> 'lit_record_file'
           OR COALESCE(public.lit_history_owner_at(h."entityId", h.id), ok.me) = ok.me)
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
      -- a file event while the file or its parent was hidden is the admin's alone
      AND (ok.adm OR h."tableName" <> 'lit_record_file'
           OR (NOT COALESCE((h.data ->> 'hidden')::boolean, false) AND NOT public.lit_history_hidden_at(h."entityId", h.id)))
  ) p
  -- an update whose visible part did not change (e.g. only a masked amount) is not shown:
  -- it would reveal that, when and by whom a hidden value changed
  WHERE p.action <> 'UPDATE' OR cardinality(p.c) > 0
  ORDER BY p.id DESC
  LIMIT LEAST(GREATEST(COALESCE(max_rows, 50), 1), 200)
$$;
REVOKE ALL ON FUNCTION lit_record_history(text, bigint, int) FROM PUBLIC, lit_gateway;
GRANT EXECUTE ON FUNCTION lit_record_history(text, bigint, int) TO lit_app;
