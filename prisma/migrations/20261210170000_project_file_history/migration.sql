-- LIT-32: adding, renaming, trashing, restoring or removing a project file (a `file` record with
-- no parent, linked to a project) shows in the project's history, as attachments do in their
-- record's (20261210150000_file_history). Each event writes a `lit_project_file` history row
-- keyed by the project. The add is captured when the file's project link is inserted (the
-- record row comes first, without its link); rename/trash/restore on the record; the removal
-- before the record row goes (its links are still there to name the projects). App writes
-- (a signed-in actor) only, like every capture. The project history door shows those rows to
-- whoever reads the project now; a non-admin sees fileId, name and status, and nothing of a file
-- while it was hidden. A project file has no owner (lit_record_file_no_owner).

CREATE FUNCTION lit_capture_project_file_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor text := public.lit_current_user_id();
  r public.lit_record;
  ch text[];
  op text := TG_OP;
BEGIN
  IF actor IS NULL THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME = 'lit_project_record' THEN
    SELECT * INTO r FROM public.lit_record x WHERE x.id = NEW."recordId";
    IF r.id IS NULL OR r."typeId" <> 'lit-type-file' OR r."recordId" IS NOT NULL THEN
      RETURN NULL;
    END IF;
    INSERT INTO public.lit_history ("tableName", "entityId", action, data, changed, "actorId")
    VALUES ('lit_project_file', NEW."projectId", 'INSERT',
            jsonb_build_object('fileId', r.id, 'name', r.title, 'status', r.status,
                               'hidden', r.hidden),
            NULL, actor);
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    ch := array_remove(ARRAY[
            CASE WHEN OLD.title IS DISTINCT FROM NEW.title THEN 'name' END,
            CASE WHEN OLD.status IS DISTINCT FROM NEW.status THEN 'status' END], NULL);
    IF cardinality(ch) = 0 THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO public.lit_history ("tableName", "entityId", action, data, changed, "actorId")
  SELECT 'lit_project_file', pr."projectId", op::"HistoryAction",
         jsonb_build_object('fileId', r.id, 'name', r.title, 'status', r.status,
                            'hidden', r.hidden),
         ch, actor
  FROM public.lit_project_record pr WHERE pr."recordId" = r.id;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION lit_capture_project_file_history() FROM PUBLIC, lit_app, lit_gateway;

CREATE TRIGGER lit_project_file_history_link AFTER INSERT ON lit_project_record
  FOR EACH ROW EXECUTE FUNCTION lit_capture_project_file_history();
CREATE TRIGGER lit_project_file_history_update AFTER UPDATE OF status, title ON lit_record
  FOR EACH ROW WHEN (NEW."typeId" = 'lit-type-file' AND NEW."recordId" IS NULL)
  EXECUTE FUNCTION lit_capture_project_file_history();
-- BEFORE: the cascade removes the links with the row. A delete RLS refuses never reaches it.
CREATE TRIGGER lit_project_file_history_delete BEFORE DELETE ON lit_record
  FOR EACH ROW WHEN (OLD."typeId" = 'lit-type-file' AND OLD."recordId" IS NULL)
  EXECUTE FUNCTION lit_capture_project_file_history();

-- The project history door (20261209110000_project_history) plus the project file rows.
CREATE OR REPLACE FUNCTION lit_project_history(project_id text, before_id bigint DEFAULT NULL, max_rows int DEFAULT 50)
RETURNS TABLE (id bigint, "createdAt" timestamptz, "tableName" text, action "HistoryAction",
               data jsonb, changed text[], "actorId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp SET jit = off AS $$
  WITH ok AS (
    SELECT public.lit_current_user_is_admin() AS adm,
           project_id IN (SELECT public.lit_project_ids('read')) AS can_read
  ),
  cols AS (
    SELECT 'lit_project' AS tbl, public.lit_history_columns('lit_project', false) AS allowed
    UNION ALL SELECT 'lit_project_file', ARRAY['fileId', 'name', 'status']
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
    WHERE h."entityId" = project_id
      AND public.lit_current_user_id() IS NOT NULL
      AND (ok.adm OR ok.can_read)
      AND (before_id IS NULL OR h.id < before_id)
      AND h.action <> 'REDACT'
      -- a project file event while the file was hidden is the admin's alone
      AND (ok.adm OR h."tableName" <> 'lit_project_file'
           OR NOT COALESCE((h.data ->> 'hidden')::boolean, false))
  ) p
  WHERE p.action <> 'UPDATE' OR cardinality(p.c) > 0
  ORDER BY p.id DESC
  LIMIT LEAST(GREATEST(COALESCE(max_rows, 50), 1), 200)
$$;
REVOKE ALL ON FUNCTION lit_project_history(text, bigint, int) FROM PUBLIC, lit_gateway;
GRANT EXECUTE ON FUNCTION lit_project_history(text, bigint, int) TO lit_app;
