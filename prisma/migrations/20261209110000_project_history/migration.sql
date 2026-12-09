-- LIT-20: project history. The same capture as records (lit_capture_history: app writes with a
-- signed-in actor only, `changed` without updatedAt, a save that changes nothing is not history),
-- read through its own door with the same visibility as the project itself.
--
-- Not captured: the project's links. They live in each record's history (lit_project_record),
-- and listing them here would name records the reader may not see.

CREATE TRIGGER lit_project_history AFTER INSERT OR UPDATE OR DELETE ON lit_project
  FOR EACH ROW EXECUTE FUNCTION lit_capture_history();

-- One project's history, newest first, paged (before_id = cursor), only while the caller can
-- read the project now (lit_project_ids('read'): admin, creator, assignee, a grant on it). An
-- admin also reads the history of a purged project. Non-admins see only the columns lit_app may
-- SELECT on lit_project (the allow-list follows the grants, like the record door), and an update
-- whose visible part is empty not at all. Projects have no hidden period and no redaction.
CREATE FUNCTION lit_project_history(project_id text, before_id bigint DEFAULT NULL, max_rows int DEFAULT 50)
RETURNS TABLE (id bigint, "createdAt" timestamptz, "tableName" text, action "HistoryAction",
               data jsonb, changed text[], "actorId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp SET jit = off AS $$
  WITH ok AS (
    SELECT public.lit_current_user_is_admin() AS adm,
           project_id IN (SELECT public.lit_project_ids('read')) AS can_read,
           public.lit_history_columns('lit_project', false) AS allowed
  )
  SELECT p.id, p."createdAt", p."tableName", p.action, p.d, p.c, p."actorId"
  FROM (
    SELECT h.id, h."createdAt", h."tableName", h.action, h."actorId",
           CASE WHEN ok.adm THEN h.data
                ELSE (SELECT COALESCE(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
                      FROM jsonb_each(h.data) e WHERE e.key = ANY(ok.allowed)) END AS d,
           CASE WHEN ok.adm OR h.changed IS NULL THEN h.changed
                ELSE ARRAY(SELECT k FROM unnest(h.changed) k WHERE k = ANY(ok.allowed)) END AS c
    FROM public.lit_history h
    JOIN ok ON true
    WHERE h."tableName" = 'lit_project'
      AND h."entityId" = project_id
      AND public.lit_current_user_id() IS NOT NULL
      AND (ok.adm OR ok.can_read)
      AND (before_id IS NULL OR h.id < before_id)
      AND h.action <> 'REDACT'
  ) p
  WHERE p.action <> 'UPDATE' OR cardinality(p.c) > 0
  ORDER BY p.id DESC
  LIMIT LEAST(GREATEST(COALESCE(max_rows, 50), 1), 200)
$$;
REVOKE ALL ON FUNCTION lit_project_history(text, bigint, int) FROM PUBLIC, lit_gateway;
GRANT EXECUTE ON FUNCTION lit_project_history(text, bigint, int) TO lit_app;

-- ===== Project ids are forever =====
-- As for records: the creator of a project reads its whole history, so an app user who inserts
-- a purged project's id would read its past. App writes (a signed-in actor) are refused; the
-- owner path (seeds, scripts) is not captured and not guarded.
CREATE FUNCTION lit_guard_project_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.lit_current_user_id() IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.lit_history h
       WHERE h."tableName" = 'lit_project' AND h."entityId" = NEW.id) THEN
    RAISE EXCEPTION 'lit_project: id % already has history and cannot be reused', NEW.id
      USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lit_guard_project_insert() FROM PUBLIC, lit_app, lit_gateway;
CREATE TRIGGER lit_guard_project_insert BEFORE INSERT ON lit_project
  FOR EACH ROW EXECUTE FUNCTION lit_guard_project_insert();

-- History is keyed by project id with no foreign key, so an id change would orphan it. Nothing
-- in the app renames a project; refuse it for everybody.
CREATE FUNCTION lit_guard_project_id() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'lit_project.id cannot be changed' USING ERRCODE = 'integrity_constraint_violation';
END $$;
REVOKE ALL ON FUNCTION lit_guard_project_id() FROM PUBLIC, lit_app, lit_gateway;
CREATE TRIGGER lit_guard_project_id BEFORE UPDATE ON lit_project
  FOR EACH ROW WHEN (OLD.id IS DISTINCT FROM NEW.id) EXECUTE FUNCTION lit_guard_project_id();
